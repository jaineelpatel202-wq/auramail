/**
 * OWNER: Agent A (mail engine). Keep these exports & signatures — other modules import them.
 */
import type { ImapFlow } from 'imapflow';
import type { MailCategory, MessageActionRequest, MessageActionResult, SpecialUse } from '@shared/types';
import { db, placeholders, tx } from '../../db';
import { actingSession } from '../../lib/actingSession';
import { readBlob, writeBlob } from '../../crypto/blobs';
import { bus } from '../../lib/bus';
import { HttpError } from '../../lib/http';
import { publish } from '../../realtime/hub';
import { getAccountWithSecret } from '../accounts';
import { trainSpam } from '../rules';
import {
  decodeFolder,
  decodeMeta,
  findSpecialFolder,
  getFolderRow,
  getMessageRow,
  hashMessageId,
  insertMessage,
  refreshFolderCounts,
  updateMessageBody,
  type FolderRow,
} from '../store';
import { setLabelOnMessages } from '../labels';
import { requestSync, withImap } from './engine';
import { ensureSpecialFolder, syncFolders } from './folders';
import { findAttachment, parseMessageSource, rewriteCidLinks, type ParsedMessage } from './parse';
import { blobIdFor, cacheParsedAttachments, deleteMessageRows, rememberVanished } from './rows';
import { afterwards, beforeSettled, holdFlags, holdUids } from './pending';
import { toSeqSet } from './util';

interface TargetRow {
  id: string;
  account_id: string;
  folder_id: string;
  uid: number | null;
  thread_id: string;
  seen: number;
  flagged: number;
  is_spam: number;
  spam_score: number;
  category: MailCategory;
  message_id_hash: string | null;
  special_use: SpecialUse | null;
}

const TARGET_COLUMNS = 'm.id, m.account_id, m.folder_id, m.uid, m.thread_id, m.seen, m.flagged, m.is_spam, m.spam_score, m.category, m.message_id_hash, f.special_use';
const CATEGORIES: MailCategory[] = ['primary', 'work', 'finance', 'social', 'promotions', 'updates', 'travel', 'personal', 'forums'];
const MOVE_ACTIONS = new Set(['archive', 'trash', 'delete', 'spam', 'not_spam', 'move']);

/* ───────────────────────── target resolution ───────────────────────── */

function resolveTargets(userId: string, req: MessageActionRequest): TargetRow[] {
  const byId = new Map<string, TargetRow>();
  const ids = [...new Set(req.messageIds ?? [])];
  for (let i = 0; i < ids.length; i += 500) {
    const part = ids.slice(i, i + 500);
    for (const r of db
      .prepare<string[], TargetRow>(`SELECT ${TARGET_COLUMNS} FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.user_id = ? AND m.id IN (${placeholders(part.length)})`)
      .all(userId, ...part)) {
      byId.set(r.id, r);
    }
  }
  const threadIds = [...new Set(req.threadIds ?? [])];
  if (threadIds.length) {
    if (req.scopeFolderId && !getFolderRow(userId, req.scopeFolderId)) throw new HttpError(404, 'Folder not found');
    let expanded: TargetRow[] = [];
    for (let i = 0; i < threadIds.length; i += 500) {
      const part = threadIds.slice(i, i + 500);
      const scope = req.scopeFolderId ? ' AND m.folder_id = ?' : '';
      const params = req.scopeFolderId ? [userId, ...part, req.scopeFolderId] : [userId, ...part];
      expanded.push(
        ...db
          .prepare<string[], TargetRow>(
            `SELECT ${TARGET_COLUMNS} FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.user_id = ? AND m.thread_id IN (${placeholders(part.length)})${scope}`,
          )
          .all(...params),
      );
    }
    if (!req.scopeFolderId && MOVE_ACTIONS.has(req.action)) {
      // Conversation-wide moves never drag your Sent/Drafts copies (or virtual Gmail folders) along.
      expanded = expanded.filter((r) => !['sent', 'drafts', 'all', 'flagged'].includes(r.special_use ?? ''));
      if (req.action === 'not_spam') {
        const junk = expanded.filter((r) => r.special_use === 'junk');
        if (junk.length) expanded = junk;
      } else if (req.action !== 'delete') {
        const live = expanded.filter((r) => r.special_use !== 'trash' && r.special_use !== 'junk');
        if (live.length) expanded = live;
      } else {
        // delete: act on what the user is looking at — prefer trash/junk copies if the thread lives there
        const binned = expanded.filter((r) => r.special_use === 'trash' || r.special_use === 'junk');
        const live = expanded.filter((r) => r.special_use !== 'trash' && r.special_use !== 'junk');
        expanded = live.length ? live : binned;
      }
    }
    for (const r of expanded) byId.set(r.id, r);
  }
  return [...byId.values()];
}

function groupBy<T, K>(items: T[], keyFn: (t: T) => K): Map<K, T[]> {
  const m = new Map<K, T[]>();
  for (const it of items) {
    const k = keyFn(it);
    const arr = m.get(k);
    if (arr) arr.push(it);
    else m.set(k, [it]);
  }
  return m;
}

function folderPathOf(userId: string, folderId: string): string {
  const row = getFolderRow(userId, folderId);
  if (!row) throw new HttpError(404, 'Folder not found');
  return decodeFolder(userId, row).path;
}

async function withFolderLock<T>(client: ImapFlow, path: string, fn: () => Promise<T>): Promise<T> {
  const lock = await client.getMailboxLock(path, { description: 'auramail action' });
  try {
    return await fn();
  } finally {
    lock.release();
  }
}

