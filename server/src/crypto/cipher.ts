import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { aesGcmDecrypt, aesGcmEncrypt, getMasterKey, getUserKeys, hkdf } from './keys';

/**
 * Field-level encryption for everything a user owns.
 *
 * String tokens: "e1.<base64>" (raw) or "z1.<base64>" (deflated before encryption, used when > 512 bytes)
 * Buffers:       1 version byte (0x01 raw, 0x02 deflated) + iv|tag|ct
 */

const COMPRESS_THRESHOLD = 512;
const SEP = '|';

export function encryptString(userId: string, plaintext: string): string {
  return encryptWithKey(getUserKeys(userId).encKey, plaintext);
}

export function decryptString(userId: string, token: string): string {
  return decryptWithKey(getUserKeys(userId).encKey, token);
}

export function encryptJson(userId: string, value: unknown): string {
  return encryptString(userId, JSON.stringify(value));
}

export function decryptJson<T>(userId: string, token: string): T {
  return JSON.parse(decryptString(userId, token)) as T;
}

/** Decrypt JSON, returning `fallback` instead of throwing (use for list rendering so one bad row can't break a page). */
export function tryDecryptJson<T>(userId: string, token: string | null | undefined, fallback: T): T {
  if (!token) return fallback;
  try {
    return decryptJson<T>(userId, token);
  } catch (err) {
    console.error('[crypto] decrypt failed', (err as Error).message);
    return fallback;
  }
}

export function encryptBuffer(userId: string, data: Buffer): Buffer {
  const key = getUserKeys(userId).encKey;
  if (data.length > COMPRESS_THRESHOLD) {
    const deflated = zlib.deflateRawSync(data);
    if (deflated.length < data.length * 0.9) {
      return Buffer.concat([Buffer.from([0x02]), aesGcmEncrypt(key, deflated)]);
    }
  }
  return Buffer.concat([Buffer.from([0x01]), aesGcmEncrypt(key, data)]);
}

export function decryptBuffer(userId: string, payload: Buffer): Buffer {
  const key = getUserKeys(userId).encKey;
  const version = payload[0];
  const body = aesGcmDecrypt(key, payload.subarray(1));
  if (version === 0x02) return zlib.inflateRawSync(body);
  if (version === 0x01) return body;
  throw new Error('Unknown ciphertext version');
}

/**
 * Deterministic keyed hash for equality lookups / grouping (sender address, Message-ID, folder path…). 32 hex chars.
 * Normalise the value yourself (e.g. lowercase addresses) before hashing.
 */
export function blindHash(userId: string, value: string, purpose = 'eq'): string {
  return crypto
    .createHmac('sha256', getUserKeys(userId).searchKey)
    .update(purpose + SEP + value)
    .digest('hex')
    .slice(0, 32);
}

/** Compact binary search token (12 bytes) for the blind search index. */
export function searchToken(userId: string, token: string): Buffer {
  return crypto.createHmac('sha256', getUserKeys(userId).searchKey).update('tok' + SEP + token).digest().subarray(0, 12);
}

/* ── Instance-level secrets (not owned by one user): VAPID keys, OAuth client config, user profiles ── */

let masterEncKey: Buffer | null = null;
let masterHashKey: Buffer | null = null;
function masterKeys() {
  if (!masterEncKey || !masterHashKey) {
    masterEncKey = hkdf(getMasterKey(), 'auramail/instance-enc');
    masterHashKey = hkdf(getMasterKey(), 'auramail/instance-hash');
  }
  return { enc: masterEncKey, hash: masterHashKey };
}

export function encryptInstance(value: unknown): string {
  return encryptWithKey(masterKeys().enc, JSON.stringify(value));
}

export function decryptInstance<T>(token: string): T {
  return JSON.parse(decryptWithKey(masterKeys().enc, token)) as T;
}

export function instanceHash(value: string): string {
  return crypto.createHmac('sha256', masterKeys().hash).update(value).digest('hex').slice(0, 40);
}

function encryptWithKey(key: Buffer, plaintext: string): string {
  const raw = Buffer.from(plaintext, 'utf8');
  if (raw.length > COMPRESS_THRESHOLD) {
    const deflated = zlib.deflateRawSync(raw);
    if (deflated.length < raw.length * 0.9) return 'z1.' + aesGcmEncrypt(key, deflated).toString('base64');
  }
  return 'e1.' + aesGcmEncrypt(key, raw).toString('base64');
}

function decryptWithKey(key: Buffer, token: string): string {
  const prefix = token.slice(0, 3);
  const body = Buffer.from(token.slice(3), 'base64');
  if (prefix === 'e1.') return aesGcmDecrypt(key, body).toString('utf8');
  if (prefix === 'z1.') return zlib.inflateRawSync(aesGcmDecrypt(key, body)).toString('utf8');
  throw new Error('Unknown ciphertext format');
}
