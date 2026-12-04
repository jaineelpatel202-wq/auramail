/**
 * Shared data-access primitives for folders & messages.
 * Owned by the lead — all modules read/write mail rows through here so encryption & hashing stay consistent.
 */
import type {
  Address,
  AttachmentMeta,
  Folder,
  MailCategory,
  MessageDetail,
  MessageSummary,
  PgpState,
  SpecialUse,
  ThreadDetail,
} from '@shared/types';
import { db, placeholders, tx } from '../db';
import { blindHash, encryptJson, tryDecryptJson } from '../crypto/cipher';
import { newId } from '../lib/ids';

/* ───────────── Folders ───────────── */

export interface FolderRow {
  id: string;
  user_id: string;
  account_id: string;
  path_hash: string;
  data_enc: string;
  parent_id: string | null;
  special_use: SpecialUse | null;
  depth: number;
  sort_order: number;
  selectable: number;
  uid_validity: string | null;
  uid_next: number | null;
  highest_modseq: string | null;
  total_count: number;
  unread_count: number;
  last_synced_at: number | null;
  /** lowest UID the backfill has already considered; everything below it is still to download */
  backfill_uid: number | null;
  /** 1 once the folder's history has been walked back to the start of the sync window */
  backfill_done: number;
}

export interface FolderData {
  path: string;
  name: string;
  delimiter: string;
}

export function decodeFolder(userId: string, row: FolderRow): Folder {
  const data = tryDecryptJson<FolderData>(userId, row.data_enc, { path: '?', name: '?', delimiter: '/' });
  return {
    id: row.id,
    accountId: row.account_id,
    name: data.name,
    path: data.path,
    delimiter: data.delimiter,
    parentId: row.parent_id,
    depth: row.depth,
    specialUse: row.special_use,
    unreadCount: row.unread_count,
    totalCount: row.total_count,
    selectable: !!row.selectable,
  };
}

export function folderPathHash(userId: string, path: string) {
  return blindHash(userId, path, 'folder');
}

export function listFolderRows(userId: string, accountId?: string): FolderRow[] {
  return accountId
    ? db.prepare<[string, string], FolderRow>('SELECT * FROM folders WHERE user_id = ? AND account_id = ? ORDER BY sort_order').all(userId, accountId)
    : db.prepare<[string], FolderRow>('SELECT * FROM folders WHERE user_id = ? ORDER BY account_id, sort_order').all(userId);
}

export function listFolders(userId: string, accountId?: string): Folder[] {
  return listFolderRows(userId, accountId).map((r) => decodeFolder(userId, r));
}

export function getFolderRow(userId: string, folderId: string): FolderRow | undefined {
  return db.prepare<[string, string], FolderRow>('SELECT * FROM folders WHERE id = ? AND user_id = ?').get(folderId, userId);
}

export function getFolder(userId: string, folderId: string): Folder | null {
  const row = getFolderRow(userId, folderId);
  return row ? decodeFolder(userId, row) : null;
}

export function findFolderByPath(userId: string, accountId: string, path: string): FolderRow | undefined {
  return db
    .prepare<[string, string], FolderRow>('SELECT * FROM folders WHERE account_id = ? AND path_hash = ?')
    .get(accountId, folderPathHash(userId, path));
}

export function findSpecialFolder(userId: string, accountId: string, special: SpecialUse): Folder | null {
  const row = db
    .prepare<[string, string, SpecialUse], FolderRow>('SELECT * FROM folders WHERE user_id = ? AND account_id = ? AND special_use = ? LIMIT 1')
    .get(userId, accountId, special);
  return row ? decodeFolder(userId, row) : null;
}

/** Recompute unread/total counters from stored messages (call after bulk flag/move changes). */
/**
 * Ask every folder of an account to walk back through its history again on the next sync — after the sync window
 * changed, or when the user asks for the whole mailbox. The cursor is kept, so the walk resumes where it stopped
 * rather than re-downloading what is already here.
 */
export function resetFolderHistory(userId: string, accountId: string) {
  db.prepare('UPDATE folders SET backfill_done = 0 WHERE user_id = ? AND account_id = ?').run(userId, accountId);
}

