/**
 * OWNER: Agent B. OpenPGP key storage (pgp_keys). Private keys & passphrases only ever live inside data_enc.
 */
import * as openpgp from 'openpgp';
import type { PgpKey } from '@shared/types';
import { db } from '../../db';
import { blindHash, encryptJson, tryDecryptJson } from '../../crypto/cipher';
import { newId } from '../../lib/ids';
import { HttpError, badRequest } from '../../lib/http';
import { getAccount } from '../accounts';

interface PgpKeyRow {
  id: string;
  user_id: string;
  account_id: string | null;
  email_hash: string;
  kind: 'own' | 'contact';
  fingerprint: string;
  data_enc: string;
  created_at: number;
}

interface PgpKeyData {
  email: string;
  name: string;
  publicKey: string;
  privateKey?: string;
  passphrase?: string;
  algorithm: string;
  expiresAt: number | null;
}

const EMPTY: PgpKeyData = { email: '', name: '', publicKey: '', algorithm: '', expiresAt: null };

export const pgpEmailHash = (userId: string, email: string) => blindHash(userId, email.trim().toLowerCase(), 'pgp');

function rowToKey(userId: string, row: PgpKeyRow, data?: PgpKeyData): PgpKey {
  const d = data ?? tryDecryptJson<PgpKeyData>(userId, row.data_enc, EMPTY);
  return {
    id: row.id,
    kind: row.kind,
    email: d.email,
    name: d.name,
    fingerprint: row.fingerprint,
    algorithm: d.algorithm,
    hasPrivate: !!d.privateKey,
    accountId: row.account_id,
    createdAt: row.created_at,
    expiresAt: d.expiresAt,
  };
}

export function listKeys(userId: string): PgpKey[] {
  return db
    .prepare<[string], PgpKeyRow>('SELECT * FROM pgp_keys WHERE user_id = ? ORDER BY kind DESC, created_at DESC')
    .all(userId)
    .map((r) => rowToKey(userId, r));
}

function getRow(userId: string, id: string): PgpKeyRow | undefined {
  return db.prepare<[string, string], PgpKeyRow>('SELECT * FROM pgp_keys WHERE id = ? AND user_id = ?').get(id, userId);
}

/* ───────── Metadata helpers ───────── */

const ALG_NAMES: Record<string, string> = {
  eddsaLegacy: 'EdDSA',
  ed25519: 'Ed25519',
  ed448: 'Ed448',
  ecdsa: 'ECDSA',
  rsaEncryptSign: 'RSA',
  rsaSign: 'RSA',
  rsaEncrypt: 'RSA',
  dsa: 'DSA',
};
const CURVE_NAMES: Record<string, string> = {
  ed25519Legacy: 'Curve25519',
  curve25519Legacy: 'Curve25519',
  nistP256: 'P-256',
  nistP384: 'P-384',
  nistP521: 'P-521',
  secp256k1: 'secp256k1',
  brainpoolP256r1: 'brainpoolP256r1',
  brainpoolP384r1: 'brainpoolP384r1',
  brainpoolP512r1: 'brainpoolP512r1',
};

function describeAlgorithm(key: openpgp.Key): string {
  const info = key.getAlgorithmInfo() as { algorithm: string; bits?: number; curve?: string };
  const alg = ALG_NAMES[info.algorithm] ?? info.algorithm;
  if (info.bits) return `${alg} ${info.bits}`;
  if (info.curve) return `ECC ${CURVE_NAMES[info.curve] ?? info.curve} (${alg})`;
  return alg;
}

async function keyIdentity(key: openpgp.Key): Promise<{ email: string; name: string }> {
  try {
    const primary = await key.getPrimaryUser();
    const uid = primary.user.userID;
    if (uid?.email) return { email: uid.email, name: uid.name ?? '' };
  } catch {
    /* fall through to raw user ids */
  }
  for (const raw of key.getUserIDs()) {
    const m = /^(.*?)\s*<([^>]+@[^>]+)>\s*$/.exec(raw) ?? /^()([^\s<>]+@[^\s<>]+)$/.exec(raw.trim());
    if (m) return { email: m[2], name: m[1].replace(/^"|"$/g, '') };
  }
  return { email: '', name: '' };
}

async function expiration(key: openpgp.Key): Promise<number | null> {
  try {
    const exp = await key.getExpirationTime();
    return exp instanceof Date ? exp.getTime() : null;
  } catch {
    return null;
  }
}

function requireOwnedAccount(userId: string, accountId: string | null | undefined): string | null {
  if (!accountId) return null;
  if (!getAccount(userId, accountId)) throw new HttpError(404, 'Account not found');
  return accountId;
}