function publishUpdates(userId: string, rows: { account_id: string }[], folderIds: Set<string>, messageIds: string[], opts: { everyone?: boolean } = {}) {
  refreshFolderCounts([...folderIds]);
  const countsChanged = folderIds.size > 0;
  const folderAccounts = new Map<string, string[]>();
  for (const fid of folderIds) {
    const f = getFolderRow(userId, fid);
    if (!f) continue;
    folderAccounts.set(f.account_id, [...(folderAccounts.get(f.account_id) ?? []), fid]);
  }
  const accounts = new Set([...rows.map((r) => r.account_id), ...folderAccounts.keys()]);
  for (const accountId of accounts) {
    // Everyone but the tab that did this: it applied the change already, and a refetch it does not need is
    // the difference between an action that feels instant and one that visibly lags. Unless the server has
    // just refused the change and the store went back — then that tab needs to hear it most of all.
    const except = opts.everyone ? undefined : { exceptSession: actingSession() };
    publish(
      userId,
      {
        type: 'mail:updated',
        accountId,
        folderIds: folderAccounts.get(accountId) ?? [],
        messageIds: messageIds.length <= 500 ? messageIds : undefined,
      },
      except,
    );
    // Sidebar unread/total counters live on folders.
    if (countsChanged) publish(userId, { type: 'folders:updated', accountId }, except);
  }
}

/* ───────────────────────── flag actions ───────────────────────── */

/**
 * In the store now, on the server afterwards.
 *
 * This used to tell the server first and the store second: seven to nine seconds on the hosted site, during
 * which the store still said unread, so any list the client refetched in that window — and the sync publishes
 * updates constantly — put the email back to unread in front of the person who had just read it.
 */
async function applyFlags(userId: string, rows: TargetRow[], flag: '\\Seen' | '\\Flagged', add: boolean) {
  const column = flag === '\\Seen' ? 'seen' : 'flagged';
  const before = new Map(rows.map((r) => [r.id, ((column === 'seen' ? r.seen : r.flagged) ? 1 : 0) as 0 | 1]));
  const stmt = db.prepare(`UPDATE messages SET ${column} = ? WHERE id = ? AND user_id = ?`);
  tx(() => {
    for (const r of rows) stmt.run(add ? 1 : 0, r.id, userId);
  });
  publishUpdates(userId, rows, new Set(rows.map((r) => r.folder_id)), rows.map((r) => r.id));
  tellServerFlags(userId, rows, flag, add, before);
}

/* ───────── the server's copy of a flag change: coalesced, kept on disk, retried ───────── */

type FlagColumn = 'seen' | 'flagged';
interface FlagIntent {
  messageId: string;
  column: FlagColumn;
  value: 0 | 1;
  release: (landed?: boolean) => void;
}
interface FlagQueue {
  userId: string;
  intents: Map<string, FlagIntent>;
  timer?: NodeJS.Timeout;
  attempts: number;
}

/** Clicks in quick succession share one trip to the server instead of queueing one each. */
const FLAG_FLUSH_MS = 300;
/** Waits between attempts when the connection, not the server's answer, was the problem. */
const FLAG_RETRY_MS = [5_000, 20_000, 60_000, 180_000, 300_000];
const flagQueues = new Map<string, FlagQueue>();
const intentKey = (messageId: string, column: FlagColumn) => `${messageId}|${column}`;

/**
 * The server's copy of a flag change, after the person has been answered.
 *
 * Three things used to put an email the person had just read back to unread:
 *  - every click was its own trip to the server, one after another, so ten quick "mark read"s were ten IMAP
 *    round trips queued behind each other (and behind the sync for a connection);
 *  - any error on the way — a connection the sync was holding, a dropped socket, a wait that timed out — was
 *    treated as the server refusing, and the store was put back to unread;
 *  - the intent lived only in memory, so when the hosted app was stopped or redeployed before the server had
 *    been told, the next sync read the server's old flags and the change was simply gone.
 *
 * Now the intents for an account are gathered and written together; they are kept in `pending_flags` until the
 * server confirms (and picked up again after a restart); a connection problem is retried with a growing wait;
 * and only the server actually saying no puts the store back.
 */
function tellServerFlags(userId: string, rows: TargetRow[], flag: '\\Seen' | '\\Flagged', add: boolean, before: Map<string, 0 | 1>) {
  const column: FlagColumn = flag === '\\Seen' ? 'seen' : 'flagged';
  const value = (add ? 1 : 0) as 0 | 1;
  rows = rows.filter((r) => r.uid != null); // not on the server yet: nothing to tell it
  if (!rows.length) return;
  const save = db.prepare(
    `INSERT INTO pending_flags (message_id, user_id, col, value, before, created_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(message_id, col) DO UPDATE SET value = excluded.value`,
  );
  const now = Date.now();
  tx(() => {
    for (const r of rows) save.run(r.id, userId, column, value, before.get(r.id) ?? 0, now);
  });
  for (const [accountId, accountRows] of groupBy(rows, (r) => r.account_id)) {
    queueFlagIntents(
      userId,
      accountId,
      accountRows.map((r) => r.id),
      column,
      value,
    );
  }
}

function queueFlagIntents(userId: string, accountId: string, messageIds: string[], column: FlagColumn, value: 0 | 1, delay = FLAG_FLUSH_MS) {
  let q = flagQueues.get(accountId);
  if (!q) {
    q = { userId, intents: new Map(), attempts: 0 };
    flagQueues.set(accountId, q);
  }
  for (const id of messageIds) {
    const k = intentKey(id, column);
    q.intents.get(k)?.release(); // superseded: the newer intent holds the store from here
    q.intents.set(k, { messageId: id, column, value, release: holdFlags([id], column, value) });
  }
  scheduleFlagFlush(accountId, delay);
}

function scheduleFlagFlush(accountId: string, delay: number) {
  const q = flagQueues.get(accountId);
  if (!q) return;
  if (q.timer) clearTimeout(q.timer);
  q.timer = setTimeout(() => {
    q.timer = undefined;
    void afterwards(accountId, 'flag changes', () => flushFlagIntents(accountId));
  }, delay);
  q.timer.unref?.();
}

