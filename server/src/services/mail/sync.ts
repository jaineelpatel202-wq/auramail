/**
 * OWNER: Agent A — per-folder message synchronisation (UIDVALIDITY, new mail, flags, expunges, filters/spam on ingest).
 */
import type { FetchMessageObject, ImapFlow, MailboxObject } from 'imapflow';
import type { FilterAction, MailCategory, NewMailPreview, SpecialUse, UserSettings } from '@shared/types';
import { db, tx } from '../../db';
import { bus } from '../../lib/bus';
import { publish } from '../../realtime/hub';
import { getAccountWithSecret, markAccountSynced, type AccountWithSecret } from '../accounts';
import { getSettings } from '../settings';
import { classifyIncoming, divertMessage, isDivertedCopy, type Classification } from '../rules';
import {
  decodeFolder,
  hashMessageId,
  insertMessage,
  listFolderRows,
  refreshFolderCounts,
  updateMessageBody,
  type FolderRow,
  type StoredMeta,
} from '../store';
import { ensureSpecialFolder, syncFolders } from './folders';
import { parseHeadersOnly, parseMessageSource, rewriteCidLinks, type ParsedMessage, type StructureNode } from './parse';
import { cacheParsedAttachments, deleteMessageRows, flushEpoch, ownAddresses, priorInfo, rememberVanished, SyncAbortedError } from './rows';
import { pendingFlags, uidPending } from './pending';
import { chunk, mapLimit, toSeqSet } from './util';

/** Attachments kept on disk as a message arrives, so opening one never re-downloads the message. Per message. */
const CACHE_ON_ARRIVAL_BYTES = 8 * 1024 * 1024;
const attachmentBytes = (parsed: ParsedMessage) => parsed.attachments.reduce((n, a) => n + (a.content?.length ?? 0), 0);

export const LARGE_MESSAGE_BYTES = 15 * 1024 * 1024;
const MAX_NEW_PER_FOLDER = 2000;
/** How much history one search-and-fetch round downloads per folder. The time budget below is the real limit. */
const BACKFILL_PER_PASS = 1000;
/** …and how long a folder may keep going before it hands the connection back to new mail and the other folders. */
const BACKFILL_BUDGET_MS = 30_000;
/*
 * How many messages one download-and-store cycle carries.
 *
 * This used to be 100. node:sqlite is synchronous and the whole server shares one connection on one thread, so
 * every message stored blocks the event loop for as long as it takes to encrypt its metadata and body and hash
 * its identifiers — and nothing else, no HTTP request, no other user, runs until the batch is done. Measured
 * against a hosted instance, a trivial endpoint that answers in 130-240ms when nothing is syncing was taking
 * over a second while a sync ran, and the message list two to three seconds.
 *
 * Smaller batches do not make the work smaller; they make each uninterrupted block shorter, and the app stays
 * answerable while a mailbox downloads.
 */
const BATCH_MAX_MESSAGES = 25;

/** Rows per write transaction, with a breath for the event loop between them. See `ingestPlanned`. */
const INSERT_CHUNK = 10;

/** Hand the event loop back so queued requests can run. */
const yieldLoop = () => new Promise<void>((r) => setImmediate(r));
const BATCH_MAX_BYTES = 32 * 1024 * 1024;
/** Messages parsed at once. Parsing is half CPU, half stream I/O, so a few in flight beats one at a time. */
const PARSE_CONCURRENCY = 4;
const DAY = 86_400_000;

export interface SyncProgress {
  done: number;
  total: number;
  folder: string;
  /** 'older' while walking back through history, so the UI can say what the long download is */
  phase?: 'new' | 'older';
}

export interface SyncContext {
  userId: string;
  account: AccountWithSecret;
  client: ImapFlow;
  settings: UserSettings;
  own: Set<string>;
  onProgress?: (p: SyncProgress) => void;
  /** Folders that need another sync pass (e.g. filter moves without UIDPLUS) */
  resync: Set<string>;
  /**
   * 'new' is the foreground pass — expunges, flags and mail that has just arrived, and nothing else.
   * 'history' is the background walk back through the archive. They run on separate connections so that
   * downloading years of old mail can never hold up an email that arrived a second ago.
   */
  scope: 'new' | 'history';
  /** Checked between slices of history: true means new mail is waiting, so stop and give way. */
  shouldYield?: () => boolean;
  /** flush epoch at sync start — if it changes, stop writing */
  epoch: number;
}

function assertNotFlushed(ctx: SyncContext) {
  if (flushEpoch(ctx.userId) !== ctx.epoch) throw new SyncAbortedError();
}

interface LocalRow {
  id: string;
  uid: number;
  seen: number;
  flagged: number;
  answered: number;
  is_draft: number;
  message_id_hash: string | null;
  category: MailCategory;
  is_spam: number;
  spam_score: number;
}

/** In-memory snapshot of the last observed mailbox state, to skip expensive UID SEARCH ALL when nothing changed. */
const lastSeen = new Map<string, { exists: number; uidNext: number; uidValidity: string }>();