/** Folders that have synced at least once and still have history left to walk back through. */
export function foldersNeedingHistory(userId: string, accountId: string): string[] {
  return db
    .prepare<[string, string], { id: string }>(
      `SELECT id FROM folders
       WHERE user_id = ? AND account_id = ? AND selectable = 1 AND (special_use IS NULL OR special_use <> 'all')
         AND last_synced_at IS NOT NULL AND backfill_done = 0
       ORDER BY CASE special_use WHEN 'inbox' THEN 0 WHEN 'sent' THEN 1 WHEN 'archive' THEN 2 ELSE 9 END, sort_order`,
    )
    .all(userId, accountId)
    .map((r) => r.id);
}

export function refreshFolderCounts(folderIds: string[]) {
  const stmt = db.prepare(
    `UPDATE folders SET
       total_count = (SELECT COUNT(*) FROM messages WHERE folder_id = folders.id),
       unread_count = (SELECT COUNT(*) FROM messages WHERE folder_id = folders.id AND seen = 0)
     WHERE id = ?`,
  );
  tx(() => {
    for (const id of new Set(folderIds)) stmt.run(id);
  });
}

/* ───────────── Messages ───────────── */

export interface StoredMeta {
  subject: string;
  from: Address;
  to: Address[];
  cc: Address[];
  bcc: Address[];
  replyTo: Address[];
  snippet: string;
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  attachments: AttachmentMeta[];
  /** Selected headers only (list-unsubscribe, authentication-results, x-mailer, …) lower-cased keys */
  headers: Record<string, string>;
  pgp?: { pgp: PgpState; signatureValid?: boolean; signedBy?: string };
}

export interface StoredBody {
  html: string | null;
  text: string | null;
}

export interface MessageRow {
  id: string;
  user_id: string;
  account_id: string;
  folder_id: string;
  uid: number | null;
  thread_id: string;
  message_id_hash: string | null;
  in_reply_to_hash: string | null;
  subject_hash: string | null;
  from_hash: string | null;
  from_domain_hash: string | null;
  date: number;
  size: number;
  seen: number;
  flagged: number;
  answered: number;
  is_draft: number;
  is_outgoing: number;
  is_followup: number;
  is_spam: number;
  spam_score: number;
  category: MailCategory;
  has_attachments: number;
  is_encrypted: number;
  meta_enc: string;
  body_enc: string | null;
  created_at: number;
}

/** Columns needed for summaries (excludes the heavy body). */
export const SUMMARY_COLUMNS =
  'id, user_id, account_id, folder_id, uid, thread_id, message_id_hash, date, seen, flagged, answered, is_draft, is_outgoing, is_followup, is_spam, spam_score, category, has_attachments, is_encrypted, meta_enc';

const EMPTY_META: StoredMeta = {
  subject: '(unable to decrypt)',
  from: { name: '', address: '' },
  to: [],
  cc: [],
  bcc: [],
  replyTo: [],
  snippet: '',
  messageId: null,
  inReplyTo: null,
  references: [],
  attachments: [],
  headers: {},
};

export function decodeMeta(userId: string, row: Pick<MessageRow, 'meta_enc'>): StoredMeta {
  return tryDecryptJson<StoredMeta>(userId, row.meta_enc, EMPTY_META);
}

export function rowToSummary(
  userId: string,
  row: Omit<MessageRow, 'body_enc'> | MessageRow,
  meta?: StoredMeta,
  /** Labels already read for this row (see `labelIdsFor`); omitted, it queries for them. */
  labelIds?: readonly string[],
): MessageSummary {
  const m = meta ?? decodeMeta(userId, row);
  return {
    id: row.id,
    accountId: row.account_id,
    folderId: row.folder_id,
    threadId: row.thread_id,
    uid: row.uid,
    subject: m.subject,
    from: m.from,
    to: m.to,
    cc: m.cc,
    snippet: m.snippet,
    date: row.date,
    seen: !!row.seen,
    flagged: !!row.flagged,
    answered: !!row.answered,
    isDraft: !!row.is_draft,
    isOutgoing: !!row.is_outgoing,
    isFollowUp: !!row.is_followup,
    isSpam: !!row.is_spam,
    spamScore: row.spam_score,
    category: row.category,
    hasAttachments: !!row.has_attachments,
    attachments: m.attachments.filter((a) => !a.inline),
    isEncrypted: !!row.is_encrypted,
    labelIds: [...(labelIds ?? labelIdsOf(userId, row))],
    ...importanceOf(m.headers),
    ...(m.headers?.['disposition-notification-to'] && !row.is_outgoing ? { wantsReadReceipt: true } : {}),
  };
}

