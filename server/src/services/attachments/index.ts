/**
 * OWNER: Agent C. Attachment previews + extracted-text cache (encrypted in attachment_cache.text_enc).
 * Bytes come from the mail engine (`getAttachmentContent`, Agent A) or from composer uploads (blobs).
 */
import type { AttachmentMeta, AttachmentPreview } from '@shared/types';
import { db } from '../../db';
import { encryptJson, tryDecryptJson } from '../../crypto/cipher';
import { readBlob } from '../../crypto/blobs';
import { newId } from '../../lib/ids';
import { HttpError } from '../../lib/http';
import { decodeMeta, getMessageRow } from '../store';
import { getAttachmentContent } from '../mail/operations';
import { detectKind, extractAttachment, extractText, MAX_EXTRACTED_TEXT } from './extract';

export { detectKind, inlineSafe, extensionOf } from './extract';

/** Don't try to parse huge files for previews/AI (bytes can still be downloaded). */
const MAX_PARSE_BYTES = 40 * 1024 * 1024;

export function findAttachmentMeta(userId: string, messageId: string, attachmentId: string): AttachmentMeta | null {
  const row = getMessageRow(userId, messageId);
  if (!row) return null;
  return decodeMeta(userId, row).attachments.find((a) => a.id === attachmentId) ?? null;
}

export function requireAttachmentMeta(userId: string, messageId: string, attachmentId: string): AttachmentMeta {
  const row = getMessageRow(userId, messageId);
  if (!row) throw new HttpError(404, 'Message not found');
  const meta = decodeMeta(userId, row).attachments.find((a) => a.id === attachmentId);
  if (!meta) throw new HttpError(404, 'Attachment not found');
  return meta;
}

/* ───────────── Text cache ───────────── */

function readCachedText(userId: string, messageId: string, attachmentId: string): string | null {
  const row = db
    .prepare<[string, string, string], { text_enc: string | null }>('SELECT text_enc FROM attachment_cache WHERE user_id = ? AND message_id = ? AND attachment_id = ?')
    .get(userId, messageId, attachmentId);
  if (!row?.text_enc) return null;
  return tryDecryptJson<string | null>(userId, row.text_enc, null);
}

/** Store extracted text (keeps any blob-cache columns the mail engine maintains on the same row). */
export function cacheAttachmentText(userId: string, messageId: string, attachmentId: string, text: string, size = 0) {
  db.prepare(
    `INSERT INTO attachment_cache (id, user_id, message_id, attachment_id, size, has_blob, text_enc, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?)
     ON CONFLICT(message_id, attachment_id) DO UPDATE SET text_enc = excluded.text_enc`,
  ).run(newId(), userId, messageId, attachmentId, size, encryptJson(userId, text.slice(0, MAX_EXTRACTED_TEXT)), Date.now());
}

const inflight = new Map<string, Promise<string>>();

/** Text cached before RTF support was raw RTF markup — re-extract it. */
function isStaleText(text: string): boolean {
  return text.trimStart().startsWith('{\\rtf');
}

/** Extracted plain text of a message attachment ('' for images/unsupported). Cached encrypted. */
export async function getAttachmentText(userId: string, messageId: string, attachmentId: string): Promise<string> {
  const cached = readCachedText(userId, messageId, attachmentId);
  if (cached !== null && !isStaleText(cached)) return cached;
  const key = `${userId}:${messageId}:${attachmentId}`;
  const existing = inflight.get(key);
  if (existing) return existing;
  const job = (async () => {
    const meta = requireAttachmentMeta(userId, messageId, attachmentId);
    const kind = detectKind(meta.filename, meta.contentType);
    if (kind === 'image' || kind === 'audio' || kind === 'video' || kind === 'unsupported') {
      cacheAttachmentText(userId, messageId, attachmentId, '', meta.size);
      return '';
    }
    if (meta.size > MAX_PARSE_BYTES) return '';
    const file = await getAttachmentContent(userId, messageId, attachmentId);
    const text = await extractText(file.content, file.filename || meta.filename, file.contentType || meta.contentType);
    cacheAttachmentText(userId, messageId, attachmentId, text, file.size);
    return text;
  })().finally(() => inflight.delete(key));
  inflight.set(key, job);
  return job;
}