/**
 * Folders whose next sync was queued only to carry on downloading history. Their flags were refreshed moments ago,
 * so on an otherwise unchanged mailbox that work is skipped — on a server without CONDSTORE it would otherwise mean
 * re-reading the flags of every message already stored, once per slice of history.
 */
const historyContinuation = new Set<string>();

export function forgetFolderSnapshots(folderIds: string[]) {
  for (const id of folderIds) {
    lastSeen.delete(id);
    historyContinuation.delete(id);
  }
}

const INBOX_LIKE = (special: SpecialUse | null) => special === null || special === 'inbox';

function flagsOf(msg: FetchMessageObject): Set<string> {
  return new Set([...(msg.flags ?? [])].map((f) => f.toLowerCase()));
}

function freshFolder(folderId: string): FolderRow | undefined {
  return db.prepare<[string], FolderRow>('SELECT * FROM folders WHERE id = ?').get(folderId);
}

async function searchUids(client: ImapFlow, query: Parameters<ImapFlow['search']>[0]): Promise<number[]> {
  try {
    const res = await client.search(query, { uid: true });
    if (Array.isArray(res)) return res;
    throw new Error('SEARCH returned no result');
  } catch (err) {
    if (!client.usable) throw err;
    // Some servers reject SEARCH criteria (or SEARCH entirely): fall back to listing every UID.
    const uids: number[] = [];
    for await (const m of client.fetch('1:*', { uid: true }, {})) uids.push(m.uid);
    return uids;
  }
}

/* ───────────────────────── flags ───────────────────────── */

async function refreshFlags(ctx: SyncContext, folder: FolderRow, mb: MailboxObject, local: Map<number, LocalRow>, modseq: string | null): Promise<string[]> {
  if (local.size === 0) return [];
  const { client } = ctx;
  const updates = new Map<number, Set<string>>();
  const condstore = client.enabled.has('CONDSTORE') && !mb.noModseq && !!modseq && !!folder.highest_modseq;
  let full = !condstore;
  if (condstore) {
    if (folder.highest_modseq === modseq) return [];
    try {
      for await (const m of client.fetch('1:*', { uid: true, flags: true }, { uid: true, changedSince: BigInt(folder.highest_modseq!) })) {
        if (m.flags) updates.set(m.uid, flagsOf(m));
      }
    } catch {
      full = true;
    }
  }
  if (full) {
    for (const part of chunk([...local.keys()], 2000)) {
      for await (const m of client.fetch(toSeqSet(part), { uid: true, flags: true }, { uid: true })) {
        if (m.flags) updates.set(m.uid, flagsOf(m));
      }
    }
  }
  const changed: string[] = [];
  const stmt = db.prepare('UPDATE messages SET seen = ?, flagged = ?, answered = ?, is_draft = ? WHERE id = ?');
  tx(() => {
    for (const [uid, flags] of updates) {
      const row = local.get(uid);
      if (!row) continue;
      // A change the person made that has not reached the server yet wins over what the server still says.
      const intent = pendingFlags(row.id);
      const seen = intent?.seen ?? (flags.has('\\seen') ? 1 : 0);
      const flagged = intent?.flagged ?? (flags.has('\\flagged') ? 1 : 0);
      const answered = flags.has('\\answered') ? 1 : 0;
      const draft = flags.has('\\draft') ? 1 : folder.special_use === 'drafts' ? row.is_draft : 0;
      if (seen !== row.seen || flagged !== row.flagged || answered !== row.answered || draft !== row.is_draft) {
        stmt.run(seen, flagged, answered, draft, row.id);
        changed.push(row.id);
      }
    }
  });
  return changed;
}

/* ───────────────────────── ingest ───────────────────────── */

interface Candidate {
  uid: number;
  size: number;
  flags: Set<string>;
  internalDate: number | null;
}

interface Planned {
  cand: Candidate;
  parsed: ParsedMessage;
  isOutgoing: boolean;
  isNewArrival: boolean;
  category: MailCategory;
  isSpam: boolean;
  spamScore: number;
  suppress: boolean;
  addFlags: Set<string>;
  /** Filter "forward" actions to run once the message is stored */
  diverts: { to: string; filterId: string; filterName: string }[];
  target: { kind: 'special'; special: SpecialUse } | { kind: 'folder'; folderId: string } | null;
  date: number;
}

function pickDate(parsedDate: number | null, internal: number | null): number {
  const now = Date.now();
  if (parsedDate && parsedDate > 0 && parsedDate < now + DAY) return parsedDate;
  return internal ?? parsedDate ?? now;
}

async function classify(ctx: SyncContext, folder: FolderRow, parsed: ParsedMessage, isOutgoing: boolean): Promise<Classification> {
  try {
    return await classifyIncoming({
      userId: ctx.userId,
      accountId: ctx.account.id,
      folderId: folder.id,
      specialUse: folder.special_use,
      meta: parsed.meta,
      text: parsed.text,
      html: parsed.body.html,
      isOutgoing,
    });
  } catch (err) {
    console.error('[mail] classifyIncoming failed', (err as Error).message);
    return { category: 'primary', isSpam: false, spamScore: 0, actions: [], matchedFilterIds: [], suppressNotification: false };
  }
}