/** High / low importance from Importance, Priority, X-Priority or X-MSMail-Priority. */
function importanceOf(headers: Record<string, string> | undefined): { importance?: 'high' | 'low' } {
  if (!headers) return {};
  const v = (headers['importance'] || headers['priority'] || headers['x-msmail-priority'] || '').toLowerCase();
  const x = (headers['x-priority'] || '').trim();
  if (v.startsWith('high') || v.startsWith('urgent') || /^[12]\b/.test(x)) return { importance: 'high' };
  if (v.startsWith('low') || v.startsWith('non-urgent') || /^[45]\b/.test(x)) return { importance: 'low' };
  return {};
}

/* ───────────── Labels & participants ───────────── */

/** Ties labels to an email across folder copies, moves and mail-cache resyncs (see message_labels). */
export const labelKey = (row: { id: string; message_id_hash: string | null }) => row.message_id_hash ?? `id:${row.id}`;

export function labelIdsOf(userId: string, row: { id: string; message_id_hash: string | null }): string[] {
  return db
    .prepare<[string, string], { label_id: string }>('SELECT label_id FROM message_labels WHERE user_id = ? AND msg_key = ?')
    .all(userId, labelKey(row))
    .map((r) => r.label_id);
}

export const NO_LABELS: readonly string[] = [];

/** Keys per query — SQLite caps bound parameters, and a page of long conversations can run to hundreds of rows. */
const LABEL_KEY_CHUNK = 500;

/**
 * Labels for a set of messages, keyed by `labelKey`, in one query.
 *
 * `labelIdsOf` is a query per message, and drawing a page of conversations reads labels for every message in
 * every thread on it — once for the row, once for the reading-pane outline. A list that asked SQLite several
 * hundred times for a few hundred bytes now asks once. Messages with no labels are absent from the map, so
 * callers read it through `?? NO_LABELS`.
 */
export function labelIdsFor(userId: string, rows: { id: string; message_id_hash: string | null }[]): Map<string, string[]> {
  const index = new Map<string, string[]>();
  const keys = [...new Set(rows.map(labelKey))];
  for (let i = 0; i < keys.length; i += LABEL_KEY_CHUNK) {
    const chunk = keys.slice(i, i + LABEL_KEY_CHUNK);
    const found = db
      .prepare<string[], { msg_key: string; label_id: string }>(
        `SELECT msg_key, label_id FROM message_labels WHERE user_id = ? AND msg_key IN (${placeholders(chunk.length)})`,
      )
      .all(userId, ...chunk);
    for (const r of found) {
      const list = index.get(r.msg_key);
      if (list) list.push(r.label_id);
      else index.set(r.msg_key, [r.label_id]);
    }
  }
  return index;
}

/** Conversations group by subject + a shared participant only within this window. */
export const GROUPING_WINDOW_MS = 60 * 86_400_000;
/** Normalized subjects shorter than this never group conversations. */
export const MIN_GROUP_SUBJECT = 3;

/** Bounces and auto-replies share generic subjects across unrelated conversations — never group on them. */
const AUTOMATED_SUBJECT =
  /^(undeliverable|undelivered mail|delivery status notification|delivery (has )?failed|mail delivery (failed|failure|subsystem|system)|returned mail|failure notice|message not delivered|non[- ]?delivery|automatic reply|auto[- ]?reply|autoreply|out of (the )?office)\b/i;
const AUTOMATED_SENDER = /^(mailer-daemon|postmaster)@/i;

/** Whether an email may join or seed a conversation by subject + participant. */
export function groupsBySubject(meta: Pick<StoredMeta, 'subject' | 'from'>): boolean {
  const normalized = normalizeSubject(meta.subject);
  return normalized.length >= MIN_GROUP_SUBJECT && !AUTOMATED_SUBJECT.test(normalized) && !AUTOMATED_SENDER.test(meta.from?.address?.trim() ?? '');
}

