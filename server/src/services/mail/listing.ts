/**
 * OWNER: Agent A — message/thread list queries (unified, account, folder views) with cursor pagination.
 */
import type { Address, Folder, MailCategory, MessageListQuery, MessageSummary, Paginated, SpecialUse, ThreadOutlineEntry, ThreadSummary } from '@shared/types';
import { db, placeholders } from '../../db';
import { HttpError } from '../../lib/http';
import {
  decodeFolder,
  decodeMeta,
  dedupeThreadRows,
  getFolderRow,
  labelIdsFor,
  labelKey,
  NO_LABELS,
  rowToSummary,
  SUMMARY_COLUMNS,
  type FolderRow,
  type MessageRow,
  type StoredMeta,
} from '../store';
import { decodeCursor, encodeCursor } from './util';
import { attachThreadStates, hasPinned, hasSnoozed, SNOOZED_THREADS, PINNED_THREADS } from '../organize/threadState';

/** Inbox "Focused" tab: the categories a person reads; everything else is "Other". */
const FOCUSED_CATEGORIES: MailCategory[] = ['primary', 'work', 'personal', 'finance', 'travel'];

/** Conversations longer than this ship no outline; the reading pane falls back to its skeleton. */
const OUTLINE_MAX = 40;

const M_COLUMNS = SUMMARY_COLUMNS.split(',')
  .map((c) => `m.${c.trim()}`)
  .join(', ');

/** Only SUMMARY_COLUMNS are selected; the remaining MessageRow fields are unused by rowToSummary. */
type SummaryRow = Omit<MessageRow, 'body_enc'> & { special_use: SpecialUse | null };

interface Scope {
  where: string;
  params: (string | number)[];
  /** true when the scope itself is trash/junk (then whole-thread aggregates may include binned copies) */
  binned: boolean;
  /**
   * The FROM clause for queries that group or count the whole scope.
   *
   * When the scope is a folder or a mailbox, this walks the folders first and reaches their messages through
   * idx_messages_folder_thread, which holds everything those queries touch: SQLite never reads a message row.
   * Left to itself it preferred the thread index — every message the person owns, each row examined for its
   * folder — which on a large mailbox was seconds per folder switch. Queries ordered by date keep the plain join,
   * because for them the date indexes are the right walk.
   */
  from: string;
}

const NOT_BINNED_OR_VIRTUAL = "(f.special_use IS NULL OR f.special_use NOT IN ('trash', 'junk', 'all', 'flagged'))";
const FROM_MESSAGES = 'messages m JOIN folders f ON f.id = m.folder_id';
const FROM_FOLDERS_FIRST = 'folders f CROSS JOIN messages m ON m.folder_id = f.id';

/**
 * Reading the messages of the conversations on one page — by thread id, never by date.
 *
 * Left to itself SQLite walked `idx_messages_user_date`: every message the person owns, in date order, each row
 * examined to see whether its thread is one of the fifty. It does that to get `ORDER BY m.date` free from the
 * index and skip a sort — a trade worth making over a long table, and exactly wrong here, where the answer is
 * two hundred rows found by fifty seeks and the sort is over those two hundred. The cost grew with the mailbox
 * rather than with the page: measured on mailboxes of 2,000 / 8,000 / 20,000 / 44,000 messages, 0.90ms, 2.70ms,
 * 6.90ms, 18.18ms per query, and this runs twice per page. Seeking the thread index instead: 0.42ms, 0.43ms,
 * 0.44ms, 0.45ms — the page costs what the page is. Same rows, same order; `test/listing-plan.test.ts` holds
 * the plan.
 */
const FROM_THREAD_ROWS = 'messages m INDEXED BY idx_messages_thread JOIN folders f ON f.id = m.folder_id';

