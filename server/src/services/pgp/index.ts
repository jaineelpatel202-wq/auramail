/**
 * OWNER: Agent B. OpenPGP end-to-end encryption.
 *
 *  - protectOutgoing(): PGP/MIME encrypt (RFC 3156 §4, combined sign+encrypt §6.2) or sign-only (§5) a composed RFC 822 message.
 *  - decryptIncoming(): decrypt / verify an incoming raw message. Returns null when the message has no OpenPGP content.
 *    Intended for the mail engine (before parsing) or the message detail route:
 *
 *      const pgp = await decryptIncoming(userId, raw);
 *      const parsed = await simpleParser(pgp?.raw ?? raw);
 *      meta.pgp = pgp ? { pgp: pgp.state, signatureValid: pgp.signatureValid, signedBy: pgp.signedBy } : undefined;
 *      isEncrypted = pgp?.state === 'encrypted' || pgp?.state === 'decrypted' || pgp?.state === 'failed'
 */
import * as openpgp from 'openpgp';
import type { PgpState } from '@shared/types';
import {
  findEncryptionKey,
  findSigningKey,
  getDecryptionKeys,
  getVerificationKeys,
} from './keys';
import {
  fromBinary,
  getHeader,
  isContentHeader,
  parseContentType,
  parseHeaders,
  randomBoundary,
  splitEntity,
  splitMultipart,
  toBinary,
  toCRLF,
  type HeaderField,
} from './mime';

export {
  listKeys,
  generateKeyPair,
  importKey,
  exportPublicKey,
  deleteKey,
  findEncryptionKey,
  findSigningKey,
  missingEncryptionKeys,
} from './keys';

/** Errors that make a send permanently impossible (no retry). */
export class PgpError extends Error {}

const u8 = (s: string) => new Uint8Array(fromBinary(s));

function wrapArmored(armored: string) {
  return toCRLF(armored.trim());
}

/* ───────────────────────── Outgoing ───────────────────────── */

export interface ProtectOptions {
  raw: Buffer;
  accountId: string;
  senderEmail: string;
  /** Every envelope recipient (to/cc/bcc) */
  recipients: string[];
  encrypt: boolean;
  sign: boolean;
}

export async function protectOutgoing(
  userId: string,
  opts: ProtectOptions,
): Promise<{ raw: Buffer; encrypted: boolean; signed: boolean }> {
  if (!opts.encrypt && !opts.sign) return { raw: opts.raw, encrypted: false, signed: false };

  const text = toCRLF(toBinary(opts.raw));
  const { header, body } = splitEntity(text);
  const headers = parseHeaders(header);
  const outer = headers.filter((h) => !isContentHeader(h.name));
  const content = headers.filter((h) => isContentHeader(h.name));
  const inner = (content.length ? content.map((h) => h.raw).join('\r\n') : 'Content-Type: text/plain; charset=utf-8') + '\r\n\r\n' + body;

  const signingKey = opts.sign ? await findSigningKey(userId, opts.senderEmail, opts.accountId) : null;

  if (opts.encrypt) {
    const keys = new Map<string, openpgp.PublicKey>();
    for (const email of new Set(opts.recipients.map((r) => r.toLowerCase()))) {
      const key = await findEncryptionKey(userId, email);
      if (!key) throw new PgpError(`No public key for ${email}`);
      keys.set(key.getFingerprint(), key);
    }
    // Include the sender's own key so the Sent copy stays readable.
    const own = await findEncryptionKey(userId, opts.senderEmail);
    if (own) keys.set(own.getFingerprint(), own);

    let armored: string;
    try {
      armored = await openpgp.encrypt({
        message: await openpgp.createMessage({ binary: u8(inner) }),
        encryptionKeys: [...keys.values()],
        signingKeys: signingKey ?? undefined,
        format: 'armored',
      });
    } catch (err) {
      throw new PgpError(`Encryption failed: ${(err as Error).message}`);
    }
    const boundary = randomBoundary('enc');
    const newHeader =
      outer.map((h) => h.raw).join('\r\n') +
      `\r\nContent-Type: multipart/encrypted; protocol="application/pgp-encrypted";\r\n boundary="${boundary}"`;
    const newBody = [
      'This is an OpenPGP/MIME encrypted message (RFC 4880 and 3156)',
      `--${boundary}`,
      'Content-Type: application/pgp-encrypted',
      'Content-Description: PGP/MIME version identification',
      '',
      'Version: 1',
      '',
      `--${boundary}`,
      'Content-Type: application/octet-stream; name="encrypted.asc"',
      'Content-Description: OpenPGP encrypted message',
      'Content-Disposition: inline; filename="encrypted.asc"',
      '',
      wrapArmored(armored),
      '',
      `--${boundary}--`,
      '',
    ].join('\r\n');
    return { raw: fromBinary(newHeader + '\r\n\r\n' + newBody), encrypted: true, signed: !!signingKey };
  }

  // Sign only
  if (!signingKey) return { raw: opts.raw, encrypted: false, signed: false };
  let signature: string;
  try {
    signature = await openpgp.sign({
      message: await openpgp.createMessage({ binary: u8(inner) }),
      signingKeys: signingKey,
      detached: true,
      format: 'armored',
    });
  } catch (err) {
    throw new PgpError(`Signing failed: ${(err as Error).message}`);
  }
  let micalg = 'pgp-sha512';
  try {
    const sig = await openpgp.readSignature({ armoredSignature: signature });
    const packet = sig.packets[0] as unknown as { hashAlgorithm?: number };
    if (packet?.hashAlgorithm != null) micalg = 'pgp-' + openpgp.enums.read(openpgp.enums.hash, packet.hashAlgorithm).toLowerCase();
  } catch {
    /* keep default */
  }
  const boundary = randomBoundary('sig');
  const newHeader =
    outer.map((h) => h.raw).join('\r\n') +
    `\r\nContent-Type: multipart/signed; micalg=${micalg};\r\n protocol="application/pgp-signature"; boundary="${boundary}"`;
  const newBody = [
    'This is an OpenPGP/MIME signed message (RFC 4880 and 3156)',
    `--${boundary}`,
    inner,
    `--${boundary}`,
    'Content-Type: application/pgp-signature; name="signature.asc"',
    'Content-Description: OpenPGP digital signature',
    'Content-Disposition: attachment; filename="signature.asc"',
    '',
    wrapArmored(signature),
    '',
    `--${boundary}--`,
    '',
  ].join('\r\n');
  return { raw: fromBinary(newHeader + '\r\n\r\n' + newBody), encrypted: false, signed: true };
}

