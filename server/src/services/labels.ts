/**
 * Custom labels — AuraMail-only tags (never synced to the mail server).
 * Label names/colours are encrypted with the user's key; `name_hash` enforces unique names without plaintext.
 * Emails are linked through `labelKey` (Message-ID hash), so labels survive moves and resyncs.
 */
import type { AccentColor, Label, LabelInput, LabelPatch } from '@shared/types';
import { db, placeholders, tx } from '../db';
import { blindHash, encryptJson, tryDecryptJson } from '../crypto/cipher';
import { HttpError } from '../lib/http';
import { newId } from '../lib/ids';
import { publish } from '../realtime/hub';
import { labelKey } from './store';

export const LABEL_COLORS: AccentColor[] = ['blue', 'indigo', 'violet', 'pink', 'rose', 'orange', 'amber', 'emerald', 'teal', 'cyan', 'graphite'];
const MAX_LABELS = 500;

interface LabelRow {
  id: string;
  user_id: string;
  name_hash: string;
  data_enc: string;
  sort_order: number;
}

interface LabelData {
  name: string;
  color: AccentColor;
}

const nameHash = (userId: string, name: string) => blindHash(userId, name.toLowerCase(), 'label');

function cleanName(name: unknown): string {
  const n = typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '';
  if (!n) throw new HttpError(400, 'Label name is required');
  if (n.length > 60) throw new HttpError(400, 'Label names can be at most 60 characters');
  return n;
}

function cleanColor(color: unknown): AccentColor {
  if (!LABEL_COLORS.includes(color as AccentColor)) throw new HttpError(400, 'Unknown label colour');
  return color as AccentColor;
}

function getLabelRow(userId: string, labelId: string): LabelRow {
  const row = db.prepare<[string, string], LabelRow>('SELECT * FROM labels WHERE id = ? AND user_id = ?').get(labelId, userId);
  if (!row) throw new HttpError(404, 'Label not found');
  return row;
}

function assertNameFree(userId: string, name: string, exceptId?: string) {
  const clash = db.prepare<[string, string], { id: string }>('SELECT id FROM labels WHERE user_id = ? AND name_hash = ?').get(userId, nameHash(userId, name));
  if (clash && clash.id !== exceptId) throw new HttpError(409, `A label named "${name}" already exists`);
}

function notify(userId: string) {
  publish(userId, { type: 'labels:updated' });
}

export function listLabels(userId: string): Label[] {
  const rows = db.prepare<[string], LabelRow>('SELECT * FROM labels WHERE user_id = ? ORDER BY sort_order, created_at').all(userId);
  /*
   * A label's key is the Message-ID hash, or 'id:' + the row id for mail without one. Matching that with one
   * COALESCE expression gave SQLite nothing to index, so it walked every message the person owns for every refresh
   * of the sidebar — two seconds on a large mailbox, after every push from the server. Two plain joins, one per
   * kind of key, each land on an index.
   */
  const unread = new Map(
    db
      .prepare<[string, string], { label_id: string; n: number }>(
        `SELECT label_id, COUNT(DISTINCT id) AS n FROM (
           SELECT ml.label_id, m.id
           FROM message_labels ml
           JOIN messages m ON m.user_id = ml.user_id AND m.message_id_hash = ml.msg_key
           JOIN folders f ON f.id = m.folder_id
           WHERE ml.user_id = ? AND m.seen = 0
             AND (f.special_use IS NULL OR f.special_use NOT IN ('trash', 'junk', 'all', 'flagged'))
           UNION ALL
           SELECT ml.label_id, m.id
           FROM message_labels ml
           JOIN messages m ON m.id = substr(ml.msg_key, 4)
           JOIN folders f ON f.id = m.folder_id
           WHERE ml.user_id = ? AND ml.msg_key LIKE 'id:%' AND m.user_id = ml.user_id AND m.message_id_hash IS NULL AND m.seen = 0
             AND (f.special_use IS NULL OR f.special_use NOT IN ('trash', 'junk', 'all', 'flagged'))
         ) GROUP BY label_id`,
      )
      .all(userId, userId)
      .map((r) => [r.label_id, r.n]),
  );
  return rows.map((r) => {
    const data = tryDecryptJson<LabelData>(userId, r.data_enc, { name: '(unreadable label)', color: 'graphite' });
    return { id: r.id, name: data.name, color: data.color, sortOrder: r.sort_order, unreadCount: unread.get(r.id) ?? 0 };
  });
}