async function flushFlagIntents(accountId: string): Promise<void> {
  const q = flagQueues.get(accountId);
  if (!q || !q.intents.size) return;
  const { userId } = q;
  const batch = [...q.intents.values()];
  const where = new Map<string, { folder_id: string; uid: number | null }>();
  for (let i = 0; i < batch.length; i += 500) {
    const ids = batch.slice(i, i + 500).map((b) => b.messageId);
    for (const r of db
      .prepare<string[], { id: string; folder_id: string; uid: number | null }>(`SELECT id, folder_id, uid FROM messages WHERE user_id = ? AND id IN (${placeholders(ids.length)})`)
      .all(userId, ...ids))
      where.set(r.id, r);
  }
  // Gone from the store (deleted meanwhile): nothing left to tell the server about.
  settleFlagIntents(
    q,
    batch.filter((b) => !where.has(b.messageId)),
    false,
  );
  // Moved meanwhile, and not yet given a UID in its new folder: the move carries the store's flags with it.
  settleFlagIntents(
    q,
    batch.filter((b) => where.has(b.messageId) && where.get(b.messageId)!.uid == null),
    false,
  );
  const ready = batch.filter((b) => where.get(b.messageId)?.uid != null);
  const landed: FlagIntent[] = [];
  const refused: FlagIntent[] = [];
  try {
    await withImap(userId, accountId, async (client) => {
      for (const [folderId, inFolder] of groupBy(ready, (b) => where.get(b.messageId)!.folder_id)) {
        await withFolderLock(client, folderPathOf(userId, folderId), async () => {
          for (const group of groupBy(inFolder, (b) => `${b.column}|${b.value}`).values()) {
            const flag = group[0].column === 'seen' ? '\\Seen' : '\\Flagged';
            const set = toSeqSet(group.map((b) => where.get(b.messageId)!.uid!));
            const ok = group[0].value ? await client.messageFlagsAdd(set, [flag], { uid: true }) : await client.messageFlagsRemove(set, [flag], { uid: true });
            (ok === false ? refused : landed).push(...group);
          }
        });
      }
    });
    q.attempts = 0;
  } catch (err) {
    // The connection, not the server's answer. Keep the person's version and try again.
    q.attempts++;
    const wait = FLAG_RETRY_MS[q.attempts - 1];
    if (wait === undefined) {
      console.warn(`[mail] flag changes still not on the server after ${q.attempts} tries, putting the store back:`, (err as Error).message);
      q.attempts = 0;
      refused.push(...ready.filter((b) => !landed.includes(b)));
    } else {
      console.warn(`[mail] flag changes did not reach the server, trying again in ${wait / 1000}s:`, (err as Error).message);
      scheduleFlagFlush(accountId, wait);
    }
  } finally {
    settleFlagIntents(q, landed, true);
    revertFlagIntents(q, refused);
  }
  if (q.intents.size && !q.timer) scheduleFlagFlush(accountId, FLAG_FLUSH_MS); // clicked again while this one was out
  if (!q.intents.size && !q.timer) flagQueues.delete(accountId);
}

/** Done with these intents. Only the ones not superseded meanwhile leave the queue and the table. */
function settleFlagIntents(q: FlagQueue, items: FlagIntent[], landed: boolean) {
  if (!items.length) return;
  const del = db.prepare('DELETE FROM pending_flags WHERE message_id = ? AND col = ?');
  tx(() => {
    for (const it of items) {
      const k = intentKey(it.messageId, it.column);
      if (q.intents.get(k) !== it) continue;
      q.intents.delete(k);
      del.run(it.messageId, it.column);
    }
  });
  for (const it of items) it.release(landed);
}

/** The server said no: the store goes back to what it was, and every tab is told, this one included. */
function revertFlagIntents(q: FlagQueue, items: FlagIntent[]) {
  const current = items.filter((it) => q.intents.get(intentKey(it.messageId, it.column)) === it);
  if (!current.length) return settleFlagIntents(q, items, false);
  if (current.length) console.warn(`[mail] the mail server refused ${current.length} flag change(s), putting the store back`);
  const beforeOf = db.prepare<[string, string], { before: number }>('SELECT before FROM pending_flags WHERE message_id = ? AND col = ?');
  const rows: { id: string; account_id: string; folder_id: string }[] = [];
  tx(() => {
    for (const it of current) {
      const before = beforeOf.get(it.messageId, it.column)?.before ?? (it.value ? 0 : 1);
      db.prepare(`UPDATE messages SET ${it.column} = ? WHERE id = ? AND user_id = ?`).run(before, it.messageId, q.userId);
      const r = db.prepare<[string], { id: string; account_id: string; folder_id: string }>('SELECT id, account_id, folder_id FROM messages WHERE id = ?').get(it.messageId);
      if (r) rows.push(r);
    }
  });
  settleFlagIntents(q, items, false);
  if (rows.length)
    publishUpdates(
      q.userId,
      rows,
      new Set(rows.map((r) => r.folder_id)),
      rows.map((r) => r.id),
      { everyone: true },
    );
}

/**
 * Boot: pick up the flag changes the server had not confirmed when the app last stopped. Their holds go in at
 * once, before the first sync pass can read the server's old flags; the writes themselves follow shortly.
 */
export function resumePendingFlagWrites(): number {
  const rows = db
    .prepare<[], { message_id: string; user_id: string; col: FlagColumn; value: number; account_id: string }>(
      `SELECT p.message_id, p.user_id, p.col, p.value, m.account_id FROM pending_flags p JOIN messages m ON m.id = p.message_id`,
    )
    .all();
  for (const group of groupBy(rows, (r) => `${r.user_id}|${r.account_id}|${r.col}|${r.value}`).values()) {
    const r0 = group[0];
    queueFlagIntents(
      r0.user_id,
      r0.account_id,
      group.map((r) => r.message_id),
      r0.col,
      (r0.value ? 1 : 0) as 0 | 1,
      5_000,
    );
  }
  if (rows.length) console.log(`[mail] resuming ${rows.length} flag change(s) the mail server had not confirmed`);
  return rows.length;
}