/* ───────────────────────── Incoming ───────────────────────── */

export interface DecryptResult {
  raw: Buffer;
  state: PgpState;
  signatureValid?: boolean;
  signedBy?: string;
}

function decodeTransfer(body: string, cte: string | undefined): string {
  const enc = (cte ?? '').trim().toLowerCase();
  if (enc === 'base64') return Buffer.from(body.replace(/[^A-Za-z0-9+/=]/g, ''), 'base64').toString('latin1');
  if (enc === 'quoted-printable') {
    return body.replace(/=\r?\n/g, '').replace(/=([0-9A-Fa-f]{2})/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));
  }
  return body;
}

function partBody(part: string): { headers: HeaderField[]; body: string } {
  const { header, body } = splitEntity(part);
  const headers = parseHeaders(header);
  return { headers, body: decodeTransfer(body, getHeader(headers, 'content-transfer-encoding')) };
}

async function evaluateSignatures(
  signatures: { keyID: openpgp.KeyID; verified: Promise<true> }[],
  verification: { key: openpgp.PublicKey; email: string }[],
): Promise<{ signatureValid?: boolean; signedBy?: string }> {
  if (signatures.length === 0) return {};
  let knownSignerFailed = false;
  for (const s of signatures) {
    const signer = verification.find((v) => v.key.getKeys(s.keyID).length > 0);
    // Without the signer's public key the signature can't be checked — that's "unverified", not "invalid".
    if (!signer) continue;
    try {
      await s.verified;
      return { signatureValid: true, signedBy: signer.email };
    } catch {
      knownSignerFailed = true;
      return { signatureValid: false, signedBy: signer.email };
    }
  }
  return knownSignerFailed ? { signatureValid: false } : {};
}

async function verifyMultipartSigned(
  userId: string,
  body: string,
  boundary: string,
): Promise<{ signedPart: string; signatureValid?: boolean; signedBy?: string } | null> {
  const parts = splitMultipart(body, boundary);
  if (parts.length < 2) return null;
  const signedPart = parts[0];
  const sig = partBody(parts[1]);
  try {
    const verification = await getVerificationKeys(userId);
    const signature = await openpgp.readSignature({ armoredSignature: sig.body.trim() });
    const message = await openpgp.createMessage({ binary: u8(signedPart) });
    const result = await openpgp.verify({
      message,
      signature,
      verificationKeys: verification.map((v) => v.key),
      format: 'binary',
    });
    return { signedPart, ...(await evaluateSignatures(result.signatures, verification)) };
  } catch {
    // Unparseable signature or no keys to check against → shown as "Signed · unverified".
    return { signedPart };
  }
}

function rebuild(outer: HeaderField[], innerEntity: string): Buffer {
  const headerText = outer
    .filter((h) => !isContentHeader(h.name))
    .map((h) => h.raw)
    .join('\r\n');
  return fromBinary(headerText + '\r\n' + innerEntity);
}

const PGP_MARKERS = ['application/pgp-encrypted', 'application/pgp-signature', '-----BEGIN PGP MESSAGE-----', '-----BEGIN PGP SIGNED MESSAGE-----'];

/**
 * Decrypt and/or verify an incoming RFC 822 message with the user's stored keys.
 * Returns null when the message carries no OpenPGP content. For encrypted mail the returned `raw` is the
 * decrypted message (original outer headers + decrypted inner entity) ready for mailparser.
 * States: 'decrypted' (ok), 'encrypted' (no matching private key), 'failed' (corrupt / error), 'signed' (signed only).
 */