async function plan(ctx: SyncContext, folder: FolderRow, cand: Candidate, parsed: ParsedMessage, isInitial: boolean): Promise<Planned> {
  const fromAddr = parsed.meta.from.address.toLowerCase();
  const special = folder.special_use;
  const isOutgoing = (!!fromAddr && ctx.own.has(fromAddr)) || special === 'sent' || special === 'drafts';
  const prior = priorInfo(ctx.userId, ctx.account.id, parsed.meta.messageId);
  const p: Planned = {
    cand,
    parsed,
    isOutgoing,
    isNewArrival: !isInitial && !prior && !isOutgoing,
    category: prior?.category ?? 'primary',
    isSpam: special === 'junk' || (prior?.isSpam ?? false),
    spamScore: prior?.spamScore ?? 0,
    suppress: false,
    addFlags: new Set(),
    diverts: [],
    target: null,
    date: pickDate(parsed.date, cand.internalDate),
  };
  if (isOutgoing || prior) return p;

  const cls = await classify(ctx, folder, parsed, isOutgoing);
  p.category = cls.category;
  p.spamScore = cls.spamScore;
  p.isSpam = special === 'junk' || (cls.isSpam && ctx.settings.spam.enabled);
  p.suppress = cls.suppressNotification;

  // Filters & spam moves only run for fresh arrivals in the inbox (never rewrite existing mailboxes on first link).
  if (!p.isNewArrival || special !== 'inbox') return p;
  // Diverts: never re-forward a copy that was itself diverted (prevents loops between mailboxes), never forward junk.
  if (cls.diverts?.length && !isDivertedCopy(parsed.meta.headers)) p.diverts = cls.diverts;
  let trash = false;
  let forcedSpam = false;
  let moveTo: string | null = null;
  for (const action of cls.actions as FilterAction[]) {
    switch (action.type) {
      case 'move':
        if (!moveTo) moveTo = action.folderId;
        break;
      case 'mark_read':
        p.addFlags.add('\\Seen');
        break;
      case 'flag':
        p.addFlags.add('\\Flagged');
        break;
      case 'categorize':
        p.category = action.category;
        break;
      case 'mark_spam':
        forcedSpam = true;
        p.isSpam = true;
        break;
      case 'trash':
        trash = true;
        break;
      case 'no_notify':
        p.suppress = true;
        break;
    }
  }
  if (trash) p.target = { kind: 'special', special: 'trash' };
  else if (p.isSpam && ctx.settings.spam.moveToJunk && (forcedSpam || ctx.settings.spam.enabled)) p.target = { kind: 'special', special: 'junk' };
  else if (moveTo && moveTo !== folder.id) {
    const dest = db
      .prepare<[string, string, string], { id: string }>('SELECT id FROM folders WHERE id = ? AND user_id = ? AND account_id = ? AND selectable = 1')
      .get(moveTo, ctx.userId, ctx.account.id);
    if (dest) p.target = { kind: 'folder', folderId: dest.id };
  }
  return p;
}

async function fetchBatch(userId: string, client: ImapFlow, batch: Candidate[]): Promise<Map<number, ParsedMessage>> {
  const out = new Map<number, ParsedMessage>();
  const small = batch.filter((c) => c.size <= LARGE_MESSAGE_BYTES).map((c) => c.uid);
  const large = batch.filter((c) => c.size > LARGE_MESSAGE_BYTES).map((c) => c.uid);
  if (small.length) {
    const sources: { uid: number; source: Buffer }[] = [];
    for await (const m of client.fetch(toSeqSet(small), { uid: true, source: true }, { uid: true })) {
      if (m.source) sources.push({ uid: m.uid, source: m.source });
    }
    await mapLimit(sources, PARSE_CONCURRENCY, async (s) => {
      try {
        out.set(s.uid, await parseMessageSource(s.source, userId));
      } catch (err) {
        console.warn('[mail] failed to parse message uid', s.uid, (err as Error).message);
      }
    });
  }
  if (large.length) {
    const heads: { uid: number; headers: Buffer; structure?: StructureNode }[] = [];
    for await (const m of client.fetch(toSeqSet(large), { uid: true, headers: true, bodyStructure: true }, { uid: true })) {
      if (m.headers) heads.push({ uid: m.uid, headers: m.headers, structure: m.bodyStructure as StructureNode | undefined });
    }
    await mapLimit(heads, PARSE_CONCURRENCY, async (h) => {
      try {
        out.set(h.uid, await parseHeadersOnly(h.headers, h.structure));
      } catch (err) {
        console.warn('[mail] failed to parse headers uid', h.uid, (err as Error).message);
      }
    });
  }
  return out;
}

interface Arrival {
  preview: NewMailPreview;
}

export interface FolderSyncResult {
  inserted: number;
  changed: string[];
  deleted: string[];
  touchedFolders: Set<string>;
}

export interface BackfillStep {
  /** UIDs to download in this pass, oldest first */
  take: number[];
  /** where the next pass starts looking — always below the cursor it was given, so the walk terminates */
  nextCursor: number;
  /** nothing older is left to fetch in this folder */
  done: boolean;
}