/** Write every queued flag change now, without waiting out the gathering delay or a retry (tests). */
async function flushFlagWritesNow(): Promise<void> {
  for (const [accountId, q] of flagQueues) {
    if (q.timer) clearTimeout(q.timer);
    q.timer = undefined;
    await afterwards(accountId, 'flag changes', () => flushFlagIntents(accountId));
  }
}
beforeSettled(flushFlagWritesNow);

/**
 * Replying to or forwarding an email marks it read, together with any earlier unread mail in the same conversation,
 * whatever the "mark as read on open" setting says. The inbox updates at once; the server's \Seen flag follows.
 */
export async function markReadOnResponse(userId: string, messageId: string): Promise<number> {
  const related = db.prepare<[string, string], { thread_id: string; date: number }>('SELECT thread_id, date FROM messages WHERE user_id = ? AND id = ?').get(userId, messageId);
  if (!related) return 0;
  const rows = db
    .prepare<[string, string, number], TargetRow>(
      `SELECT ${TARGET_COLUMNS} FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.user_id = ? AND m.thread_id = ? AND m.seen = 0 AND m.date <= ?`,
    )
    .all(userId, related.thread_id, related.date);
  if (!rows.length) return 0;
  const stmt = db.prepare('UPDATE messages SET seen = 1 WHERE id = ? AND user_id = ?');
  tx(() => {
    for (const r of rows) stmt.run(r.id, userId);
  });
  publishUpdates(userId, rows, new Set(rows.map((r) => r.folder_id)), rows.map((r) => r.id));
  tellServerFlags(userId, rows, '\\Seen', true, new Map(rows.map((r) => [r.id, 0 as const])));
  return rows.length;
}

/* ───────────────────────── moves ───────────────────────── */

async function resolveDestination(userId: string, accountId: string, action: string, client: ImapFlow): Promise<FolderRow> {
  let row: FolderRow | null | undefined;
  switch (action) {
    case 'archive':
      row = await ensureSpecialFolder(userId, accountId, 'archive', client);
      if (!row) throw new HttpError(409, 'This account has no Archive folder and one could not be created');
      return row;
    case 'trash':
    case 'delete':
      row = await ensureSpecialFolder(userId, accountId, 'trash', client);
      if (!row) throw new HttpError(409, 'This account has no Trash folder and one could not be created');
      return row;
    case 'spam':
      row = await ensureSpecialFolder(userId, accountId, 'junk', client);
      if (!row) throw new HttpError(409, 'This account has no Junk folder and one could not be created');
      return row;
    case 'not_spam':
      row = await ensureSpecialFolder(userId, accountId, 'inbox', client, false);
      if (!row) throw new HttpError(409, 'Inbox folder not found');
      return row;
    default:
      throw new HttpError(400, `Unsupported action: ${action}`);
  }
}

/** Move rows (same account) to `dest`, on the server first, then locally. Returns ids that were moved. */
async function moveWithinAccount(userId: string, client: ImapFlow, rows: TargetRow[], dest: FolderRow, touched: Set<string>, resync: Set<string>) {
  const destPath = decodeFolder(userId, dest).path;
  touched.add(dest.id);
  for (const [folderId, folderRows] of groupBy(rows, (r) => r.folder_id)) {
    touched.add(folderId);
    const onServer = folderRows.filter((r) => r.uid != null);
    let uidMap: Map<number, number> | undefined;
    if (onServer.length) {
      await withFolderLock(client, folderPathOf(userId, folderId), async () => {
        const res = await client.messageMove(toSeqSet(onServer.map((r) => r.uid!)), destPath, { uid: true });
        if (!res) throw new HttpError(502, 'The mail server rejected the move');
        uidMap = res.uidMap;
      });
    }
    // Servers without UIDPLUS don't report COPYUID: locate the moved copies by Message-ID so local rows
    // keep their identity (undo, open reading pane) instead of being dropped and re-downloaded.
    const located = new Map<string, number>();
    const unmapped = onServer.filter((r) => !uidMap?.get(r.uid!));
    if (unmapped.length) {
      try {
        await withFolderLock(client, destPath, async () => {
          const taken = new Set(
            db.prepare<[string], { uid: number }>('SELECT uid FROM messages WHERE folder_id = ? AND uid IS NOT NULL').all(dest.id).map((x) => x.uid),
          );
          for (const r of unmapped) {
            const full = getMessageRow(userId, r.id);
            const mid = full ? decodeMeta(userId, full).messageId : null;
            if (!mid) continue;
            const hits = await client.search({ header: { 'message-id': mid } }, { uid: true });
            const uid = Array.isArray(hits) ? hits.filter((u) => !taken.has(u)).sort((a, b) => b - a)[0] : undefined;
            if (uid) {
              located.set(r.id, uid);
              taken.add(uid);
            }
          }
        });
      } catch (err) {
        console.warn('[mail] could not locate moved messages', (err as Error).message);
      }
    }
    const drop: string[] = [];
    tx(() => {
      for (const r of folderRows) {
        if (r.uid == null) {
          db.prepare('UPDATE messages SET folder_id = ?, account_id = ? WHERE id = ?').run(dest.id, dest.account_id, r.id);
          continue;
        }
        const newUid = uidMap?.get(r.uid) ?? located.get(r.id);
        if (!newUid) {
          drop.push(r.id);
          continue;
        }
        const clash = db.prepare('SELECT id FROM messages WHERE folder_id = ? AND uid = ?').get(dest.id, newUid) as { id: string } | undefined;
        if (clash) drop.push(r.id);
        else db.prepare('UPDATE messages SET folder_id = ?, uid = ? WHERE id = ?').run(dest.id, newUid, r.id);
      }
    });
    if (drop.length) {
      rememberVanished(dest.account_id, folderRows.filter((r) => drop.includes(r.id)));
      deleteMessageRows(userId, drop);
      resync.add(`${dest.account_id}\n${dest.id}`);
    }
  }
}