function buildScope(userId: string, q: MessageListQuery): Scope {
  const clauses = ['m.user_id = ?'];
  const params: (string | number)[] = [userId];
  let binned = false;
  let byFolder = false;

  if (q.view === 'label') {
    if (!q.labelId) throw new HttpError(400, 'labelId is required for view=label');
    const owns = db.prepare('SELECT 1 FROM labels WHERE id = ? AND user_id = ?').get(q.labelId, userId);
    if (!owns) throw new HttpError(404, 'Label not found');
    clauses.push(
      "COALESCE(m.message_id_hash, 'id:' || m.id) IN (SELECT msg_key FROM message_labels WHERE user_id = ? AND label_id = ?)",
      NOT_BINNED_OR_VIRTUAL,
    );
    params.push(userId, q.labelId);
  } else if (q.view === 'folder') {
    if (!q.folderId) throw new HttpError(400, 'folderId is required for view=folder');
    const folder = getFolderRow(userId, q.folderId);
    if (!folder) throw new HttpError(404, 'Folder not found');
    clauses.push('m.folder_id = ?');
    params.push(folder.id);
    binned = folder.special_use === 'trash' || folder.special_use === 'junk';
    byFolder = true;
    if (folder.special_use === 'inbox' && hasSnoozed(userId)) {
      clauses.push(`m.thread_id NOT IN (${SNOOZED_THREADS})`);
      params.push(userId, Date.now());
    }
  } else {
    if (q.view === 'account') {
      if (!q.accountId) throw new HttpError(400, 'accountId is required for view=account');
      const owns = db.prepare('SELECT 1 FROM accounts WHERE id = ? AND user_id = ?').get(q.accountId, userId);
      if (!owns) throw new HttpError(404, 'Account not found');
      // On the folder, not the message: a folder belongs to one account, and this keeps the grouped queries on
      // the covering index.
      clauses.push('f.account_id = ?');
      params.push(q.accountId);
    }
    const mailbox = q.mailbox ?? 'inbox';
    switch (mailbox) {
      case 'inbox':
      case 'sent':
      case 'drafts':
      case 'junk':
      case 'archive':
      case 'trash':
        clauses.push('f.user_id = ?', 'f.special_use = ?');
        params.push(userId, mailbox);
        binned = mailbox === 'junk' || mailbox === 'trash';
        byFolder = true;
        if (mailbox === 'inbox' && hasSnoozed(userId)) {
          clauses.push(`m.thread_id NOT IN (${SNOOZED_THREADS})`);
          params.push(userId, Date.now());
        }
        break;
      case 'snoozed':
        clauses.push(`m.thread_id IN (${SNOOZED_THREADS})`, NOT_BINNED_OR_VIRTUAL);
        params.push(userId, Date.now());
        break;
      case 'flagged':
        clauses.push('m.flagged = 1', NOT_BINNED_OR_VIRTUAL);
        break;
      case 'unread':
        clauses.push('m.seen = 0', "f.special_use = 'inbox'");
        if (hasSnoozed(userId)) {
          clauses.push(`m.thread_id NOT IN (${SNOOZED_THREADS})`);
          params.push(userId, Date.now());
        }
        break;
      case 'all':
        clauses.push(NOT_BINNED_OR_VIRTUAL);
        break;
    }
  }
  if (q.category) {
    clauses.push('m.category = ?');
    params.push(q.category);
  }
  if (q.unreadOnly) clauses.push('m.seen = 0');
  if (q.focus && !q.category) {
    clauses.push(`m.category ${q.focus === 'focused' ? 'IN' : 'NOT IN'} (${FOCUSED_CATEGORIES.map(() => '?').join(', ')})`);
    params.push(...FOCUSED_CATEGORIES);
  }
  return { where: clauses.join(' AND '), params, binned, from: byFolder ? FROM_FOLDERS_FIRST : FROM_MESSAGES };
}

/** One row per conversation in scope, newest first: the page of a threaded list. */
function threadGroupsSql(scope: Scope, having = ''): string {
  return `SELECT m.thread_id AS thread_id, MAX(m.date) AS last_date
       FROM ${scope.from}
       WHERE ${scope.where}
       GROUP BY m.thread_id ${having}
       ORDER BY last_date DESC, m.thread_id DESC
       LIMIT ?`;
}

/** SQLite's plan for the threaded listing of this scope — so a test can insist the rows are never read. */
export function threadListingPlan(userId: string, q: MessageListQuery): string[] {
  const scope = buildScope(userId, q);
  return db
    .prepare<(string | number)[], { detail: string }>(`EXPLAIN QUERY PLAN ${threadGroupsSql(scope)}`)
    .all(...scope.params, 50)
    .map((r) => r.detail);
}

/** …and the plan for reading the messages of those conversations, which must seek threads, not walk dates. */
export function threadRowsPlan(userId: string, q: MessageListQuery, threadIds: string[]): string[] {
  const scope = buildScope(userId, q);
  return db
    .prepare<(string | number)[], { detail: string }>(
      `EXPLAIN QUERY PLAN SELECT ${M_COLUMNS}, f.special_use FROM ${FROM_THREAD_ROWS}
       WHERE ${scope.where} AND m.thread_id IN (${placeholders(threadIds.length)})
       ORDER BY m.date DESC, m.id DESC`,
    )
    .all(...scope.params, ...threadIds)
    .map((r) => r.detail);
}