/**
 * Choose the next slice of history: the newest UIDs still below the cursor that aren't already stored. Pure, so the
 * rule that makes the walk finish — the cursor only ever moves down — can be checked without a mail server.
 */
export function planBackfill(found: number[], cursor: number, have: { has(uid: number): boolean }, limit = BACKFILL_PER_PASS): BackfillStep {
  const older = [...new Set(found)].filter((u) => u > 0 && u < cursor && !have.has(u)).sort((a, b) => a - b);
  const take = older.slice(-limit);
  return { take, nextCursor: take.length ? take[0] : 1, done: older.length <= take.length };
}

/** Start of the sync window as an epoch, or null when the account is set to download everything. */
function windowStart(ctx: SyncContext): number | null {
  const days = ctx.account.syncDays;
  return days > 0 ? Date.now() - days * DAY : null;
}

function lowestLocalUid(rows: LocalRow[]): number | undefined {
  let min: number | undefined;
  for (const r of rows) if (min === undefined || r.uid < min) min = r.uid;
  return min;
}

/** Smallest of whichever values are actually numbers. */
function lowest(...values: (number | null | undefined)[]): number | undefined {
  let min: number | undefined;
  for (const v of values) if (typeof v === 'number' && (min === undefined || v < min)) min = v;
  return min;
}

interface IngestOutcome {
  /** a message older than the sync window turned up, so there is no point walking further back */
  stoppedAtWindow: boolean;
}

/**
 * Download, classify and store a set of UIDs from one folder, in batches sized by message bytes. Used both for mail
 * that has just arrived and for the walk back through history, which is the same work in the other direction.
 */
async function ingestUids(
  ctx: SyncContext,
  folder: FolderRow,
  uids: number[],
  isInitial: boolean,
  result: FolderSyncResult,
  arrivals: Map<string, Arrival[]>,
  folderName: string,
  phase: 'new' | 'older',
  notBefore?: number | null,
): Promise<IngestOutcome> {
  const { client, userId } = ctx;
  const accountId = ctx.account.id;
  let candidates: Candidate[] = [];
  for (const part of chunk(uids, 1000)) {
    for await (const m of client.fetch(toSeqSet(part), { uid: true, flags: true, size: true, internalDate: true }, { uid: true })) {
      const internal = m.internalDate ? new Date(m.internalDate).getTime() : null;
      candidates.push({ uid: m.uid, size: m.size ?? 0, flags: flagsOf(m), internalDate: Number.isFinite(internal) ? internal : null });
    }
  }
  // Some servers can't SEARCH by date and hand back the whole mailbox; drop anything outside the window here.
  let stoppedAtWindow = false;
  if (notBefore != null) {
    const inside = candidates.filter((c) => c.internalDate == null || c.internalDate >= notBefore);
    stoppedAtWindow = inside.length < candidates.length;
    candidates = inside;
  }
  if (!candidates.length) return { stoppedAtWindow };
  candidates.sort((a, b) => a.uid - b.uid);
  // History is not news: mail pulled from the archive must never set off notifications or a "new mail" toast.
  const bulk = isInitial || phase === 'older';

  const batches: Candidate[][] = [];
  let cur: Candidate[] = [];
  let bytes = 0;
  for (const c of candidates) {
    const weight = c.size > LARGE_MESSAGE_BYTES ? 4096 : c.size;
    if (cur.length && (cur.length >= BATCH_MAX_MESSAGES || bytes + weight > BATCH_MAX_BYTES)) {
      batches.push(cur);
      cur = [];
      bytes = 0;
    }
    cur.push(c);
    bytes += weight;
  }
  if (cur.length) batches.push(cur);

  let done = 0;
  let lastPublish = Date.now();
  ctx.onProgress?.({ done, total: candidates.length, folder: folderName, phase });
  // Ask the server for the next batch before storing this one. Downloading and storing used to take turns, each
  // sitting idle while the other worked, which is much of why a first sync felt so slow.
  let inFlight: Promise<Map<number, ParsedMessage>> | null = batches.length ? fetchBatch(userId, client, batches[0]) : null;
  try {
    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i];
      assertNotFlushed(ctx);
      const parsedByUid = await inFlight!;
      inFlight = i + 1 < batches.length ? fetchBatch(userId, client, batches[i + 1]) : null;
      const planned: Planned[] = [];
      for (const cand of batch) {
        const parsed = parsedByUid.get(cand.uid);
        if (!parsed) continue;
        planned.push(await plan(ctx, folder, cand, parsed, bulk));
      }
      assertNotFlushed(ctx);
      await ingestPlanned(ctx, folder, planned, result, arrivals);
      done += batch.length;
      ctx.onProgress?.({ done, total: candidates.length, folder: folderName, phase });
      if (result.inserted && Date.now() - lastPublish > 2_000) {
        // Long (initial and history) syncs: let lists fill in progressively.
        lastPublish = Date.now();
        refreshFolderCounts([...result.touchedFolders]);
        publish(userId, { type: 'mail:updated', accountId, folderIds: [...result.touchedFolders] });
        publish(userId, { type: 'folders:updated', accountId });
      }
    }
  } finally {
    // Never leave a prefetch dangling: on an error its rejection would surface with nobody waiting for it.
    if (inFlight) await inFlight.catch(() => undefined);
  }
  return { stoppedAtWindow };
}