async function moveAcrossAccounts(userId: string, rows: TargetRow[], dest: FolderRow, touched: Set<string>, resync: Set<string>) {
  const destPath = decodeFolder(userId, dest).path;
  for (const r of rows) {
    const source = await fetchMessageSource(userId, r.id);
    await withImap(userId, dest.account_id, async (client) => {
      const res = await client.append(destPath, source, r.seen ? ['\\Seen'] : [], new Date());
      if (!res) throw new HttpError(502, 'The destination server rejected the message');
    });
    if (r.uid != null) {
      await withImap(userId, r.account_id, (client) =>
        withFolderLock(client, folderPathOf(userId, r.folder_id), async () => {
          await client.messageDelete(String(r.uid), { uid: true });
        }),
      );
    }
    touched.add(r.folder_id);
    touched.add(dest.id);
    rememberVanished(dest.account_id, [r]);
    deleteMessageRows(userId, [r.id]);
    resync.add(`${dest.account_id}\n${dest.id}`);
  }
}

const DEST_SPECIAL: Partial<Record<string, SpecialUse>> = { archive: 'archive', trash: 'trash', delete: 'trash', spam: 'junk', not_spam: 'inbox' };

/** The folder an action moves mail to, when the store already knows it (otherwise the server has to make it first). */
function knownDestination(userId: string, accountId: string, action: string): FolderRow | null {
  const special = DEST_SPECIAL[action];
  if (!special) return null;
  const find = (s: SpecialUse) =>
    db.prepare<[string, string, SpecialUse], FolderRow>('SELECT * FROM folders WHERE user_id = ? AND account_id = ? AND special_use = ? LIMIT 1').get(userId, accountId, s) ??
    null;
  return find(special) ?? (special === 'archive' ? find('all') : null);
}

/** Release a set of holds once, however many paths reach the end. */
function releaseOnce(releases: (() => void)[]): () => void {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    for (const r of releases) r();
  };
}

/**
 * Move rows (same account) to `dest`: in the store now, on the server afterwards.
 *
 * The rows go to their new folder at once with no UID — the server will give them one — and the old UIDs are
 * held so the sync does not rediscover them as new mail in the folder they are leaving. When the server has
 * moved them the rows take their new UIDs; when it cannot say which, a sync of the destination finds them by
 * Message-ID and adopts the rows. If the server refuses, the rows go back and everyone is told.
 */
function moveLocalFirst(userId: string, rows: TargetRow[], dest: FolderRow, touched: Set<string>) {
  touched.add(dest.id);
  for (const r of rows) touched.add(r.folder_id);
  tx(() => {
    const stmt = db.prepare('UPDATE messages SET folder_id = ?, account_id = ?, uid = NULL WHERE id = ? AND user_id = ?');
    for (const r of rows) stmt.run(dest.id, dest.account_id, r.id, userId);
  });
  const onServer = rows.filter((r) => r.uid != null);
  if (!onServer.length) return;
  const release = releaseOnce([...groupBy(onServer, (r) => r.folder_id)].map(([folderId, rs]) => holdUids(folderId, rs.map((r) => r.uid!))));
  void afterwards(dest.account_id, `moving ${onServer.length} message(s)`, async () => {
    try {
      const { dropped, unresolved } = await withImap(userId, dest.account_id, (client) => moveOnServer(userId, client, onServer, dest));
      release();
      if (dropped.length) publishUpdates(userId, onServer, new Set([dest.id]), dropped, { everyone: true });
      if (unresolved) await requestSync(userId, dest.account_id, { folderId: dest.id }).catch(() => {});
    } catch (err) {
      console.warn('[mail] move did not reach the server, putting the mail back:', (err as Error).message);
      tx(() => {
        const stmt = db.prepare('UPDATE messages SET folder_id = ?, uid = ? WHERE id = ? AND user_id = ? AND folder_id = ? AND uid IS NULL');
        for (const r of onServer) stmt.run(r.folder_id, r.uid, r.id, userId, dest.id);
      });
      release();
      publishUpdates(userId, onServer, new Set([dest.id, ...onServer.map((r) => r.folder_id)]), onServer.map((r) => r.id), { everyone: true });
    }
  });
}

/** The server side of moveLocalFirst: move, then give the rows their new UIDs. */
async function moveOnServer(userId: string, client: ImapFlow, rows: TargetRow[], dest: FolderRow): Promise<{ dropped: string[]; unresolved: boolean }> {
  const destPath = decodeFolder(userId, dest).path;
  const dropped: string[] = [];
  let unresolved = false;
  for (const [folderId, folderRows] of groupBy(rows, (r) => r.folder_id)) {
    let uidMap: Map<number, number> | undefined;
    await withFolderLock(client, folderPathOf(userId, folderId), async () => {
      const res = await client.messageMove(toSeqSet(folderRows.map((r) => r.uid!)), destPath, { uid: true });
      if (!res) throw new HttpError(502, 'The mail server rejected the move');
      uidMap = res.uidMap;
    });
    const located = await locateMoved(
      userId,
      client,
      dest,
      folderRows.filter((r) => !uidMap?.get(r.uid!)),
    );
    const drop: string[] = [];
    tx(() => {
      for (const r of folderRows) {
        const newUid = uidMap?.get(r.uid!) ?? located.get(r.id);
        if (!newUid) {
          unresolved = true; // a sync of the destination finds it by Message-ID and adopts the row
          continue;
        }
        const clash = db.prepare('SELECT id FROM messages WHERE folder_id = ? AND uid = ? AND id <> ?').get(dest.id, newUid, r.id) as { id: string } | undefined;
        if (clash) drop.push(r.id);
        else db.prepare('UPDATE messages SET uid = ? WHERE id = ? AND folder_id = ? AND uid IS NULL').run(newUid, r.id, dest.id);
      }
    });
    if (drop.length) {
      rememberVanished(dest.account_id, folderRows.filter((r) => drop.includes(r.id)));
      deleteMessageRows(userId, drop);
      dropped.push(...drop);
    }
  }
  return { dropped, unresolved };
}

