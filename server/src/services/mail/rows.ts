/**
 * OWNER: Agent A — row-level helpers shared by sync & operations.
 */
import type { MailCategory } from '@shared/types';
import { db, placeholders, tx } from '../../db';
import { deleteBlob, writeBlob } from '../../crypto/blobs';
import { listAccounts } from '../accounts';
import { hashMessageId } from '../store';
import type { ParsedMessage } from './parse';

export const blobIdFor = (messageId: string, attachmentId: string) => `${messageId}_${attachmentId}`;

/** Above this, a message opened for one attachment caches only that one rather than every file it carries. */
export const MAX_CACHE_ALL_BYTES = 50 * 1024 * 1024;

/**
 * Keep the attachment bytes of a parsed message on disk (encrypted), so that serving one never means downloading
 * the whole message again. `onlyId` is the attachment that was actually asked for: when the message carries more
 * than MAX_CACHE_ALL_BYTES, only that one is kept.
 */
export function cacheParsedAttachments(userId: string, messageId: string, parsed: ParsedMessage, onlyId?: string) {
  const total = parsed.attachments.reduce((n, a) => n + (a.content?.length ?? 0), 0);
  const stmt = db.prepare(
    `INSERT INTO attachment_cache (id, user_id, message_id, attachment_id, size, has_blob, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)
     ON CONFLICT(message_id, attachment_id) DO UPDATE SET has_blob = 1, size = excluded.size`,
  );
  parsed.meta.attachments.forEach((meta, i) => {
    const att = parsed.attachments[i];
    if (!att?.content) return;
    if (onlyId && total > MAX_CACHE_ALL_BYTES && meta.id !== onlyId) return;
    try {
      writeBlob(userId, 'att', blobIdFor(messageId, meta.id), att.content);
      stmt.run(blobIdFor(messageId, meta.id), userId, messageId, meta.id, att.content.length, Date.now());
    } catch (err) {
      console.warn('[mail] attachment cache write failed', (err as Error).message);
    }
  });
}

/** Delete message rows (and their cached attachment blobs). */
export function deleteMessageRows(userId: string, ids: string[]) {
  if (ids.length === 0) return;
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    const cached = db
      .prepare<string[], { message_id: string; attachment_id: string }>(
        `SELECT message_id, attachment_id FROM attachment_cache WHERE user_id = ? AND has_blob = 1 AND message_id IN (${placeholders(part.length)})`,
      )
      .all(userId, ...part);
    for (const c of cached) deleteBlob(userId, 'att', blobIdFor(c.message_id, c.attachment_id));
    for (const id of part) deleteBlob(userId, 'src', id);
    tx(() => {
      db.prepare(`DELETE FROM messages WHERE user_id = ? AND id IN (${placeholders(part.length)})`).run(userId, ...part);
    });
  }
}

/** Lower-cased email addresses of every linked account of the user. */
export function ownAddresses(userId: string): Set<string> {
  const set = new Set<string>();
  for (const a of listAccounts(userId)) {
    set.add(a.email.toLowerCase());
    if (a.imap.user.includes('@')) set.add(a.imap.user.toLowerCase());
    if (a.smtp.user.includes('@')) set.add(a.smtp.user.toLowerCase());
  }
  return set;
}

export interface PriorInfo {
  category: MailCategory;
  isSpam: boolean;
  spamScore: number;
}

/**
 * Remember classification of rows that vanished from a folder for a while, so the same message
 * reappearing in another folder (moved by another client) isn't treated as a new arrival.
 */
const vanished = new Map<string, Map<string, PriorInfo & { at: number }>>();
const VANISHED_TTL = 30 * 60_000;

export function rememberVanished(accountId: string, rows: { message_id_hash: string | null; category: MailCategory; is_spam: number; spam_score: number }[]) {
  let m = vanished.get(accountId);
  if (!m) vanished.set(accountId, (m = new Map()));
  const now = Date.now();
  for (const r of rows) {
    if (r.message_id_hash) m.set(r.message_id_hash, { category: r.category, isSpam: !!r.is_spam, spamScore: r.spam_score, at: now });
  }
  if (m.size > 5000) {
    for (const [k, v] of m) if (now - v.at > VANISHED_TTL || m.size > 5000) m.delete(k);
  }
}

/** Existing knowledge about a Message-ID in this account (stored row elsewhere, or recently vanished). */
export function priorInfo(userId: string, accountId: string, messageId: string | null): PriorInfo | null {
  if (!messageId) return null;
  const hash = hashMessageId(userId, messageId);
  const row = db
    .prepare<[string, string, string], { category: MailCategory; is_spam: number; spam_score: number }>(
      'SELECT category, is_spam, spam_score FROM messages WHERE user_id = ? AND account_id = ? AND message_id_hash = ? LIMIT 1',
    )
    .get(userId, accountId, hash);
  if (row) return { category: row.category, isSpam: !!row.is_spam, spamScore: row.spam_score };
  const v = vanished.get(accountId)?.get(hash);
  if (v && Date.now() - v.at < VANISHED_TTL) return v;
  return null;
}

export function forgetVanished(accountId: string) {
  vanished.delete(accountId);
}

/* Flush epochs: bumped on `data:flushed` so in-flight syncs abort instead of writing stale folder state. */
const epochs = new Map<string, number>();

export function flushEpoch(userId: string): number {
  return epochs.get(userId) ?? 0;
}

export function bumpFlushEpoch(userId: string) {
  epochs.set(userId, flushEpoch(userId) + 1);
}

export class SyncAbortedError extends Error {
  constructor() {
    super('Sync aborted because local mail data was flushed');
  }
}