/**
 * Sync one folder. Caller provides an exclusive client. Safe to call repeatedly.
 */
export async function syncFolderMessages(ctx: SyncContext, folderId: string): Promise<FolderSyncResult> {
  const { client, userId } = ctx;
  const accountId = ctx.account.id;
  const result: FolderSyncResult = { inserted: 0, changed: [], deleted: [], touchedFolders: new Set([folderId]) };
  let folder = freshFolder(folderId);
  if (!folder || !folder.selectable || folder.special_use === 'all') return result;
  const decoded = decodeFolder(userId, folder);
  // A pooled connection may still have this mailbox selected from an earlier run; its cached
  // EXISTS/UIDNEXT/HIGHESTMODSEQ would be stale, so force a fresh SELECT in that case.
  const current = client.mailbox as MailboxObject | false;
  const wasSelected = !!current && current.path === decoded.path;
  const lock = await client.getMailboxLock(decoded.path, { description: 'auramail sync' });
  const arrivals = new Map<string, Arrival[]>();
  try {
    if (wasSelected) await client.mailboxOpen(decoded.path);
    const mb = client.mailbox as MailboxObject;
    const uidValidity = mb.uidValidity.toString();
    const uidNext = mb.uidNext;
    const modseq = mb.highestModseq != null ? mb.highestModseq.toString() : null;

    if (folder.uid_validity && folder.uid_validity !== uidValidity) {
      const ids = db.prepare<[string], { id: string }>('SELECT id FROM messages WHERE folder_id = ?').all(folder.id).map((r) => r.id);
      deleteMessageRows(userId, ids);
      result.deleted.push(...ids);
      db.prepare('UPDATE folders SET uid_validity = ?, uid_next = NULL, highest_modseq = NULL, last_synced_at = NULL WHERE id = ?').run(uidValidity, folder.id);
      lastSeen.delete(folder.id);
      folder = freshFolder(folder.id)!;
    }
    // `folder` is a reassignable binding, so a closure cannot keep its narrowing; the id never moves.
    const fid = folder.id;
    const isInitial = folder.last_synced_at == null;

    const localRows = db
      .prepare<[string], LocalRow>(
        'SELECT id, uid, seen, flagged, answered, is_draft, message_id_hash, category, is_spam, spam_score FROM messages WHERE folder_id = ? AND uid IS NOT NULL',
      )
      .all(folder.id);
    const local = new Map(localRows.map((r) => [r.uid, r]));

    // 1) expunges
    const prev = lastSeen.get(folder.id);
    const unchanged = !!prev && prev.exists === mb.exists && prev.uidNext === uidNext && prev.uidValidity === uidValidity;
    const foreground = ctx.scope === 'new';
    let serverUids: number[] | null = null;
    if (foreground && !unchanged) {
      serverUids = mb.exists === 0 ? [] : await searchUids(client, { all: true });
      const present = new Set(serverUids);
      const gone = localRows.filter((r) => !present.has(r.uid));
      if (gone.length) {
        rememberVanished(accountId, gone);
        deleteMessageRows(
          userId,
          gone.map((r) => r.id),
        );
        for (const r of gone) local.delete(r.uid);
        result.deleted.push(...gone.map((r) => r.id));
      }
    }

    // 2) flags of known messages
    const continuingHistory = historyContinuation.delete(folder.id);
    if (foreground && !(continuingHistory && unchanged)) result.changed.push(...(await refreshFlags(ctx, folder, mb, local, modseq)));

    // 3) new messages
    const windowFrom = windowStart(ctx);
    let newUids: number[] = [];
    if (foreground && mb.exists > 0) {
      if (isInitial || folder.uid_next == null) {
        const criteria = windowFrom == null ? { all: true } : { since: new Date(windowFrom) };
        // A UID on its way out of this folder (a move or delete not yet on the server) is not new mail.
        newUids = (await searchUids(client, criteria)).filter((u) => !local.has(u) && !uidPending(fid, u));
      } else if (!unchanged) {
        const from = folder.uid_next;
        newUids = (serverUids ?? (await searchUids(client, { uid: `${from}:*` }))).filter((u) => u >= from && !local.has(u) && !uidPending(fid, u));
      }
    }
    // Take the newest first; anything left over is picked up below, walking backwards.
    newUids = [...new Set(newUids)].sort((a, b) => a - b).slice(-MAX_NEW_PER_FOLDER);
    if (newUids.length) await ingestUids(ctx, folder, newUids, isInitial, result, arrivals, decoded.name, 'new');

    // 4) older mail — walk back towards the start of the sync window, a slice per pass.
    // The first sync only reaches as far as one SEARCH and MAX_NEW_PER_FOLDER allow, so without this the rest of a
    // large mailbox would never arrive: uid_next moves past it and later syncs only ever look forwards.
    let cursor = lowest(folder.backfill_uid, lowestLocalUid(localRows), newUids[0]) ?? uidNext;
    let backfillDone = !!folder.backfill_done || mb.exists === 0;
    const deadline = Date.now() + BACKFILL_BUDGET_MS;
    while (!backfillDone && !foreground) {
      if (cursor <= 1) {
        backfillDone = true;
        break;
      }
      assertNotFlushed(ctx);
      const range = `1:${cursor - 1}`;
      const criteria = windowFrom == null ? { uid: range } : { uid: range, since: new Date(windowFrom) };
      const step = planBackfill(await searchUids(client, criteria), cursor, { has: (u) => local.has(u) || uidPending(fid, u) });
      const ranPastWindow = step.take.length
        ? (await ingestUids(ctx, folder, step.take, isInitial, result, arrivals, decoded.name, 'older', windowFrom)).stoppedAtWindow
        : false;
      cursor = step.nextCursor;
      // Done when nothing older is left, or when this slice ran off the end of the sync window.
      backfillDone = step.done || ranPastWindow;
      // Give way the moment new mail is waiting, and hand the connection back periodically regardless so the
      // other folders get a turn.
      if (!backfillDone && (ctx.shouldYield?.() || Date.now() >= deadline)) {
        historyContinuation.add(folder.id);
        ctx.resync.add(folder.id);
        break;
      }
    }

    assertNotFlushed(ctx);
    if (foreground) {
      db.prepare('UPDATE folders SET uid_validity = ?, uid_next = ?, highest_modseq = ?, last_synced_at = ? WHERE id = ?').run(
        uidValidity,
        Math.max(uidNext, folder.uid_next ?? 0),
        modseq,
        Date.now(),
        folder.id,
      );
    } else {
      // A history pass owns only the walk cursor; it must not move uid_next or claim the folder was just synced.
      db.prepare('UPDATE folders SET backfill_uid = ?, backfill_done = ? WHERE id = ?').run(cursor, backfillDone ? 1 : 0, folder.id);
    }
    if (foreground) {
      // Only a foreground pass may record "nothing has changed since". A history pass sees the same mailbox but
      // has not looked for new mail or expunges, so recording it here would let the next foreground pass skip
      // both — and an email that arrived in between would never be fetched.
      const after = client.mailbox as MailboxObject | false;
      lastSeen.set(folder.id, { exists: after ? after.exists : mb.exists, uidNext, uidValidity });
    }
  } finally {
    lock.release();
    // Publish whatever was stored even if the folder sync failed part-way (connection drop, flush…).
    if (result.inserted || result.changed.length || result.deleted.length) {
      try {
        refreshFolderCounts([...result.touchedFolders]);
      } catch {
        /* folder rows may have been flushed */
      }
      publish(userId, {
        type: 'mail:updated',
        accountId,
        folderIds: [...result.touchedFolders],
        ...(result.inserted === 0 && result.changed.length + result.deleted.length <= 200 ? { messageIds: [...result.changed, ...result.deleted] } : {}),
      });
      publish(userId, { type: 'folders:updated', accountId });
    }
    for (const [fid, list] of arrivals) {
      if (!list.length) continue;
      bus.emit('mail:arrived', { userId, accountId, folderId: fid, messageIds: list.map((a) => a.preview.messageId) });
      publish(userId, { type: 'mail:new', accountId, folderId: fid, messages: list.map((a) => a.preview) });
    }
  }
  return result;
}

