/**
 * OWNER: Agent B. Composer uploads — encrypted blobs (crypto/blobs) + `uploads` rows with encrypted metadata.
 */
import type { UploadedFile } from '@shared/types';
import { db } from '../../db';
import { encryptJson, tryDecryptJson } from '../../crypto/cipher';
import { deleteBlob, readBlob, writeBlob } from '../../crypto/blobs';
import { newId } from '../../lib/ids';
import { HttpError } from '../../lib/http';

interface UploadRow {
  id: string;
  user_id: string;
  data_enc: string;
  created_at: number;
}

interface UploadMeta {
  filename: string;
  contentType: string;
  size: number;
}

const RETENTION_MS = 7 * 86_400_000;

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[\\/]/g, '_')
    .trim()
    .slice(0, 200);
  return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : 'attachment';
}

export function sanitizeContentType(ct: string | undefined): string {
  const v = (ct ?? '').trim().toLowerCase();
  return /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(v) ? v : 'application/octet-stream';
}

export function saveUpload(userId: string, file: { buffer: Buffer; originalname: string; mimetype?: string }): UploadedFile {
  const id = newId();
  const meta: UploadMeta = {
    filename: sanitizeFilename(file.originalname),
    contentType: sanitizeContentType(file.mimetype),
    size: file.buffer.length,
  };
  writeBlob(userId, 'upload', id, file.buffer);
  db.prepare('INSERT INTO uploads (id, user_id, data_enc, created_at) VALUES (?, ?, ?, ?)').run(id, userId, encryptJson(userId, meta), Date.now());
  return { id, ...meta };
}

export function getUploadMeta(userId: string, id: string): UploadedFile | null {
  const row = db.prepare<[string, string], UploadRow>('SELECT * FROM uploads WHERE id = ? AND user_id = ?').get(id, userId);
  if (!row) return null;
  const meta = tryDecryptJson<UploadMeta | null>(userId, row.data_enc, null);
  return meta ? { id: row.id, ...meta } : null;
}

export function readUpload(userId: string, id: string): (UploadedFile & { content: Buffer }) | null {
  const meta = getUploadMeta(userId, id);
  if (!meta) return null;
  const content = readBlob(userId, 'upload', id);
  return content ? { ...meta, content } : null;
}

export function deleteUpload(userId: string, id: string) {
  const r = db.prepare('DELETE FROM uploads WHERE id = ? AND user_id = ?').run(id, userId);
  if (r.changes === 0) throw new HttpError(404, 'Upload not found');
  deleteBlob(userId, 'upload', id);
}

/**
 * Every upload id a user's drafts and unsent outbox items still point at.
 *
 * Both keep their attachment references inside an encrypted payload, so there is no join to do this in SQL —
 * the rows have to be opened. That is only worth doing for someone who actually has an expired upload, which is
 * why the caller passes the user ids rather than this walking the whole table.
 */
function stillReferenced(userId: string): Set<string> {
  const out = new Set<string>();
  const collect = (value: { attachments?: { kind?: string; uploadId?: string }[]; uploadIds?: string[] } | null) => {
    if (!value) return;
    for (const id of value.uploadIds ?? []) out.add(id);
    for (const a of value.attachments ?? []) if (a?.kind === 'upload' && a.uploadId) out.add(a.uploadId);
  };
  for (const r of db.prepare<[string], { data_enc: string }>('SELECT data_enc FROM drafts WHERE user_id = ?').all(userId)) {
    collect(tryDecryptJson(userId, r.data_enc, null));
  }
  // 'sent' rows no longer need their upload; anything still queued or failed may yet be sent.
  for (const r of db
    .prepare<[string], { payload_enc: string }>("SELECT payload_enc FROM outbox WHERE user_id = ? AND status != 'sent'")
    .all(userId)) {
    collect(tryDecryptJson(userId, r.payload_enc, null));
  }
  return out;
}

/**
 * Remove uploads older than 7 days (blob + row), EXCEPT any a draft or an unsent message still points at.
 *
 * Age alone was the wrong test. A draft you had been picking at for over a week lost its attachments without a
 * word, and the only sign was the send failing afterwards with "an attachment upload was not found". A file
 * belongs to the draft that holds it for as long as that draft exists; seven days is for the ones nothing kept.
 */
export function purgeOldUploads(now = Date.now()): number {
  const rows = db
    .prepare<[number], { id: string; user_id: string }>('SELECT id, user_id FROM uploads WHERE created_at < ?')
    .all(now - RETENTION_MS);
  if (rows.length === 0) return 0;

  const keep = new Map<string, Set<string>>();
  const del = db.prepare('DELETE FROM uploads WHERE id = ?');
  let removed = 0;
  for (const r of rows) {
    let referenced = keep.get(r.user_id);
    if (!referenced) keep.set(r.user_id, (referenced = stillReferenced(r.user_id)));
    if (referenced.has(r.id)) continue;
    try {
      deleteBlob(r.user_id, 'upload', r.id);
    } catch (err) {
      console.error('[uploads] blob cleanup failed', (err as Error).message);
    }
    del.run(r.id);
    removed++;
  }
  return removed;
}