export function participantHashes(userId: string, meta: Pick<StoredMeta, 'from' | 'to' | 'cc' | 'bcc'>): string[] {
  const out = new Set<string>();
  for (const a of [meta.from, ...(meta.to ?? []), ...(meta.cc ?? []), ...(meta.bcc ?? [])]) {
    const address = a?.address?.trim().toLowerCase();
    if (address) out.add(hashAddress(userId, address));
  }
  return [...out];
}

const ownAddressCache = new Map<string, { at: number; hashes: Set<string> }>();

/**
 * Hashes of the user's own addresses — linked mailboxes plus every address they have sent from (aliases) —
 * never counted as a shared participant.
 */
export function ownAddressHashes(userId: string): Set<string> {
  const hit = ownAddressCache.get(userId);
  if (hit && Date.now() - hit.at < 60_000) return hit.hashes;
  const hashes = new Set<string>();
  for (const r of db.prepare<[string], { data_enc: string }>('SELECT data_enc FROM accounts WHERE user_id = ?').all(userId)) {
    const email = tryDecryptJson<{ email?: string }>(userId, r.data_enc, {}).email;
    if (email) hashes.add(hashAddress(userId, email));
  }
  for (const r of db
    .prepare<[string], { from_hash: string }>('SELECT DISTINCT from_hash FROM messages WHERE user_id = ? AND is_outgoing = 1 AND from_hash IS NOT NULL')
    .all(userId)) {
    hashes.add(r.from_hash);
  }
  ownAddressCache.set(userId, { at: Date.now(), hashes });
  return hashes;
}

export function rowToDetail(userId: string, row: MessageRow): MessageDetail {
  const meta = decodeMeta(userId, row);
  const body = tryDecryptJson<StoredBody>(userId, row.body_enc, { html: null, text: null });
  return {
    ...rowToSummary(userId, row, meta),
    attachments: meta.attachments,
    bcc: meta.bcc,
    replyTo: meta.replyTo,
    messageId: meta.messageId,
    inReplyTo: meta.inReplyTo,
    references: meta.references,
    html: body.html,
    text: body.text,
    // The body hasn't been downloaded yet (oversized message, or history still arriving): the client asks for it
    // with GET /messages/:id when it needs to show it.
    ...(row.body_enc == null ? { bodyPending: true } : {}),
    headers: meta.headers,
    security: meta.pgp ?? { pgp: row.is_encrypted ? 'encrypted' : 'none' },
  };
}

export function getMessageRow(userId: string, messageId: string): MessageRow | undefined {
  return db.prepare<[string, string], MessageRow>('SELECT * FROM messages WHERE id = ? AND user_id = ?').get(messageId, userId);
}

export function getMessageDetail(userId: string, messageId: string): MessageDetail | null {
  const row = getMessageRow(userId, messageId);
  return row ? rowToDetail(userId, row) : null;
}

/** Summaries for ids, preserving the order of `ids`. Unknown ids are skipped. */
export function getMessageSummaries(userId: string, ids: string[]): MessageSummary[] {
  if (ids.length === 0) return [];
  const out = new Map<string, MessageSummary>();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = db
      .prepare<string[], MessageRow>(`SELECT ${SUMMARY_COLUMNS} FROM messages WHERE user_id = ? AND id IN (${placeholders(chunk.length)})`)
      .all(userId, ...chunk);
    for (const r of rows) out.set(r.id, rowToSummary(userId, r));
  }
  return ids.map((id) => out.get(id)).filter((m): m is MessageSummary => !!m);
}

/**
 * Whole conversation across every folder (Inbox, Sent, Archive…), oldest first.
 * Duplicates of the same Message-ID (e.g. Gmail "All Mail" copies) are collapsed, preferring non-"all" folders.
 */
/**
 * One copy of each message in a conversation, preferring the real mailbox over an archive copy.
 *
 * The same email is often filed more than once — Gmail keeps a copy in All Mail beside the one in the Inbox,
 * a starred message appears twice — and a conversation that listed them all would show you the same email
 * three times. Identity is the hashed Message-ID; a message that carries no Message-ID header cannot be
 * matched to anything and is kept as it is.
 *
 * Exported because the message list builds each row's outline from the same rule. The reading pane and the
 * list must agree on what a conversation contains, or the pane would be drawn with one set of messages and
 * then redrawn with another.
 */