async function ingestPlanned(ctx: SyncContext, folder: FolderRow, planned: Planned[], result: FolderSyncResult, arrivals: Map<string, Arrival[]>) {
  const { client, userId } = ctx;
  const accountId = ctx.account.id;

  // Server-side filter effects: flags first (on the source mailbox), then moves.
  const byFlags = new Map<string, number[]>();
  for (const p of planned) {
    const missing = [...p.addFlags].filter((f) => !p.cand.flags.has(f.toLowerCase()));
    if (!missing.length) continue;
    const k = missing.sort().join(' ');
    byFlags.set(k, [...(byFlags.get(k) ?? []), p.cand.uid]);
  }
  for (const [k, uids] of byFlags) {
    try {
      await client.messageFlagsAdd(toSeqSet(uids), k.split(' '), { uid: true });
      for (const p of planned) if (uids.includes(p.cand.uid)) for (const f of k.split(' ')) p.cand.flags.add(f.toLowerCase());
    } catch (err) {
      console.warn('[mail] filter flag update failed', (err as Error).message);
    }
  }

  const finalLocation = new Map<Planned, { folder: FolderRow; uid: number | null } | 'skip'>();
  const byTarget = new Map<string, { row: FolderRow; items: Planned[] }>();
  for (const p of planned) {
    if (!p.target) continue;
    let row: FolderRow | null | undefined = null;
    try {
      row =
        p.target.kind === 'special'
          ? await ensureSpecialFolder(userId, accountId, p.target.special, client)
          : db.prepare<[string], FolderRow>('SELECT * FROM folders WHERE id = ?').get(p.target.folderId);
    } catch (err) {
      console.warn('[mail] could not resolve filter target folder', (err as Error).message);
    }
    if (!row || row.id === folder.id || !row.selectable) continue;
    const entry = byTarget.get(row.id) ?? { row, items: [] };
    entry.items.push(p);
    byTarget.set(row.id, entry);
  }
  for (const { row, items } of byTarget.values()) {
    const path = decodeFolder(userId, row).path;
    try {
      const res = await client.messageMove(toSeqSet(items.map((i) => i.cand.uid)), path, { uid: true });
      if (!res) throw new Error('MOVE rejected by server');
      for (const i of items) {
        const newUid = res.uidMap?.get(i.cand.uid);
        if (newUid) finalLocation.set(i, { folder: row, uid: newUid });
        else finalLocation.set(i, 'skip');
      }
      if (items.some((i) => finalLocation.get(i) === 'skip')) ctx.resync.add(row.id);
      result.touchedFolders.add(row.id);
    } catch (err) {
      console.warn('[mail] filter move failed', (err as Error).message);
    }
  }

  planned.sort((a, b) => a.date - b.date);
  // One transaction for the whole batch. Stored a message at a time, SQLite takes and releases the write lock for
  // every single row; in a batch it does that once. Anything with an effect outside the database is deferred until
  // the rows are actually committed, so a listener can never read a row that is about to roll back.
  const afterCommit: (() => void)[] = [];
  const slices = chunk(planned, INSERT_CHUNK);
  for (let si = 0; si < slices.length; si++) {
    tx(() => {
      for (const p of slices[si]) {
        const loc = finalLocation.get(p);
        if (loc === 'skip') continue;
        const target = loc ?? { folder, uid: p.cand.uid };
        const meta: StoredMeta = p.parsed.meta;

        // Merge with a locally stored copy that has no UID yet (appendAndStore without UIDPLUS / skipServerAppend)
        if (meta.messageId && target.uid != null) {
          const pending = db
            .prepare<[string, string, string], { id: string }>('SELECT id FROM messages WHERE user_id = ? AND folder_id = ? AND uid IS NULL AND message_id_hash = ? LIMIT 1')
            .get(userId, target.folder.id, hashMessageId(userId, meta.messageId));
          if (pending) {
            db.prepare('UPDATE messages SET uid = ?, seen = ?, flagged = ?, answered = ? WHERE id = ?').run(
              target.uid,
              p.cand.flags.has('\\seen') ? 1 : 0,
              p.cand.flags.has('\\flagged') ? 1 : 0,
              p.cand.flags.has('\\answered') ? 1 : 0,
              pending.id,
            );
            result.changed.push(pending.id);
            continue;
          }
        }

        const targetSpecial = target.folder.special_use;
        let ins: ReturnType<typeof insertMessage>;
        try {
          ins = insertMessage(userId, {
            accountId,
            folderId: target.folder.id,
            uid: target.uid,
            date: p.date,
            size: p.cand.size,
            seen: p.cand.flags.has('\\seen'),
            flagged: p.cand.flags.has('\\flagged'),
            answered: p.cand.flags.has('\\answered'),
            isDraft: p.cand.flags.has('\\draft') || targetSpecial === 'drafts',
            isOutgoing: p.isOutgoing,
            isSpam: p.isSpam || targetSpecial === 'junk',
            spamScore: p.spamScore,
            category: p.category,
            isEncrypted: p.parsed.isEncrypted,
            meta,
            body: p.parsed.body.html || p.parsed.body.text ? p.parsed.body : p.cand.size > LARGE_MESSAGE_BYTES ? null : p.parsed.body,
          });
        } catch (err) {
          console.warn('[mail] insert failed', (err as Error).message);
          continue;
        }
        if (!ins.inserted) continue;
        result.inserted++;
        result.touchedFolders.add(target.folder.id);
        if (p.parsed.body.html && /cid:/i.test(p.parsed.body.html)) {
          const html = rewriteCidLinks(p.parsed.body.html, ins.id, meta.attachments);
          if (html !== p.parsed.body.html) updateMessageBody(userId, ins.id, { ...p.parsed.body, html });
        }
        const stored = ins;
        afterCommit.push(() => {
          // The attachment bytes are in the download that just happened. Keeping them means the first click on a
          // PDF reads a file instead of downloading the whole message again from a server that allows two
          // connections and answers in half a second. Big ones are left to be fetched on demand: 9MB nobody opens
          // is disk spent on a guess.
          if (p.parsed.attachments.length && attachmentBytes(p.parsed) <= CACHE_ON_ARRIVAL_BYTES) cacheParsedAttachments(userId, stored.id, p.parsed);
          if (p.diverts.length && !p.isSpam && targetSpecial !== 'junk' && targetSpecial !== 'trash') {
            for (const d of p.diverts) {
              void divertMessage(userId, stored.id, d.to, { id: d.filterId, name: d.filterName });
            }
          }
          bus.emit('message:stored', {
            userId,
            accountId,
            folderId: target.folder.id,
            messageId: stored.id,
            specialUse: targetSpecial,
            isOutgoing: p.isOutgoing,
            isNewArrival: p.isNewArrival,
            category: p.category,
            isSpam: p.isSpam || targetSpecial === 'junk',
            suppressNotification: p.suppress,
          });
        });
        if (p.isNewArrival && !p.isSpam && !p.suppress && INBOX_LIKE(targetSpecial)) {
          const list = arrivals.get(target.folder.id) ?? [];
          list.push({
            preview: {
              messageId: ins.id,
              threadId: ins.threadId,
              accountId,
              folderId: target.folder.id,
              from: meta.from,
              subject: meta.subject,
              snippet: meta.snippet,
              date: p.date,
              isFollowUp: ins.isFollowUp,
            },
          });
          arrivals.set(target.folder.id, list);
        }
      }
    });
    // Between transactions, not inside one: a request that arrived while the last ten rows were being written
    // gets served here rather than waiting for the whole batch.
    if (si + 1 < slices.length) await yieldLoop();
  }
  for (const fn of afterCommit) fn();
}