/** Servers without UIDPLUS report no COPYUID: find the moved copies by Message-ID. */
async function locateMoved(userId: string, client: ImapFlow, dest: FolderRow, rows: TargetRow[]): Promise<Map<string, number>> {
  const located = new Map<string, number>();
  if (!rows.length) return located;
  try {
    await withFolderLock(client, decodeFolder(userId, dest).path, async () => {
      const taken = new Set(db.prepare<[string], { uid: number }>('SELECT uid FROM messages WHERE folder_id = ? AND uid IS NOT NULL').all(dest.id).map((x) => x.uid));
      for (const r of rows) {
        const full = getMessageRow(userId, r.id);
        const mid = full ? decodeMeta(userId, full).messageId : null;
        if (!mid) continue;
        const hits = await client.search({ header: { 'message-id': mid } }, { uid: true });
        const uid = Array.isArray(hits) ? hits.filter((u) => !taken.has(u)).sort((a, b) => b - a)[0] : undefined;
        if (uid) {
          located.set(r.id, uid);
          taken.add(uid);
        }
      }
    });
  } catch (err) {
    console.warn('[mail] could not locate moved messages', (err as Error).message);
  }
  return located;
}

/**
 * Delete for good: gone from the store now, from the server afterwards. The UIDs are held so the sync does not
 * bring the mail back meanwhile; if the server refuses, a sync of the folder does bring it back, on purpose.
 */
async function permanentDelete(userId: string, rows: TargetRow[], touched: Set<string>) {
  for (const r of rows) touched.add(r.folder_id);
  deleteMessageRows(
    userId,
    rows.map((r) => r.id),
  );
  for (const [accountId, accountRows] of groupBy(rows.filter((r) => r.uid != null), (r) => r.account_id)) {
    const byFolder = groupBy(accountRows, (r) => r.folder_id);
    const release = releaseOnce([...byFolder].map(([folderId, rs]) => holdUids(folderId, rs.map((r) => r.uid!))));
    void afterwards(accountId, `deleting ${accountRows.length} message(s)`, async () => {
      try {
        await withImap(userId, accountId, async (client) => {
          for (const [folderId, folderRows] of byFolder) {
            await withFolderLock(client, folderPathOf(userId, folderId), async () => {
              const ok = await client.messageDelete(toSeqSet(folderRows.map((r) => r.uid!)), { uid: true });
              if (ok === false) throw new HttpError(502, 'The mail server rejected the delete');
            });
          }
        });
        release();
      } catch (err) {
        console.warn('[mail] delete did not reach the server, bringing the mail back:', (err as Error).message);
        release();
        for (const folderId of byFolder.keys()) await requestSync(userId, accountId, { folderId }).catch(() => {});
      }
    });
  }
}

/**
 * Permanently remove a draft from the account's Drafts folder once the message it became has been sent.
 * Refuses anything that isn't a draft, so a crafted id can't delete ordinary mail.
 */
export async function discardServerDraft(userId: string, messageId: string): Promise<boolean> {
  const row = db
    .prepare<[string, string], TargetRow & { is_draft: number }>(
      `SELECT ${TARGET_COLUMNS}, m.is_draft FROM messages m JOIN folders f ON f.id = m.folder_id WHERE m.user_id = ? AND m.id = ?`,
    )
    .get(userId, messageId);
  if (!row || (row.special_use !== 'drafts' && !row.is_draft)) return false;
  const touched = new Set<string>();
  await permanentDelete(userId, [row], touched);
  publishUpdates(userId, [row], touched, [row.id]);
  return true;
}

/** Apply a user action (read/unread/flag/move/archive/trash/delete/spam/not_spam/categorize) locally AND on the IMAP server. */
/**
 * Apply an action and hand back the folder counts it changed.
 *
 * The counts ride along because otherwise the client has to go and ask for them, and asking costs a round trip
 * it cannot hide. They are maintained columns on `folders`, so this is one indexed read of a table with tens of
 * rows — cheaper than the request it saves by an order of magnitude.
 */
export async function applyMessageAction(userId: string, req: MessageActionRequest): Promise<MessageActionResult> {
  const affected = await applyMessageActionInner(userId, req);
  const folders = db
    .prepare<[string], { id: string; unread_count: number; total_count: number }>('SELECT id, unread_count, total_count FROM folders WHERE user_id = ?')
    .all(userId)
    .map((f) => ({ id: f.id, unreadCount: f.unread_count, totalCount: f.total_count }));
  return { ...affected, folders };
}

