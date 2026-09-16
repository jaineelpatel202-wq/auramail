/**
 * OWNER: Agent D (platform). Instance-level configuration stored encrypted (instance key) in `app_config`.
 * Used for VAPID keys and OAuth client credentials.
 */
import { db } from '../../db';
import { decryptInstance, encryptInstance } from '../../crypto/cipher';

export function getAppConfig<T>(key: string): T | null {
  const row = db.prepare<[string], { value_enc: string }>('SELECT value_enc FROM app_config WHERE key = ?').get(key);
  if (!row) return null;
  try {
    return decryptInstance<T>(row.value_enc);
  } catch (err) {
    console.error(`[app_config] cannot decrypt "${key}"`, (err as Error).message);
    return null;
  }
}

export function setAppConfig(key: string, value: unknown) {
  db.prepare(
    `INSERT INTO app_config (key, value_enc, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_enc = excluded.value_enc, updated_at = excluded.updated_at`,
  ).run(key, encryptInstance(value), Date.now());
}

/** Insert only when the key is absent. Returns true when this call wrote the value. */
export function setAppConfigIfAbsent(key: string, value: unknown): boolean {
  const r = db
    .prepare('INSERT OR IGNORE INTO app_config (key, value_enc, updated_at) VALUES (?, ?, ?)')
    .run(key, encryptInstance(value), Date.now());
  return r.changes > 0;
}

export function deleteAppConfig(key: string) {
  db.prepare('DELETE FROM app_config WHERE key = ?').run(key);
}
