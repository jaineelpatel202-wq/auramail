import crypto from 'node:crypto';
import fs from 'node:fs';
import { config } from '../config';

/**
 * Key hierarchy
 *   master key (32B)  — AURAMAIL_MASTER_KEY env (base64) or data/master.key (0600), created on first run
 *     └─ wraps each user's DEK (32B random, stored wrapped in users.wrapped_dek)
 *          ├─ encKey    = HKDF(DEK, "auramail/enc")     → AES-256-GCM for all user data
 *          └─ searchKey = HKDF(DEK, "auramail/search")  → HMAC blind indexes (search, grouping, lookups)
 */

let masterKey: Buffer | null = null;

export function getMasterKey(): Buffer {
  if (masterKey) return masterKey;
  const fromEnv = process.env.AURAMAIL_MASTER_KEY;
  if (fromEnv) {
    const key = Buffer.from(fromEnv, 'base64');
    if (key.length !== 32) throw new Error('AURAMAIL_MASTER_KEY must be 32 bytes, base64-encoded');
    masterKey = key;
    return key;
  }
  if (fs.existsSync(config.masterKeyFile)) {
    const key = Buffer.from(fs.readFileSync(config.masterKeyFile, 'utf8').trim(), 'base64');
    if (key.length !== 32) throw new Error(`Invalid master key in ${config.masterKeyFile}`);
    masterKey = key;
    return key;
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(config.masterKeyFile, key.toString('base64'), { mode: 0o600 });
  console.log(`[crypto] generated new master key at ${config.masterKeyFile} — back it up; data cannot be decrypted without it`);
  masterKey = key;
  return key;
}

export function hkdf(key: Buffer, info: string): Buffer {
  return Buffer.from(crypto.hkdfSync('sha256', key, Buffer.alloc(0), Buffer.from(info), 32));
}

/** AES-256-GCM; output = iv(12) | tag(16) | ciphertext */
export function aesGcmEncrypt(key: Buffer, plaintext: Buffer, aad?: Buffer): Buffer {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aad) cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]);
}

export function aesGcmDecrypt(key: Buffer, payload: Buffer, aad?: Buffer): Buffer {
  if (payload.length < 28) throw new Error('Ciphertext too short');
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  if (aad) decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]);
}

export function wrapDek(dek: Buffer): string {
  return aesGcmEncrypt(getMasterKey(), dek, Buffer.from('auramail/dek')).toString('base64');
}

export function unwrapDek(wrapped: string): Buffer {
  return aesGcmDecrypt(getMasterKey(), Buffer.from(wrapped, 'base64'), Buffer.from('auramail/dek'));
}

export interface UserKeys {
  encKey: Buffer;
  searchKey: Buffer;
}

const keyCache = new Map<string, UserKeys>();
type WrappedDekLoader = (userId: string) => string | undefined;
let loader: WrappedDekLoader | null = null;

/** Registered by db bootstrap so crypto doesn't import the db module (avoids cycles). */
export function setWrappedDekLoader(fn: WrappedDekLoader) {
  loader = fn;
}

export function getUserKeys(userId: string): UserKeys {
  const cached = keyCache.get(userId);
  if (cached) return cached;
  if (!loader) throw new Error('Key loader not initialised');
  const wrapped = loader(userId);
  if (!wrapped) throw new Error(`No key material for user ${userId}`);
  const dek = unwrapDek(wrapped);
  const keys = { encKey: hkdf(dek, 'auramail/enc'), searchKey: hkdf(dek, 'auramail/search') };
  dek.fill(0);
  keyCache.set(userId, keys);
  return keys;
}

export function forgetUserKeys(userId: string) {
  keyCache.delete(userId);
}

export function generateWrappedDek(): string {
  const dek = crypto.randomBytes(32);
  const wrapped = wrapDek(dek);
  dek.fill(0);
  return wrapped;
}