/** Attachment text plus its display metadata, or null when the attachment doesn't exist / fails. */
export async function getAttachmentTextSafe(
  userId: string,
  messageId: string,
  attachmentId: string,
): Promise<{ filename: string; contentType: string; text: string } | null> {
  const meta = findAttachmentMeta(userId, messageId, attachmentId);
  if (!meta) return null;
  try {
    const text = await getAttachmentText(userId, messageId, attachmentId);
    return { filename: meta.filename, contentType: meta.contentType, text };
  } catch (err) {
    console.warn('[attachments] text unavailable', meta.filename, (err as Error).message);
    return { filename: meta.filename, contentType: meta.contentType, text: '' };
  }
}

/* ───────────── Previews ───────────── */

export async function getAttachmentPreview(userId: string, messageId: string, attachmentId: string): Promise<AttachmentPreview> {
  const meta = requireAttachmentMeta(userId, messageId, attachmentId);
  const kind = detectKind(meta.filename, meta.contentType);
  const base = { filename: meta.filename, contentType: meta.contentType, size: meta.size };
  if (kind === 'image') return { ...base, kind: 'image' };
  if (kind === 'pdf') {
    // client embeds the PDF; warm the AI text cache in the background
    if (readCachedText(userId, messageId, attachmentId) === null) {
      getAttachmentText(userId, messageId, attachmentId).catch(() => {});
    }
    return { ...base, kind: 'pdf' };
  }
  if (kind === 'unsupported' || kind === 'audio' || kind === 'video' || meta.size > MAX_PARSE_BYTES) return { ...base, kind: 'unsupported' };
  const file = await getAttachmentContent(userId, messageId, attachmentId);
  const result = await extractAttachment(file.content, file.filename || meta.filename, file.contentType || meta.contentType);
  const cachedText = readCachedText(userId, messageId, attachmentId);
  if (cachedText === null || isStaleText(cachedText)) cacheAttachmentText(userId, messageId, attachmentId, result.text, file.size);
  return { ...result.preview, filename: meta.filename, contentType: file.contentType || meta.contentType };
}

/* ───────────── Composer uploads ───────────── */

interface UploadMeta {
  filename: string;
  contentType: string;
  size: number;
}

const uploadTextCache = new Map<string, string>();

export async function getUploadText(userId: string, uploadId: string): Promise<{ filename: string; contentType: string; text: string } | null> {
  const row = db.prepare<[string, string], { data_enc: string }>('SELECT data_enc FROM uploads WHERE id = ? AND user_id = ?').get(uploadId, userId);
  if (!row) return null;
  const meta = tryDecryptJson<UploadMeta | null>(userId, row.data_enc, null);
  if (!meta) return null;
  const key = `${userId}:${uploadId}`;
  const cached = uploadTextCache.get(key);
  if (cached !== undefined) return { filename: meta.filename, contentType: meta.contentType, text: cached };
  let text = '';
  try {
    const kind = detectKind(meta.filename, meta.contentType);
    if (kind !== 'image' && kind !== 'unsupported' && meta.size <= MAX_PARSE_BYTES) {
      const buf = readBlob(userId, 'upload', uploadId);
      if (buf) text = await extractText(buf, meta.filename, meta.contentType);
    }
  } catch (err) {
    console.warn('[attachments] upload text failed', meta.filename, (err as Error).message);
  }
  if (uploadTextCache.size > 200) uploadTextCache.delete(uploadTextCache.keys().next().value as string);
  uploadTextCache.set(key, text);
  return { filename: meta.filename, contentType: meta.contentType, text };
}

export function forgetUserAttachmentCaches(userId: string) {
  for (const k of uploadTextCache.keys()) if (k.startsWith(userId + ':')) uploadTextCache.delete(k);
}