async function applyMessageActionInner(userId: string, req: MessageActionRequest): Promise<{ affected: number }> {
  if (req.action === 'categorize' && (!req.category || !CATEGORIES.includes(req.category))) throw new HttpError(400, 'A valid category is required');
  if ((req.action === 'label' || req.action === 'unlabel') && !req.labelId) throw new HttpError(400, 'labelId is required');
  let destForMove: FolderRow | undefined;
  if (req.action === 'move') {
    if (!req.folderId) throw new HttpError(400, 'folderId is required for move');
    destForMove = getFolderRow(userId, req.folderId);
    if (!destForMove) throw new HttpError(404, 'Destination folder not found');
    if (!destForMove.selectable) throw new HttpError(400, 'That folder cannot hold messages');
  }
  let rows = resolveTargets(userId, req);
  if (rows.length === 0) return { affected: 0 };
  const original = rows.map((r) => ({ id: r.id, account_id: r.account_id }));

  switch (req.action) {
    case 'read':
    case 'unread':
      await applyFlags(userId, rows, '\\Seen', req.action === 'read');
      return { affected: rows.length };
    case 'flag':
    case 'unflag':
      await applyFlags(userId, rows, '\\Flagged', req.action === 'flag');
      return { affected: rows.length };
    case 'categorize': {
      const stmt = db.prepare('UPDATE messages SET category = ? WHERE id = ? AND user_id = ?');
      tx(() => {
        for (const r of rows) stmt.run(req.category, r.id, userId);
      });
      publishUpdates(userId, rows, new Set(), rows.map((r) => r.id));
      return { affected: rows.length };
    }
    case 'label':
    case 'unlabel': {
      setLabelOnMessages(userId, req.labelId!, rows, req.action === 'label');
      publishUpdates(userId, rows, new Set(), rows.map((r) => r.id));
      return { affected: rows.length };
    }
  }

  const touched = new Set<string>();
  const resync = new Set<string>();
  let affected = 0;

  if (req.action === 'spam' || req.action === 'not_spam') {
    const isSpam = req.action === 'spam';
    try {
      await trainSpam(userId, rows.map((r) => r.id), isSpam);
    } catch (err) {
      console.warn('[mail] trainSpam failed', (err as Error).message);
    }
    const stmt = db.prepare('UPDATE messages SET is_spam = ?, spam_score = ? WHERE id = ?');
    tx(() => {
      for (const r of rows) stmt.run(isSpam ? 1 : 0, isSpam ? Math.max(r.spam_score, 1) : 0, r.id);
    });
    for (const r of rows) {
      r.is_spam = isSpam ? 1 : 0;
      touched.add(r.folder_id);
    }
  }

  if (req.action === 'delete') {
    const binned = rows.filter((r) => r.special_use === 'trash' || r.special_use === 'junk');
    if (binned.length) {
      await permanentDelete(userId, binned, touched);
      affected += binned.length;
    }
    rows = rows.filter((r) => !binned.includes(r));
  }

  if (rows.length) {
    if (destForMove) {
      const same = rows.filter((r) => r.account_id === destForMove!.account_id && r.folder_id !== destForMove!.id);
      const cross = rows.filter((r) => r.account_id !== destForMove!.account_id);
      if (same.length) moveLocalFirst(userId, same, destForMove, touched);
      if (cross.length) await moveAcrossAccounts(userId, cross, destForMove, touched, resync);
      affected += same.length + cross.length;
    } else {
      for (const [accountId, accountRows] of groupBy(rows, (r) => r.account_id)) {
        const known = knownDestination(userId, accountId, req.action);
        if (known) {
          const toMove = accountRows.filter((r) => r.folder_id !== known.id);
          affected += accountRows.length;
          if (toMove.length) moveLocalFirst(userId, toMove, known, touched);
          continue;
        }
        // No such folder yet (a first archive on an account without one): it has to be made on the server first.
        await withImap(userId, accountId, async (client) => {
          const dest = await resolveDestination(userId, accountId, req.action, client);
          const toMove = accountRows.filter((r) => r.folder_id !== dest.id);
          affected += accountRows.length;
          if (toMove.length) await moveWithinAccount(userId, client, toMove, dest, touched, resync);
        });
      }
    }
  }

  for (const entry of resync) {
    const [accountId, folderId] = entry.split('\n');
    await requestSync(userId, accountId, { folderId }).catch(() => {});
  }
  publishUpdates(userId, original, touched, original.map((r) => r.id));
  return { affected };
}

/* ───────────────────────── source & attachments ───────────────────────── */

/** Download the full RFC822 source of a stored message from IMAP. */
export async function fetchMessageSource(userId: string, messageId: string): Promise<Buffer> {
  const row = getMessageRow(userId, messageId);
  if (!row) throw new HttpError(404, 'Message not found');
  if (row.uid == null) {
    const cached = readBlob(userId, 'src', messageId);
    if (cached) return cached;
    throw new HttpError(404, 'This message is not stored on the mail server yet');
  }
  const path = folderPathOf(userId, row.folder_id);
  const uid = row.uid;
  return withImap(userId, row.account_id, (client) =>
    withFolderLock(client, path, async () => {
      const msg = await client.fetchOne(String(uid), { uid: true, source: true }, { uid: true });
      if (!msg || !msg.source) throw new HttpError(404, 'The message no longer exists on the mail server');
      return msg.source;
    }),
  );
}

const inflight = new Map<string, Promise<ParsedMessage>>();

async function parsedFromServer(userId: string, messageId: string): Promise<ParsedMessage> {
  const k = `${userId}:${messageId}`;
  let p = inflight.get(k);
  if (!p) {
    p = (async () => parseMessageSource(await fetchMessageSource(userId, messageId), userId))().finally(() => {
      setTimeout(() => inflight.delete(k), 2_000).unref();
    });
    inflight.set(k, p);
  }
  return p;
}

/** Binary content of one attachment (AttachmentMeta.id) of a stored message. Implementations may cache via crypto/blobs. */
export async function getAttachmentContent(
  userId: string,
  messageId: string,
  attachmentId: string,
): Promise<{ content: Buffer; filename: string; contentType: string; size: number }> {
  const row = getMessageRow(userId, messageId);
  if (!row) throw new HttpError(404, 'Message not found');
  const meta = decodeMeta(userId, row);
  const known = meta.attachments.find((a) => a.id === attachmentId);
  const cachedRow = db
    .prepare<[string, string, string], { has_blob: number }>('SELECT has_blob FROM attachment_cache WHERE user_id = ? AND message_id = ? AND attachment_id = ?')
    .get(userId, messageId, attachmentId);
  if (cachedRow?.has_blob && known) {
    try {
      const content = readBlob(userId, 'att', blobIdFor(messageId, attachmentId));
      if (content) return { content, filename: known.filename, contentType: known.contentType, size: content.length };
    } catch (err) {
      console.warn('[mail] attachment cache read failed', (err as Error).message);
    }
  }
  const parsed = await parsedFromServer(userId, messageId);
  const found = findAttachment(parsed, attachmentId);
  if (!found) throw new HttpError(404, 'Attachment not found');
  cacheParsedAttachments(userId, messageId, parsed, attachmentId);
  // Large messages were stored meta-only from BODYSTRUCTURE: refresh meta with the authoritative parse.
  if (!row.body_enc || !known) {
    const html = rewriteCidLinks(parsed.body.html, messageId, parsed.meta.attachments);
    updateMessageBody(userId, messageId, { ...parsed.body, html }, { ...parsed.meta });
  }
  return {
    content: found.att.content,
    filename: found.meta.filename,
    contentType: found.meta.contentType,
    size: found.att.content.length,
  };
}