export function dedupeThreadRows<T extends { id: string; message_id_hash: string | null; special_use: SpecialUse | null }>(rows: T[]): T[] {
  const byMsgId = new Map<string, T>();
  const unique: T[] = [];
  for (const r of rows) {
    if (!r.message_id_hash) {
      unique.push(r);
      continue;
    }
    const existing = byMsgId.get(r.message_id_hash);
    if (!existing) {
      byMsgId.set(r.message_id_hash, r);
      unique.push(r);
    } else if ((existing.special_use === 'all' || existing.special_use === 'trash') && r.special_use !== 'all') {
      unique[unique.indexOf(existing)] = r;
      byMsgId.set(r.message_id_hash, r);
    }
  }
  return unique;
}

export function getThreadDetail(userId: string, threadId: string): ThreadDetail | null {
  const rows = db
    .prepare<[string, string], MessageRow & { special_use: SpecialUse | null }>(
      `SELECT m.*, f.special_use FROM messages m JOIN folders f ON f.id = m.folder_id
       WHERE m.user_id = ? AND m.thread_id = ? ORDER BY m.date ASC`,
    )
    .all(userId, threadId);
  if (rows.length === 0) return null;
  const messages = dedupeThreadRows(rows).map((r) => rowToDetail(userId, r));
  const subject = messages.find((m) => !m.isOutgoing)?.subject ?? messages[0].subject;
  return { threadId, subject: normalizeSubject(subject) || subject, messages };
}

const REPLY_PREFIX = /^\s*((re|fw|fwd|aw|wg|sv|vs|antw|rif|r|tr|odp|ynt)\s*(\[\d+\])?\s*:\s*)+/i;

export function hasReplyPrefix(subject: string): boolean {
  return REPLY_PREFIX.test(subject);
}

export function normalizeSubject(subject: string): string {
  return subject.replace(REPLY_PREFIX, '').replace(/\s+/g, ' ').trim();
}

export const normalizeMessageId = (id: string) => id.trim().replace(/^<|>$/g, '').toLowerCase();

export const hashMessageId = (userId: string, messageId: string) => blindHash(userId, normalizeMessageId(messageId), 'msgid');

/**
 * The stored hash of a message's RFC822 Message-ID, looked up by row id.
 *
 * Not the same as `hashMessageId(userId, row.id)`: that hashes the internal row id, which is not a Message-ID and
 * so can never match another message's `in_reply_to_hash`.
 */
export const storedMessageIdHash = (userId: string, rowId: string): string | undefined =>
  db.prepare<[string, string], { h: string | null }>('SELECT message_id_hash AS h FROM messages WHERE id = ? AND user_id = ?').get(rowId, userId)?.h ?? undefined;
export const hashAddress = (userId: string, address: string) => blindHash(userId, address.trim().toLowerCase(), 'addr');
export const hashDomain = (userId: string, domain: string) => blindHash(userId, domain.trim().toLowerCase(), 'domain');
export const domainOf = (address: string) => (address.split('@')[1] ?? '').trim().toLowerCase();

/**
 * Decide which conversation a message belongs to. Conversations never span linked accounts: every lookup is limited to
 * the account the message was delivered to (an email sent to two of the user's addresses gives two conversations).
 * `+account_id` filters without letting SQLite pick the account index, which would scan the whole mailbox per lookup.
 *  1. In-Reply-To / References match a stored Message-ID (or a stored message references this one)
 *  2. Reply/forward-prefixed subject matching a message from the last 60 days
 *  3. Same subject and at least one shared participant (not the user's own addresses) within 60 days
 *  4. Otherwise a new thread
 */