export async function decryptIncoming(
  userId: string,
  raw: Buffer,
): Promise<{ raw: Buffer; state: PgpState; signatureValid?: boolean; signedBy?: string } | null> {
  const text = toBinary(raw);
  if (!PGP_MARKERS.some((m) => text.includes(m))) return null;
  const crlf = toCRLF(text);
  const { header, body } = splitEntity(crlf);
  const headers = parseHeaders(header);
  const ct = parseContentType(getHeader(headers, 'content-type'));

  /* PGP/MIME encrypted */
  if (ct.type === 'multipart/encrypted' && ct.params.boundary) {
    const parts = splitMultipart(body, ct.params.boundary);
    const encrypted =
      parts.map(partBody).find((p) => parseContentType(getHeader(p.headers, 'content-type')).type === 'application/octet-stream') ??
      (parts[1] ? partBody(parts[1]) : null);
    if (!encrypted) return { raw, state: 'failed' };
    const decryptionKeys = await getDecryptionKeys(userId);
    if (decryptionKeys.length === 0) return { raw, state: 'encrypted' };
    try {
      const verification = await getVerificationKeys(userId);
      const message = await openpgp.readMessage({ armoredMessage: encrypted.body.trim() });
      const { data, signatures } = await openpgp.decrypt({
        message,
        decryptionKeys,
        verificationKeys: verification.map((v) => v.key),
        format: 'binary',
      });
      let inner = toCRLF(Buffer.from(data).toString('latin1'));
      let sigInfo = await evaluateSignatures(signatures, verification);
      // Inner multipart/signed (sign-then-encrypt, RFC 3156 §6.1): verify and unwrap
      const innerSplit = splitEntity(inner);
      const innerCt = parseContentType(getHeader(parseHeaders(innerSplit.header), 'content-type'));
      if (innerCt.type === 'multipart/signed' && innerCt.params.boundary) {
        const verified = await verifyMultipartSigned(userId, innerSplit.body, innerCt.params.boundary);
        if (verified) {
          inner = verified.signedPart;
          sigInfo = { signatureValid: verified.signatureValid, signedBy: verified.signedBy };
        }
      }
      return { raw: rebuild(headers, inner), state: 'decrypted', ...sigInfo };
    } catch (err) {
      const msg = (err as Error).message ?? '';
      return { raw, state: /session key decryption failed|no decryption key|not find.*key/i.test(msg) ? 'encrypted' : 'failed' };
    }
  }

  /* PGP/MIME signed */
  if (ct.type === 'multipart/signed' && ct.params.boundary && /pgp-signature/i.test(ct.params.protocol ?? '')) {
    const verified = await verifyMultipartSigned(userId, body, ct.params.boundary);
    if (!verified) return null;
    return { raw, state: 'signed', signatureValid: verified.signatureValid, signedBy: verified.signedBy };
  }

  /* Inline PGP in a single text part */
  if (ct.type === 'text/plain') {
    const decoded = decodeTransfer(body, getHeader(headers, 'content-transfer-encoding'));
    const block = /-----BEGIN PGP MESSAGE-----[\s\S]*?-----END PGP MESSAGE-----/.exec(decoded);
    if (block) {
      const decryptionKeys = await getDecryptionKeys(userId);
      if (decryptionKeys.length === 0) return { raw, state: 'encrypted' };
      try {
        const verification = await getVerificationKeys(userId);
        const message = await openpgp.readMessage({ armoredMessage: block[0] });
        const { data, signatures } = await openpgp.decrypt({
          message,
          decryptionKeys,
          verificationKeys: verification.map((v) => v.key),
          format: 'binary',
        });
        const plain = Buffer.from(data).toString('utf8');
        const before = Buffer.from(decoded.slice(0, block.index), 'latin1').toString('utf8');
        const after = Buffer.from(decoded.slice(block.index + block[0].length), 'latin1').toString('utf8');
        const b64 = Buffer.from(before + plain + after, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
        const inner = 'Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' + b64 + '\r\n';
        return { raw: rebuild(headers, inner), state: 'decrypted', ...(await evaluateSignatures(signatures, verification)) };
      } catch (err) {
        const msg = (err as Error).message ?? '';
        return { raw, state: /session key decryption failed|no decryption key/i.test(msg) ? 'encrypted' : 'failed' };
      }
    }
    const signedBlock = /-----BEGIN PGP SIGNED MESSAGE-----[\s\S]*?-----END PGP SIGNATURE-----/.exec(decoded);
    if (signedBlock) {
      try {
        const verification = await getVerificationKeys(userId);
        const message = await openpgp.readCleartextMessage({ cleartextMessage: signedBlock[0] });
        const result = await openpgp.verify({ message, verificationKeys: verification.map((v) => v.key) });
        return { raw, state: 'signed', ...(await evaluateSignatures(result.signatures, verification)) };
      } catch {
        return { raw, state: 'signed' };
      }
    }
  }
  return null;
}
