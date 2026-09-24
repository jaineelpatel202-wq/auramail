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

/**
 * Derived keys are cached so every row read doesn't unwrap a DEK, but not for ever: an unbounded cache keeps the
 * encryption key of every user who has ever signed in resident for the life of the process, so a single heap dump
 * or core file hands over all of them at once. Entries are dropped once they go unused.
 */
const KEY_TTL_MS = 30 * 60_000;
const MAX_CACHED_KEYS = 200;
const keyCache = new Map<string, UserKeys & { usedAt: number }>();

function evictStaleKeys() {
  const cutoff = Date.now() - KEY_TTL_MS;
  for (const [id, k] of keyCache) {
    if (k.usedAt < cutoff) {
      k.encKey.fill(0);
      k.searchKey.fill(0);
      keyCache.delete(id);
    }
  }
  // Still too many (a burst of active users): drop the least recently used.
  if (keyCache.size > MAX_CACHED_KEYS) {
    const order = [...keyCache.entries()].sort((a, b) => a[1].usedAt - b[1].usedAt);
    for (const [id, k] of order.slice(0, keyCache.size - MAX_CACHED_KEYS)) {
      k.encKey.fill(0);
      k.searchKey.fill(0);
      keyCache.delete(id);
    }
  }
}
type WrappedDekLoader = (userId: string) => string | undefined;
let loader: WrappedDekLoader | null = null;

/** Registered by db bootstrap so crypto doesn't import the db module (avoids cycles). */
export function setWrappedDekLoader(fn: WrappedDekLoader) {
  loader = fn;
}

export function getUserKeys(userId: string): UserKeys {
  const cached = keyCache.get(userId);
  if (cached) {
    cached.usedAt = Date.now();
    return cached;
  }
  evictStaleKeys();
  if (!loader) throw new Error('Key loader not initialised');
  const wrapped = loader(userId);
  if (!wrapped) throw new Error(`No key material for user ${userId}`);
  const dek = unwrapDek(wrapped);
  const keys = { encKey: hkdf(dek, 'auramail/enc'), searchKey: hkdf(dek, 'auramail/search') };
  dek.fill(0);
  keyCache.set(userId, { ...keys, usedAt: Date.now() });
  return keys;
}

export function forgetUserKeys(userId: string) {
  const k = keyCache.get(userId);
  if (k) {
    k.encKey.fill(0);
    k.searchKey.fill(0);
  }
  keyCache.delete(userId);
}

export function generateWrappedDek(): string {
  const dek = crypto.randomBytes(32);
  const wrapped = wrapDek(dek);
  dek.fill(0);
  return wrapped;
}