export function resolveThread(
  userId: string,
  accountId: string,
  meta: Pick<StoredMeta, 'messageId' | 'inReplyTo' | 'references' | 'subject' | 'from' | 'to' | 'cc' | 'bcc'>,
  date: number,
): { threadId: string; isFollowUp: boolean } {
  const refs = [meta.inReplyTo, ...meta.references].filter((r): r is string => !!r).map((r) => hashMessageId(userId, r));
  for (const h of refs.reverse()) {
    const hit =
      db
        .prepare<[string, string, string], { thread_id: string }>('SELECT thread_id FROM messages WHERE user_id = ? AND message_id_hash = ? AND +account_id = ? LIMIT 1')
        .get(userId, h, accountId) ??
      db
        .prepare<[string, string, string], { thread_id: string }>(
          'SELECT m.thread_id FROM message_refs r JOIN messages m ON m.id = r.message_id WHERE r.user_id = ? AND r.ref_hash = ? AND +m.account_id = ? LIMIT 1',
        )
        .get(userId, h, accountId);
    if (hit) return { threadId: hit.thread_id, isFollowUp: true };
  }
  if (meta.messageId) {
    const child = db
      .prepare<[string, string, string], { thread_id: string }>(
        'SELECT m.thread_id FROM message_refs r JOIN messages m ON m.id = r.message_id WHERE r.user_id = ? AND r.ref_hash = ? AND +m.account_id = ? LIMIT 1',
      )
      .get(userId, hashMessageId(userId, meta.messageId), accountId);
    if (child) return { threadId: child.thread_id, isFollowUp: false };
  }
  const normalized = normalizeSubject(meta.subject);
  if (normalized.length >= 3 && (hasReplyPrefix(meta.subject) || refs.length > 0)) {
    const hit = db
      .prepare<[string, string, string, number, number], { thread_id: string }>(
        'SELECT thread_id FROM messages WHERE user_id = ? AND subject_hash = ? AND +account_id = ? AND date BETWEEN ? AND ? ORDER BY date DESC LIMIT 1',
      )
      .get(userId, blindHash(userId, normalized.toLowerCase(), 'subject'), accountId, date - 60 * 86_400_000, date + 86_400_000);
    if (hit) return { threadId: hit.thread_id, isFollowUp: true };
  }
  if (groupsBySubject(meta)) {
    const own = ownAddressHashes(userId);
    const people = participantHashes(userId, meta)
      .filter((h) => !own.has(h))
      .slice(0, 200);
    if (people.length) {
      const hit = db
        .prepare<(string | number)[], { thread_id: string }>(
          `SELECT m.thread_id FROM messages m JOIN message_addresses a ON a.message_id = m.id
           WHERE m.user_id = ? AND m.subject_hash = ? AND +m.account_id = ? AND m.date BETWEEN ? AND ? AND a.addr_hash IN (${placeholders(people.length)})
           ORDER BY m.date DESC LIMIT 1`,
        )
        .get(userId, blindHash(userId, normalized.toLowerCase(), 'subject'), accountId, date - GROUPING_WINDOW_MS, date + GROUPING_WINDOW_MS, ...people);
      if (hit) return { threadId: hit.thread_id, isFollowUp: refs.length > 0 || hasReplyPrefix(meta.subject) };
    }
  }
  return { threadId: newId(), isFollowUp: refs.length > 0 || hasReplyPrefix(meta.subject) };
}

export interface NewMessageInput {
  accountId: string;
  folderId: string;
  uid: number | null;
  date: number;
  size: number;
  seen: boolean;
  flagged: boolean;
  answered: boolean;
  isDraft: boolean;
  isOutgoing: boolean;
  isSpam: boolean;
  spamScore: number;
  category: MailCategory;
  isEncrypted: boolean;
  meta: StoredMeta;
  body: StoredBody | null;
  /** Provide to skip automatic thread resolution */
  thread?: { threadId: string; isFollowUp: boolean };
}

/**
 * Insert a message (encrypting meta/body, computing blind hashes, threading, reference rows).
 * Returns the new id, or the existing id when (folderId, uid) already exists.
 */