export function createLabel(userId: string, input: LabelInput): Label {
  const name = cleanName(input.name);
  const color = cleanColor(input.color);
  const count = (db.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM labels WHERE user_id = ?').get(userId) ?? { n: 0 }).n;
  if (count >= MAX_LABELS) throw new HttpError(400, `You can have at most ${MAX_LABELS} labels`);
  assertNameFree(userId, name);
  const id = newId();
  const now = Date.now();
  const sortOrder = (db.prepare<[string], { n: number | null }>('SELECT MAX(sort_order) AS n FROM labels WHERE user_id = ?').get(userId)?.n ?? -1) + 1;
  db.prepare('INSERT INTO labels (id, user_id, name_hash, data_enc, sort_order, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    id,
    userId,
    nameHash(userId, name),
    encryptJson(userId, { name, color } satisfies LabelData),
    sortOrder,
    now,
    now,
  );
  notify(userId);
  return { id, name, color, sortOrder, unreadCount: 0 };
}

export function updateLabel(userId: string, labelId: string, patch: LabelPatch): Label {
  const row = getLabelRow(userId, labelId);
  const current = tryDecryptJson<LabelData>(userId, row.data_enc, { name: '(unreadable label)', color: 'graphite' });
  const name = patch.name === undefined ? current.name : cleanName(patch.name);
  const color = patch.color === undefined ? current.color : cleanColor(patch.color);
  if (patch.name !== undefined) assertNameFree(userId, name, labelId);
  const sortOrder = patch.sortOrder === undefined ? row.sort_order : Math.max(0, Math.min(100_000, Math.round(Number(patch.sortOrder) || 0)));
  db.prepare('UPDATE labels SET name_hash = ?, data_enc = ?, sort_order = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
    nameHash(userId, name),
    encryptJson(userId, { name, color } satisfies LabelData),
    sortOrder,
    Date.now(),
    labelId,
    userId,
  );
  notify(userId);
  return listLabels(userId).find((l) => l.id === labelId)!;
}

export function deleteLabel(userId: string, labelId: string) {
  getLabelRow(userId, labelId);
  // message_labels rows go with it (ON DELETE CASCADE)
  db.prepare('DELETE FROM labels WHERE id = ? AND user_id = ?').run(labelId, userId);
  notify(userId);
}

/** Add or remove a label on emails. Rows must already be scoped to the user. */
export function setLabelOnMessages(userId: string, labelId: string, rows: { id: string; message_id_hash: string | null }[], add: boolean): number {
  getLabelRow(userId, labelId);
  const keys = [...new Set(rows.map(labelKey))];
  if (keys.length === 0) return 0;
  tx(() => {
    if (add) {
      const now = Date.now();
      const stmt = db.prepare('INSERT OR IGNORE INTO message_labels (user_id, msg_key, label_id, created_at) VALUES (?, ?, ?, ?)');
      for (const key of keys) stmt.run(userId, key, labelId, now);
    } else {
      for (let i = 0; i < keys.length; i += 500) {
        const part = keys.slice(i, i + 500);
        db.prepare(`DELETE FROM message_labels WHERE user_id = ? AND label_id = ? AND msg_key IN (${placeholders(part.length)})`).run(userId, labelId, ...part);
      }
    }
  });
  notify(userId);
  return rows.length;
}
