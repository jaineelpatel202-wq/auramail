/**
 * Encrypted EmbeddingGemma vectors for reply memory ('pair:<reply id>') and AuraAI items ('mem:<id>').
 * Vectors are derived from mail, so they're encrypted with the owner's key like the text they came from.
 */
import { db } from '../../../db';
import { decryptString, encryptString } from '../../../crypto/cipher';
import { getSettings } from '../../settings';
import { EMBED_DIMS, embedTexts } from '../runtime/host';
import { EMBED_MODEL, isInstalled } from '../runtime/models';
import { runtimeInstalled } from '../providers/gemma';

export type Embedder = (texts: string[]) => Promise<Float32Array[]>;

let embedder: Embedder = embedTexts;
let embedderAvailable = () => isInstalled(EMBED_MODEL) && runtimeInstalled('@huggingface/transformers');

/** Test hook: a deterministic embedder that needs no model files. */
export function setEmbedderForTests(fn: Embedder | null) {
  embedder = fn ?? embedTexts;
  embedderAvailable = fn ? () => true : () => isInstalled(EMBED_MODEL) && runtimeInstalled('@huggingface/transformers');
  cache.clear();
}

export function semanticEnabled(userId: string): boolean {
  return getSettings(userId).ai.semanticMemory && embedderAvailable();
}

function encode(userId: string, v: Float32Array): string {
  return encryptString(userId, Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString('base64'));
}

function decode(userId: string, enc: string): Float32Array | null {
  try {
    const buf = Buffer.from(decryptString(userId, enc), 'base64');
    const v = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
    return v.length === EMBED_DIMS ? Float32Array.from(v) : null;
  } catch {
    return null;
  }
}

/* In-memory decrypted copy per user, invalidated on every write */
const cache = new Map<string, Map<string, Float32Array>>();

export function loadVectors(userId: string): Map<string, Float32Array> {
  let m = cache.get(userId);
  if (m) return m;
  m = new Map();
  const rows = db.prepare<[string, string], { item_key: string; vec_enc: string }>('SELECT item_key, vec_enc FROM ai_vectors WHERE user_id = ? AND model = ?').all(userId, EMBED_MODEL);
  for (const r of rows) {
    const v = decode(userId, r.vec_enc);
    if (v) m.set(r.item_key, v);
  }
  cache.set(userId, m);
  return m;
}

export function saveVectors(userId: string, items: { key: string; vec: Float32Array }[]) {
  if (!items.length) return;
  const stmt = db.prepare(
    `INSERT INTO ai_vectors (user_id, item_key, model, vec_enc, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, item_key) DO UPDATE SET model = excluded.model, vec_enc = excluded.vec_enc, created_at = excluded.created_at`,
  );
  const now = Date.now();
  for (const { key, vec } of items) stmt.run(userId, key, EMBED_MODEL, encode(userId, vec), now);
  const m = cache.get(userId);
  if (m) for (const { key, vec } of items) m.set(key, vec);
}

export function deleteVectors(userId: string, keys: string[]) {
  const stmt = db.prepare('DELETE FROM ai_vectors WHERE user_id = ? AND item_key = ?');
  for (const k of keys) stmt.run(userId, k);
  const m = cache.get(userId);
  if (m) for (const k of keys) m.delete(k);
}

export function forgetVectors(userId: string) {
  cache.delete(userId);
}

/** Embed texts, or null when semantic memory is off/unavailable or the model failed (callers fall back to keywords). */
export async function tryEmbed(userId: string, texts: string[]): Promise<Float32Array[] | null> {
  if (!texts.length || !semanticEnabled(userId)) return null;
  try {
    return await embedder(texts);
  } catch (err) {
    console.warn('[ai] embedding unavailable:', (err as Error).message);
    return null;
  }
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

/**
 * EmbeddingGemma puts unrelated emails around 0.45 and paraphrases above 0.8. Map cosine to a 0–1 relevance so it
 * can be blended with the keyword score (0.5 → 0, 1 → 1).
 */
export function relevance(cos: number): number {
  return Math.max(0, Math.min(1, (cos - 0.5) / 0.5));
}

/* ───────────── Background indexing ───────────── */

const indexing = new Set<string>();

/** Embed items that have no vector yet (batched, one user at a time). Fire-and-forget. */
export function indexMissing(userId: string, items: { key: string; text: string }[]) {
  if (indexing.has(userId) || !semanticEnabled(userId)) return;
  const have = loadVectors(userId);
  const todo = items.filter((i) => !have.has(i.key) && i.text.trim());
  if (!todo.length) return;
  indexing.add(userId);
  (async () => {
    for (let i = 0; i < todo.length; i += 16) {
      const batch = todo.slice(i, i + 16);
      const vecs = await tryEmbed(userId, batch.map((b) => b.text));
      if (!vecs) break;
      saveVectors(userId, batch.map((b, j) => ({ key: b.key, vec: vecs[j] })));
    }
  })()
    .catch((err) => console.warn('[ai] indexing failed:', (err as Error).message))
    .finally(() => indexing.delete(userId));
}

export function isIndexing(userId: string) {
  return indexing.has(userId);
}