export function insertMessage(userId: string, input: NewMessageInput): { id: string; threadId: string; isFollowUp: boolean; inserted: boolean } {
  if (input.uid != null) {
    const existing = db
      .prepare<[string, number], { id: string; thread_id: string; is_followup: number }>('SELECT id, thread_id, is_followup FROM messages WHERE folder_id = ? AND uid = ?')
      .get(input.folderId, input.uid);
    if (existing) return { id: existing.id, threadId: existing.thread_id, isFollowUp: !!existing.is_followup, inserted: false };
  }
  const m = input.meta;
  const thread = input.thread ?? resolveThread(userId, input.accountId, m, input.date);
  const id = newId();
  const normalized = normalizeSubject(m.subject).toLowerCase();
  const fromAddr = m.from.address.toLowerCase();
  // Addresses the user sends from stop counting as shared participants right away.
  if (input.isOutgoing && fromAddr) ownAddressCache.get(userId)?.hashes.add(hashAddress(userId, fromAddr));
  tx(() => {
    db.prepare(
      `INSERT INTO messages (id, user_id, account_id, folder_id, uid, thread_id, message_id_hash, in_reply_to_hash, subject_hash,
         from_hash, from_domain_hash, date, size, seen, flagged, answered, is_draft, is_outgoing, is_followup, is_spam, spam_score,
         category, has_attachments, is_encrypted, meta_enc, body_enc, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      userId,
      input.accountId,
      input.folderId,
      input.uid,
      thread.threadId,
      m.messageId ? hashMessageId(userId, m.messageId) : null,
      m.inReplyTo ? hashMessageId(userId, m.inReplyTo) : null,
      normalized ? blindHash(userId, normalized, 'subject') : null,
      fromAddr ? hashAddress(userId, fromAddr) : null,
      fromAddr ? hashDomain(userId, domainOf(fromAddr)) : null,
      input.date,
      input.size,
      input.seen ? 1 : 0,
      input.flagged ? 1 : 0,
      input.answered ? 1 : 0,
      input.isDraft ? 1 : 0,
      input.isOutgoing ? 1 : 0,
      thread.isFollowUp ? 1 : 0,
      input.isSpam ? 1 : 0,
      input.spamScore,
      input.category,
      m.attachments.some((a) => !a.inline) ? 1 : 0,
      input.isEncrypted ? 1 : 0,
      encryptJson(userId, m),
      input.body ? encryptJson(userId, input.body) : null,
      Date.now(),
    );
    const refStmt = db.prepare('INSERT OR IGNORE INTO message_refs (message_id, user_id, ref_hash) VALUES (?, ?, ?)');
    for (const ref of new Set([m.inReplyTo, ...m.references].filter((r): r is string => !!r))) {
      refStmt.run(id, userId, hashMessageId(userId, ref));
    }
    if (groupsBySubject(m)) {
      const addrStmt = db.prepare('INSERT OR IGNORE INTO message_addresses (message_id, user_id, addr_hash) VALUES (?, ?, ?)');
      for (const h of participantHashes(userId, m)) addrStmt.run(id, userId, h);
    }
    // Emails that join a labelled conversation inherit its labels.
    db.prepare(
      `INSERT OR IGNORE INTO message_labels (user_id, msg_key, label_id, created_at)
       SELECT DISTINCT ?, ?, ml.label_id, ? FROM messages t
       JOIN message_labels ml ON ml.user_id = t.user_id AND ml.msg_key = COALESCE(t.message_id_hash, 'id:' || t.id)
       WHERE t.user_id = ? AND t.thread_id = ? AND t.id != ?`,
    ).run(userId, labelKey({ id, message_id_hash: m.messageId ? hashMessageId(userId, m.messageId) : null }), Date.now(), userId, thread.threadId, id);
  });
  return { id, threadId: thread.threadId, isFollowUp: thread.isFollowUp, inserted: true };
}

export function updateMessageBody(userId: string, messageId: string, body: StoredBody, meta?: StoredMeta) {
  if (meta) {
    db.prepare('UPDATE messages SET body_enc = ?, meta_enc = ? WHERE id = ? AND user_id = ?').run(
      encryptJson(userId, body),
      encryptJson(userId, meta),
      messageId,
      userId,
    );
  } else {
    db.prepare('UPDATE messages SET body_enc = ? WHERE id = ? AND user_id = ?').run(encryptJson(userId, body), messageId, userId);
  }
}

export function updateMessageMeta(userId: string, messageId: string, meta: StoredMeta) {
  db.prepare('UPDATE messages SET meta_enc = ? WHERE id = ? AND user_id = ?').run(encryptJson(userId, meta), messageId, userId);
}