/* ───────── CRUD ───────── */

export async function generateKeyPair(
  userId: string,
  input: { name: string; email: string; accountId?: string | null; passphrase?: string | null },
): Promise<PgpKey> {
  const accountId = requireOwnedAccount(userId, input.accountId);
  const passphrase = input.passphrase || undefined;
  const { privateKey, publicKey } = await openpgp.generateKey({
    type: 'ecc',
    curve: 'curve25519Legacy',
    userIDs: [{ name: input.name, email: input.email }],
    passphrase,
    format: 'armored',
  });
  const parsed = await openpgp.readKey({ armoredKey: publicKey });
  const data: PgpKeyData = {
    email: input.email,
    name: input.name,
    publicKey,
    privateKey,
    passphrase,
    algorithm: describeAlgorithm(parsed),
    expiresAt: await expiration(parsed),
  };
  const id = newId();
  const fingerprint = parsed.getFingerprint().toUpperCase();
  db.prepare(
    `INSERT INTO pgp_keys (id, user_id, account_id, email_hash, kind, fingerprint, data_enc, created_at) VALUES (?, ?, ?, ?, 'own', ?, ?, ?)`,
  ).run(id, userId, accountId, pgpEmailHash(userId, input.email), fingerprint, encryptJson(userId, data), Date.now());
  return rowToKey(userId, getRow(userId, id)!, data);
}