export function listMessageSummaries(userId: string, q: MessageListQuery): Paginated<MessageSummary> {
  const scope = buildScope(userId, q);
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
  const cursor = decodeCursor<{ d: number; i: string }>(q.cursor);
  let where = scope.where;
  const params = [...scope.params];
  if (cursor && typeof cursor.d === 'number' && typeof cursor.i === 'string') {
    where += ' AND (m.date < ? OR (m.date = ? AND m.id < ?))';
    params.push(cursor.d, cursor.d, cursor.i);
  }
  const rows = db
    .prepare<(string | number)[], SummaryRow>(
      `SELECT ${M_COLUMNS}, f.special_use FROM messages m JOIN folders f ON f.id = m.folder_id WHERE ${where} ORDER BY m.date DESC, m.id DESC LIMIT ?`,
    )
    .all(...params, limit + 1);
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  const labels = labelIdsFor(userId, page);
  const result: Paginated<MessageSummary> = {
    items: attachThreadStates(
      userId,
      page.map((r) => rowToSummary(userId, r, undefined, labels.get(labelKey(r)) ?? NO_LABELS)),
      (m) => m.threadId,
    ),
    nextCursor: rows.length > limit && last ? encodeCursor({ d: last.date, i: last.id }) : null,
  };
  if (!q.cursor) {
    result.total = (db.prepare(`SELECT COUNT(*) AS n FROM ${scope.from} WHERE ${scope.where}`).get(...scope.params) as { n: number }).n;
  }
  return result;
}

function participantsOf(entries: { row: SummaryRow; meta: StoredMeta }[]): Address[] {
  const seen = new Set<string>();
  const out: Address[] = [];
  const add = (a: Address | undefined) => {
    if (!a) return;
    const k = (a.address || a.name).toLowerCase();
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push({ name: a.name, address: a.address });
  };
  for (const e of entries) add(e.meta.from);
  if (entries.every((e) => e.row.is_outgoing)) for (const e of entries) e.meta.to.forEach(add);
  return out.slice(0, 10);
}

