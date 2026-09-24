/**
 * Encrypted response cache (token saver). Keyed by an HMAC, under the user's own key, of
 * (kind + provider + model + normalised inputs) — see cacheKey.
 * LRU-ish: ~2000 entries per user, least-recently-used rows pruned.
 */
import crypto from 'node:crypto';
import { db } from '../../db';
import { blindHash, encryptJson, tryDecryptJson } from '../../crypto/cipher';
import { getSettings } from '../settings';

const MAX_ENTRIES = 2000;
const PRUNE_TO = 1800;
const writesSincePrune = new Map<string, number>();

function normalize(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(/\s+/g, ' ').trim();
  if (Array.isArray(value)) return value.map(normalize);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(value).sort()) {
      const v = (value as Record<string, unknown>)[k];
      if (v !== undefined && v !== null && v !== '') out[k] = normalize(v);
    }
    return out;
  }
  return value;
}

/** Bump when prompts or the built-in engine change so stale cached outputs aren't served. */
const ENGINE_VERSION = 'e3';

/**
 * Keyed with the user's own search key, not a bare SHA-256.
 *
 * An unkeyed hash of the inputs is a guess-and-check oracle: anyone holding a copy of the database can hash a
 * guessed subject or a known template and see whether the row exists, without the encryption key. Every other
 * content-derived value in the schema is an HMAC under the user's key; this one was the exception.
 */
export function cacheKey(userId: string, kind: string, provider: string, model: string, inputs: unknown): string {
  return blindHash(userId, JSON.stringify([ENGINE_VERSION, kind, provider, model, normalize(inputs)]), 'aicache');
}

export function cacheEnabled(userId: string): boolean {
  return getSettings(userId).ai.cacheResponses;
}

export function cacheGet<T>(userId: string, key: string): T | null {
  if (!cacheEnabled(userId)) return null;
  const row = db.prepare<[string, string], { value_enc: string }>('SELECT value_enc FROM ai_cache WHERE user_id = ? AND cache_key = ?').get(userId, key);
  if (!row) return null;
  const value = tryDecryptJson<T | null>(userId, row.value_enc, null);
  if (value === null) {
    db.prepare('DELETE FROM ai_cache WHERE user_id = ? AND cache_key = ?').run(userId, key);
    return null;
  }
  db.prepare('UPDATE ai_cache SET hits = hits + 1, last_used_at = ? WHERE user_id = ? AND cache_key = ?').run(Date.now(), userId, key);
  return value;
}

export function cacheSet(userId: string, key: string, kind: string, value: unknown) {
  if (!cacheEnabled(userId)) return;
  const ts = Date.now();
  db.prepare(
    `INSERT INTO ai_cache (user_id, cache_key, kind, value_enc, hits, created_at, last_used_at) VALUES (?, ?, ?, ?, 0, ?, ?)
     ON CONFLICT(user_id, cache_key) DO UPDATE SET value_enc = excluded.value_enc, last_used_at = excluded.last_used_at`,
  ).run(userId, key, kind, encryptJson(userId, value), ts, ts);
  const writes = (writesSincePrune.get(userId) ?? 0) + 1;
  writesSincePrune.set(userId, writes);
  if (writes >= 25) {
    writesSincePrune.set(userId, 0);
    pruneCache(userId);
  }
}

export function pruneCache(userId: string) {
  const n = cacheCount(userId);
  if (n <= MAX_ENTRIES) return 0;
  return db
    .prepare(
      `DELETE FROM ai_cache WHERE user_id = ? AND cache_key IN (
         SELECT cache_key FROM ai_cache WHERE user_id = ? ORDER BY last_used_at ASC LIMIT ?)`,
    )
    .run(userId, userId, n - PRUNE_TO).changes;
}

export function cacheCount(userId: string): number {
  return db.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM ai_cache WHERE user_id = ?').get(userId)?.n ?? 0;
}

export function clearCache(userId: string): number {
  return db.prepare('DELETE FROM ai_cache WHERE user_id = ?').run(userId).changes;
}

/**
 * Get-or-compute helper. `compute` returns the value plus whether it may be cached
 * (e.g. don't cache results produced by a fallback after an LLM error).
 */
export async function cached<T>(
  userId: string,
  kind: string,
  provider: string,
  model: string,
  inputs: unknown,
  compute: () => Promise<{ value: T; cacheable?: boolean }>,
): Promise<{ value: T; cached: boolean }> {
  const key = cacheKey(userId, kind, provider, model, inputs);
  const hit = cacheGet<T>(userId, key);
  if (hit !== null) return { value: hit, cached: true };
  const { value, cacheable = true } = await compute();
  if (cacheable) cacheSet(userId, key, kind, value);
  return { value, cached: false };
}