/**
 * One download per message, however many people ask at once.
 *
 * Opening a conversation warms the newest bodies while the client, a moment later, asks for the one it is
 * showing. Without this they are two separate IMAP fetches of the same email, competing for the two connections
 * this account is allowed — so the warm-up made the thing it was warming slower.
 */
const bodyFetches = new Map<string, Promise<boolean>>();

/** Make sure a message has its body stored (fetches from IMAP on demand for large/meta-only rows). */
export async function ensureMessageBody(userId: string, messageId: string): Promise<boolean> {
  const key = `${userId}:${messageId}`;
  const inFlight = bodyFetches.get(key);
  if (inFlight) return inFlight;
  const run = fetchBodyOnce(userId, messageId).finally(() => bodyFetches.delete(key));
  bodyFetches.set(key, run);
  return run;
}

async function fetchBodyOnce(userId: string, messageId: string): Promise<boolean> {
  const row = getMessageRow(userId, messageId);
  if (!row) throw new HttpError(404, 'Message not found');
  if (row.body_enc) return false;
  const parsed = await parsedFromServer(userId, messageId);
  const html = rewriteCidLinks(parsed.body.html, messageId, parsed.meta.attachments);
  updateMessageBody(userId, messageId, { ...parsed.body, html }, parsed.meta);
  db.prepare('UPDATE messages SET has_attachments = ? WHERE id = ?').run(parsed.meta.attachments.some((a) => !a.inline) ? 1 : 0, messageId);
  return true;
}

/* ───────────────────────── append ───────────────────────── */

/**
 * Append a raw RFC822 message to the account's special folder (e.g. 'sent') on the IMAP server,
 * then store it locally (parsed, threaded, indexed) so it appears in conversations immediately.
 * Returns null when the folder doesn't exist.
 */
export async function appendAndStore(
  userId: string,
  accountId: string,
  special: SpecialUse,
  raw: Buffer,
  opts: { seen: boolean; isOutgoing: boolean; skipServerAppend?: boolean },
): Promise<{ messageId: string; threadId: string; folderId: string } | null> {
  if (!getAccountWithSecret(userId, accountId)) throw new HttpError(404, 'Account not found');
  let folderPublic = findSpecialFolder(userId, accountId, special);
  if (!folderPublic && !db.prepare('SELECT 1 FROM folders WHERE user_id = ? AND account_id = ? LIMIT 1').get(userId, accountId)) {
    // Account not synced yet (e.g. sending right after linking): discover folders first.
    if (!opts.skipServerAppend) await withImap(userId, accountId, (client) => syncFolders(userId, accountId, client)).catch(() => {});
    folderPublic = findSpecialFolder(userId, accountId, special);
  }
  if (!folderPublic) return null;
  const folder = getFolderRow(userId, folderPublic.id)!;
  const parsed = await parseMessageSource(raw, userId);

  const findExisting = () =>
    parsed.meta.messageId
      ? db
          .prepare<[string, string, string], { id: string; thread_id: string }>(
            'SELECT id, thread_id FROM messages WHERE user_id = ? AND folder_id = ? AND message_id_hash = ? LIMIT 1',
          )
          .get(userId, folder.id, hashMessageId(userId, parsed.meta.messageId))
      : undefined;
  const already = findExisting();
  if (already) return { messageId: already.id, threadId: already.thread_id, folderId: folder.id };

  let uid: number | null = null;
  if (!opts.skipServerAppend) {
    const flags = opts.seen ? ['\\Seen'] : [];
    if (special === 'drafts') flags.push('\\Draft');
    const res = await withImap(userId, accountId, (client) => client.append(folderPublic.path, raw, flags, parsed.date ? new Date(parsed.date) : new Date()));
    if (!res) throw new HttpError(502, `Could not save the message to ${folderPublic.name}`);
    uid = res.uid ?? null;
    // A concurrent sync may have stored the server copy meanwhile.
    const raced = findExisting();
    if (raced) return { messageId: raced.id, threadId: raced.thread_id, folderId: folder.id };
  }

  const ins = insertMessage(userId, {
    accountId,
    folderId: folder.id,
    uid,
    date: parsed.date && parsed.date < Date.now() + 86_400_000 ? parsed.date : Date.now(),
    size: raw.length,
    seen: opts.seen,
    flagged: false,
    answered: false,
    isDraft: special === 'drafts',
    isOutgoing: opts.isOutgoing,
    isSpam: false,
    spamScore: 0,
    category: 'primary',
    isEncrypted: parsed.isEncrypted,
    meta: parsed.meta,
    body: parsed.body,
  });
  if (ins.inserted) {
    const html = rewriteCidLinks(parsed.body.html, ins.id, parsed.meta.attachments);
    if (html !== parsed.body.html) updateMessageBody(userId, ins.id, { ...parsed.body, html });
    if (uid == null) {
      // Not (yet) addressable on the server: keep the source and attachments locally.
      try {
        writeBlob(userId, 'src', ins.id, raw);
      } catch (err) {
        console.warn('[mail] source cache write failed', (err as Error).message);
      }
      if (parsed.attachments.length) cacheParsedAttachments(userId, ins.id, parsed);
    }
    bus.emit('message:stored', {
      userId,
      accountId,
      folderId: folder.id,
      messageId: ins.id,
      specialUse: special,
      isOutgoing: opts.isOutgoing,
      isNewArrival: false,
      category: 'primary',
      isSpam: false,
      suppressNotification: true,
    });
    refreshFolderCounts([folder.id]);
    publish(userId, { type: 'mail:updated', accountId, folderIds: [folder.id], messageIds: [ins.id] });
  }
  return { messageId: ins.id, threadId: ins.threadId, folderId: folder.id };
}