/* ───────────────────────── account ───────────────────────── */

const FOLDER_PRIORITY: Partial<Record<SpecialUse, number>> = { inbox: 0, sent: 1, drafts: 2, archive: 3 };

export interface AccountSyncOptions {
  folderIds?: string[];
  onProgress?: (p: SyncProgress) => void;
  /** 'new' (the default) is the foreground pass; 'history' only walks back through the archive. */
  scope?: 'new' | 'history';
  /** For a history pass: true when new mail is waiting and the walk should stop between slices. */
  shouldYield?: () => boolean;
}

export interface AccountSyncResult {
  full: boolean;
  resync: string[];
  errors: string[];
}

/** Full account sync (folders + every selectable folder) or a targeted folder sync. */
export async function syncAccount(userId: string, accountId: string, client: ImapFlow, opts: AccountSyncOptions = {}): Promise<AccountSyncResult> {
  const account = getAccountWithSecret(userId, accountId);
  if (!account) return { full: false, resync: [], errors: [] };
  const ctx: SyncContext = {
    userId,
    account,
    client,
    settings: getSettings(userId),
    own: ownAddresses(userId),
    onProgress: opts.onProgress,
    resync: new Set(),
    scope: opts.scope ?? 'new',
    ...(opts.shouldYield ? { shouldYield: opts.shouldYield } : {}),
    epoch: flushEpoch(userId),
  };
  let targets = opts.folderIds?.length ? opts.folderIds : null;
  const haveFolders = listFolderRows(userId, accountId).length > 0;
  // Discovering folders is foreground work; a history pass takes the list as it finds it.
  if ((!targets || !haveFolders) && ctx.scope === 'new') {
    await syncFolders(userId, accountId, client);
    targets = null;
  }
  let folders = listFolderRows(userId, accountId).filter((f) => f.selectable && f.special_use !== 'all');
  if (targets) folders = folders.filter((f) => targets!.includes(f.id));
  folders.sort((a, b) => (FOLDER_PRIORITY[a.special_use ?? 'flagged'] ?? 9) - (FOLDER_PRIORITY[b.special_use ?? 'flagged'] ?? 9) || a.sort_order - b.sort_order);

  const errors: string[] = [];
  for (const f of folders) {
    // History shares its one connection with the sync of new mail now, so it steps aside between folders too,
    // not only between slices of one folder: the folders it has not reached stay on its list for next time.
    if (ctx.scope === 'history' && ctx.shouldYield?.()) {
      ctx.resync.add(f.id);
      continue;
    }
    try {
      await syncFolderMessages(ctx, f.id);
    } catch (err) {
      const e = err as Error & { mailboxMissing?: boolean };
      if (err instanceof SyncAbortedError || flushEpoch(userId) !== ctx.epoch) throw new SyncAbortedError();
      if (!client.usable) throw err;
      if (e.mailboxMissing) {
        // Folder disappeared between LIST and SELECT — reconcile the folder list.
        await syncFolders(userId, accountId, client).catch(() => {});
        continue;
      }
      console.warn(`[mail] sync of folder ${f.id} failed:`, e.message);
      errors.push(e.message);
    }
  }
  assertNotFlushed(ctx);
  if (!targets) markAccountSynced(accountId);
  return { full: !targets, resync: [...ctx.resync], errors };
}

/** Apply an IDLE FLAGS push for one UID in a folder. Returns the message id when something changed. */
export function applyPushedFlags(folderId: string, uid: number, flags: Set<string>): string | null {
  const row = db
    .prepare<[string, number], { id: string; seen: number; flagged: number; answered: number }>('SELECT id, seen, flagged, answered FROM messages WHERE folder_id = ? AND uid = ?')
    .get(folderId, uid);
  if (!row) return null;
  const lower = new Set([...flags].map((f) => f.toLowerCase()));
  // A change the person made that has not reached the server yet wins over what the server pushes.
  const intent = pendingFlags(row.id);
  const seen = intent?.seen ?? (lower.has('\\seen') ? 1 : 0);
  const flagged = intent?.flagged ?? (lower.has('\\flagged') ? 1 : 0);
  const answered = lower.has('\\answered') ? 1 : 0;
  if (seen === row.seen && flagged === row.flagged && answered === row.answered) return null;
  db.prepare('UPDATE messages SET seen = ?, flagged = ?, answered = ? WHERE id = ?').run(seen, flagged, answered, row.id);
  return row.id;
}