export async function importKey(
  userId: string,
  input: { armored: string; passphrase?: string | null; accountId?: string | null },
): Promise<PgpKey> {
  const accountId = requireOwnedAccount(userId, input.accountId);
  let key: openpgp.Key;
  try {
    key = await openpgp.readKey({ armoredKey: input.armored.trim() });
  } catch (err) {
    throw badRequest(`Not a valid OpenPGP key: ${(err as Error).message}`);
  }
  const { email, name } = await keyIdentity(key);
  if (!email) throw badRequest('The key has no user ID with an email address');

  let privateKey: string | undefined;
  let passphrase: string | undefined;
  if (key.isPrivate()) {
    const priv = key as openpgp.PrivateKey;
    if (!priv.isDecrypted()) {
      if (!input.passphrase) throw badRequest('This private key is passphrase-protected — provide the passphrase to import it');
      try {
        await openpgp.decryptKey({ privateKey: priv, passphrase: input.passphrase });
      } catch {
        throw badRequest('Incorrect passphrase for this private key');
      }
      passphrase = input.passphrase;
    }
    privateKey = priv.armor();
  }
  const publicKey = key.toPublic().armor();
  const fingerprint = key.getFingerprint().toUpperCase();
  const data: PgpKeyData = {
    email,
    name,
    publicKey,
    privateKey,
    passphrase,
    algorithm: describeAlgorithm(key),
    expiresAt: await expiration(key),
  };
  const kind = privateKey ? 'own' : 'contact';

  const existing = db
    .prepare<[string, string], PgpKeyRow>('SELECT * FROM pgp_keys WHERE user_id = ? AND fingerprint = ?')
    .get(userId, fingerprint);
  if (existing) {
    const current = tryDecryptJson<PgpKeyData>(userId, existing.data_enc, EMPTY);
    if (current.privateKey || !privateKey) throw new HttpError(409, 'This key has already been imported');
    // Upgrade a previously imported public key with its private half
    db.prepare('UPDATE pgp_keys SET kind = ?, data_enc = ?, account_id = COALESCE(?, account_id) WHERE id = ? AND user_id = ?').run(
      kind,
      encryptJson(userId, data),
      accountId,
      existing.id,
      userId,
    );
    return rowToKey(userId, getRow(userId, existing.id)!, data);
  }
  const id = newId();
  db.prepare(
    `INSERT INTO pgp_keys (id, user_id, account_id, email_hash, kind, fingerprint, data_enc, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, userId, accountId, pgpEmailHash(userId, email), kind, fingerprint, encryptJson(userId, data), Date.now());
  return rowToKey(userId, getRow(userId, id)!, data);
}

export function exportPublicKey(userId: string, id: string): { armored: string; email: string; fingerprint: string } {
  const row = getRow(userId, id);
  if (!row) throw new HttpError(404, 'Key not found');
  const d = tryDecryptJson<PgpKeyData>(userId, row.data_enc, EMPTY);
  if (!d.publicKey) throw new HttpError(500, 'Key data could not be decrypted');
  return { armored: d.publicKey, email: d.email, fingerprint: row.fingerprint };
}

export function deleteKey(userId: string, id: string) {
  const r = db.prepare('DELETE FROM pgp_keys WHERE id = ? AND user_id = ?').run(id, userId);
  if (r.changes === 0) throw new HttpError(404, 'Key not found');
  parsedCache.clear();
}

/* ───────── Parsed-key lookups (used for sending / receiving) ───────── */

const parsedCache = new Map<string, openpgp.Key>();

async function parsePublic(row: PgpKeyRow, d: PgpKeyData): Promise<openpgp.PublicKey | null> {
  const cacheKey = `pub:${row.id}:${row.fingerprint}`;
  const hit = parsedCache.get(cacheKey);
  if (hit) return hit as openpgp.PublicKey;
  try {
    const key = await openpgp.readKey({ armoredKey: d.publicKey });
    const pub = key.isPrivate() ? key.toPublic() : (key as openpgp.PublicKey);
    parsedCache.set(cacheKey, pub);
    return pub;
  } catch {
    return null;
  }
}

async function parsePrivate(row: PgpKeyRow, d: PgpKeyData): Promise<openpgp.PrivateKey | null> {
  if (!d.privateKey) return null;
  const cacheKey = `priv:${row.id}:${row.fingerprint}`;
  const hit = parsedCache.get(cacheKey);
  if (hit) return hit as openpgp.PrivateKey;
  try {
    let key = await openpgp.readPrivateKey({ armoredKey: d.privateKey });
    if (!key.isDecrypted()) {
      if (!d.passphrase) return null;
      key = await openpgp.decryptKey({ privateKey: key, passphrase: d.passphrase });
    }
    parsedCache.set(cacheKey, key);
    return key;
  } catch {
    return null;
  }
}

function rowsForEmail(userId: string, email: string): { row: PgpKeyRow; data: PgpKeyData }[] {
  return db
    .prepare<[string, string], PgpKeyRow>('SELECT * FROM pgp_keys WHERE user_id = ? AND email_hash = ? ORDER BY created_at DESC')
    .all(userId, pgpEmailHash(userId, email))
    .map((row) => ({ row, data: tryDecryptJson<PgpKeyData>(userId, row.data_enc, EMPTY) }));
}

async function isUsableForEncryption(key: openpgp.PublicKey): Promise<boolean> {
  try {
    await key.getEncryptionKey();
    return true;
  } catch {
    return false;
  }
}

/** Newest valid (non-expired, non-revoked) public key able to encrypt for this address. */
export async function findEncryptionKey(userId: string, email: string): Promise<openpgp.PublicKey | null> {
  for (const { row, data } of rowsForEmail(userId, email)) {
    const key = await parsePublic(row, data);
    if (key && (await isUsableForEncryption(key))) return key;
  }
  return null;
}

/** Recipients (lower-cased) without a usable public key. */
export async function missingEncryptionKeys(userId: string, emails: string[]): Promise<string[]> {
  const missing: string[] = [];
  for (const email of new Set(emails.map((e) => e.toLowerCase()))) {
    if (!(await findEncryptionKey(userId, email))) missing.push(email);
  }
  return missing;
}

/** The user's own unlocked private key for an address (prefers keys bound to the account). */
export async function findSigningKey(userId: string, email: string, accountId?: string): Promise<openpgp.PrivateKey | null> {
  const rows = rowsForEmail(userId, email).filter((r) => r.row.kind === 'own' && r.data.privateKey);
  rows.sort((a, b) => Number(b.row.account_id === accountId) - Number(a.row.account_id === accountId));
  for (const { row, data } of rows) {
    const key = await parsePrivate(row, data);
    if (!key) continue;
    try {
      await key.getSigningKey();
      return key;
    } catch {
      /* expired / revoked — try the next */
    }
  }
  return null;
}

function allRows(userId: string) {
  return db
    .prepare<[string], PgpKeyRow>('SELECT * FROM pgp_keys WHERE user_id = ?')
    .all(userId)
    .map((row) => ({ row, data: tryDecryptJson<PgpKeyData>(userId, row.data_enc, EMPTY) }));
}

/** Every unlocked private key of the user (for decrypting incoming mail). */
export async function getDecryptionKeys(userId: string): Promise<openpgp.PrivateKey[]> {
  const out: openpgp.PrivateKey[] = [];
  for (const { row, data } of allRows(userId)) {
    if (!data.privateKey) continue;
    const key = await parsePrivate(row, data);
    if (key) out.push(key);
  }
  return out;
}

/** Every public key of the user (own + contacts) with the address it was stored under. */
export async function getVerificationKeys(userId: string): Promise<{ key: openpgp.PublicKey; email: string }[]> {
  const out: { key: openpgp.PublicKey; email: string }[] = [];
  for (const { row, data } of allRows(userId)) {
    const key = await parsePublic(row, data);
    if (key) out.push({ key, email: data.email });
  }
  return out;
}