export function listThreadSummaries(userId: string, q: MessageListQuery): Paginated<ThreadSummary> {
  const scope = buildScope(userId, q);
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 200);
  const cursor = decodeCursor<{ d: number; t: string }>(q.cursor);
  let having = '';
  /*
   * Pinned conversations sit above the rest, as in Outlook. They are left out of the paged walk and put at the
   * top of the first page, so paging never shows one twice.
   */
  const pinning = hasPinned(userId);
  const mainScope: Scope = pinning
    ? { ...scope, where: `${scope.where} AND m.thread_id NOT IN (${PINNED_THREADS})`, params: [...scope.params, userId] }
    : scope;
  const params: (string | number)[] = [...mainScope.params];
  if (cursor && typeof cursor.d === 'number' && typeof cursor.t === 'string') {
    having = 'HAVING (last_date < ? OR (last_date = ? AND m.thread_id < ?))';
    params.push(cursor.d, cursor.d, cursor.t);
  }
  const groups = db.prepare<(string | number)[], { thread_id: string; last_date: number }>(threadGroupsSql(mainScope, having)).all(...params, limit + 1);
  const pinnedGroups =
    pinning && !q.cursor
      ? db
          .prepare<(string | number)[], { thread_id: string; last_date: number }>(
            threadGroupsSql({ ...scope, where: `${scope.where} AND m.thread_id IN (${PINNED_THREADS})` }),
          )
          .all(...scope.params, userId, 100)
      : [];
  const mainPage = groups.slice(0, limit);
  const page = [...pinnedGroups, ...mainPage];
  const threadIds = page.map((g) => g.thread_id);
  const items: ThreadSummary[] = [];

  if (threadIds.length) {
    const inScope = db
      .prepare<(string | number)[], SummaryRow>(
        `SELECT ${M_COLUMNS}, f.special_use FROM ${FROM_THREAD_ROWS}
         WHERE ${scope.where} AND m.thread_id IN (${placeholders(threadIds.length)})
         ORDER BY m.date DESC, m.id DESC`,
      )
      .all(...scope.params, ...threadIds);
    const whole = db
      .prepare<string[], SummaryRow>(
        `SELECT ${M_COLUMNS}, f.special_use FROM ${FROM_THREAD_ROWS}
         WHERE m.user_id = ? AND m.thread_id IN (${placeholders(threadIds.length)})
         ORDER BY m.date ASC, m.id ASC`,
      )
      .all(userId, ...threadIds);

    // Appended, not rebuilt: grouping by `[...previous, r]` copied the thread's rows again for every row in it.
    const group = (rows: SummaryRow[]) => {
      const byThread = new Map<string, SummaryRow[]>();
      for (const r of rows) {
        const list = byThread.get(r.thread_id);
        if (list) list.push(r);
        else byThread.set(r.thread_id, [r]);
      }
      return byThread;
    };
    const scopeByThread = group(inScope);
    const wholeByThread = group(whole);
    // `whole` is every message of these threads the user owns, so it is a superset of `inScope`: one query
    // here covers the rows, the outlines and the aggregate below.
    const labels = labelIdsFor(userId, whole);
    const labelsOf = (r: SummaryRow) => labels.get(labelKey(r)) ?? NO_LABELS;
    const metaCache = new Map<string, StoredMeta>();
    const metaOf = (r: SummaryRow) => {
      let m = metaCache.get(r.id);
      if (!m) metaCache.set(r.id, (m = decodeMeta(userId, r)));
      return m;
    };

    for (const g of page) {
      const scoped = scopeByThread.get(g.thread_id) ?? [];
      const latest = scoped[0];
      if (!latest) continue;
      const scopedIds = new Set(scoped.map((r) => r.id));
      const candidates = (wholeByThread.get(g.thread_id) ?? []).filter(
        (r) =>
          scopedIds.has(r.id) ||
          (r.special_use !== 'all' && r.special_use !== 'flagged' && (scope.binned || (r.special_use !== 'trash' && r.special_use !== 'junk'))),
      );
      // collapse copies of the same Message-ID (e.g. Starred duplicates), preferring the in-scope copy
      const unique = new Map<string, SummaryRow>();
      for (const r of candidates) {
        const k = r.message_id_hash ?? r.id;
        const existing = unique.get(k);
        if (!existing || (!scopedIds.has(existing.id) && scopedIds.has(r.id))) unique.set(k, r);
      }
      const rows = [...unique.values()];
      const entries = rows.map((row) => ({ row, meta: metaOf(row) }));
      /*
       * The conversation as the reading pane will list it, so a click can draw it at once.
       *
       * Deliberately NOT `rows` above. That set is scoped to the mailbox being viewed and filtered for the
       * list's purposes; `getThreadDetail` applies no scope at all. Building the outline from the list's own
       * set would mean the pane drew one set of messages and then redrew with another — which is worse than
       * the skeleton it replaces. So it runs the DETAIL's rule over the whole, unscoped thread, which is
       * already loaded here and already decoded for `participantsOf`. No extra query, no extra decrypt.
       */
      const detailRows = dedupeThreadRows(wholeByThread.get(g.thread_id) ?? []);
      const outline: ThreadOutlineEntry[] | undefined =
        detailRows.length > OUTLINE_MAX
          ? undefined
          : detailRows.map((r) => ({
              id: r.id,
              accountId: r.account_id,
              folderId: r.folder_id,
              from: metaOf(r).from,
              date: r.date,
              seen: !!r.seen,
              flagged: !!r.flagged,
              isOutgoing: !!r.is_outgoing,
              isDraft: !!r.is_draft,
              isSpam: !!r.is_spam,
              hasAttachments: !!r.has_attachments,
              category: r.category as MailCategory,
              labelIds: [...labelsOf(r)],
            }));
      items.push({
        threadId: g.thread_id,
        latest: rowToSummary(userId, latest, metaOf(latest), labelsOf(latest)),
        messageCount: rows.length,
        unreadCount: rows.filter((r) => !r.seen).length,
        hasAttachments: rows.some((r) => !!r.has_attachments),
        flagged: rows.some((r) => !!r.flagged),
        participants: participantsOf(entries),
        isFollowUp: scoped.some((r) => !!r.is_followup) || rows.length > 1,
        hasOutgoing: rows.some((r) => !!r.is_outgoing),
        accountIds: [...new Set(rows.map((r) => r.account_id))],
        lastDate: g.last_date,
        labelIds: [...new Set(rows.flatMap(labelsOf))],
        outline,
      });
    }
  }

  const last = mainPage[mainPage.length - 1];
  const result: Paginated<ThreadSummary> = {
    items: attachThreadStates(userId, items, (t) => t.threadId),
    nextCursor: groups.length > limit && last ? encodeCursor({ d: last.last_date, t: last.thread_id }) : null,
  };
  if (!q.cursor) {
    result.total = (
      db.prepare(`SELECT COUNT(DISTINCT m.thread_id) AS n FROM ${scope.from} WHERE ${scope.where}`).get(...scope.params) as { n: number }
    ).n;
  }
  return result;
}

/** Folders of the user, ordered by account order then folder tree order. */
export function listOrderedFolders(userId: string, accountId?: string): Folder[] {
  const rows = accountId
    ? db
        .prepare<[string, string], FolderRow>(
          'SELECT f.* FROM folders f JOIN accounts a ON a.id = f.account_id WHERE f.user_id = ? AND f.account_id = ? ORDER BY f.sort_order',
        )
        .all(userId, accountId)
    : db
        .prepare<[string], FolderRow>(
          'SELECT f.* FROM folders f JOIN accounts a ON a.id = f.account_id WHERE f.user_id = ? ORDER BY a.sort_order, a.created_at, f.sort_order',
        )
        .all(userId);
  return rows.map((r) => decodeFolder(userId, r));
}
