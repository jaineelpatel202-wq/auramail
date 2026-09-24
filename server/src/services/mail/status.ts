/**
 * OWNER: Agent A — live per-account connection/sync status, published as `status:updated` (throttled ~1/s per account).
 */
import type { Account, AccountStatus, ImapState, SmtpState } from '@shared/types';
import { db } from '../../db';
import { publish } from '../../realtime/hub';
import { getAccount, listAccounts } from '../accounts';

export interface LiveStatus {
  watcherState: ImapState;
  syncing: boolean;
  lastConnectedAt: number | null;
  lastError: string | null;
  latencyMs: number | null;
  idleSupported: boolean;
  lastEventAt: number | null;
  smtpState: SmtpState;
  smtpLastCheckedAt: number | null;
  smtpLastError: string | null;
  smtpLatencyMs: number | null;
  lastSyncAt: number | null;
  nextSyncAt: number | null;
  progress: { done: number; total: number; folder: string; phase?: 'new' | 'older' } | null;
  /** The background walk through the archive is running right now, on its own connection. */
  historyActive: boolean;
}

const live = new Map<string, LiveStatus>();
const publishTimers = new Map<string, NodeJS.Timeout>();
const lastPublished = new Map<string, number>();

const key = (userId: string, accountId: string) => `${userId}:${accountId}`;

function blank(): LiveStatus {
  return {
    watcherState: 'disconnected',
    syncing: false,
    lastConnectedAt: null,
    lastError: null,
    latencyMs: null,
    idleSupported: false,
    lastEventAt: null,
    smtpState: 'unknown',
    smtpLastCheckedAt: null,
    smtpLastError: null,
    smtpLatencyMs: null,
    lastSyncAt: null,
    nextSyncAt: null,
    progress: null,
    historyActive: false,
  };
}

export function getLive(userId: string, accountId: string): LiveStatus {
  const k = key(userId, accountId);
  let s = live.get(k);
  if (!s) live.set(k, (s = blank()));
  return s;
}

export function updateLive(userId: string, accountId: string, patch: Partial<LiveStatus>) {
  Object.assign(getLive(userId, accountId), patch);
  schedulePublish(userId, accountId);
}

export function forgetLive(userId: string, accountId: string) {
  const k = key(userId, accountId);
  live.delete(k);
  const t = publishTimers.get(k);
  if (t) clearTimeout(t);
  publishTimers.delete(k);
  lastPublished.delete(k);
}

function schedulePublish(userId: string, accountId: string) {
  const k = key(userId, accountId);
  if (publishTimers.has(k)) return;
  const since = Date.now() - (lastPublished.get(k) ?? 0);
  const delay = since >= 1000 ? 0 : 1000 - since;
  const timer = setTimeout(() => {
    publishTimers.delete(k);
    lastPublished.set(k, Date.now());
    try {
      const account = getAccount(userId, accountId);
      if (!account) return;
      publish(userId, { type: 'status:updated', status: buildStatus(userId, account, counts(userId).get(accountId)) });
    } catch (err) {
      console.error('[mail] status publish failed', (err as Error).message);
    }
  }, delay);
  timer.unref();
  publishTimers.set(k, timer);
}

interface Counts {
  messages: number;
  folders: number;
  /** synced folders whose history hasn't been walked back to the start of the sync window yet */
  historyPending: number;
}

const blankCounts = (): Counts => ({ messages: 0, folders: 0, historyPending: 0 });

function counts(userId: string): Map<string, Counts> {
  const out = new Map<string, Counts>();
  const upsert = (accountId: string, patch: Partial<Counts>) => {
    const e = out.get(accountId) ?? blankCounts();
    Object.assign(e, patch);
    out.set(accountId, e);
  };
  for (const r of db
    .prepare<[string], { account_id: string; n: number }>('SELECT account_id, COUNT(*) AS n FROM messages WHERE user_id = ? GROUP BY account_id')
    .all(userId)) {
    upsert(r.account_id, { messages: r.n });
  }
  for (const r of db
    .prepare<[string], { account_id: string; n: number }>('SELECT account_id, COUNT(*) AS n FROM folders WHERE user_id = ? GROUP BY account_id')
    .all(userId)) {
    upsert(r.account_id, { folders: r.n });
  }
  // Only folders that have synced at least once can say anything about their history.
  for (const r of db
    .prepare<[string], { account_id: string; n: number }>(
      `SELECT account_id, COUNT(*) AS n FROM folders
       WHERE user_id = ? AND selectable = 1 AND (special_use IS NULL OR special_use <> 'all')
         AND last_synced_at IS NOT NULL AND backfill_done = 0
       GROUP BY account_id`,
    )
    .all(userId)) {
    upsert(r.account_id, { historyPending: r.n });
  }
  return out;
}

function buildStatus(userId: string, account: Account, c: Counts | undefined): AccountStatus {
  const s = live.get(key(userId, account.id)) ?? blank();
  let state: ImapState = s.watcherState;
  if (!account.syncEnabled) state = 'disabled';
  else if (s.syncing && (state === 'connected' || state === 'idle')) state = 'syncing';
  return {
    accountId: account.id,
    email: account.email,
    displayName: account.displayName,
    color: account.color,
    imap: {
      state,
      host: account.imap.host,
      lastConnectedAt: s.lastConnectedAt,
      lastError: s.lastError,
      latencyMs: s.latencyMs,
      idleSupported: s.idleSupported,
      lastEventAt: s.lastEventAt,
    },
    smtp: {
      state: s.smtpState,
      host: account.smtp.host,
      lastCheckedAt: s.smtpLastCheckedAt,
      lastError: s.smtpLastError,
      latencyMs: s.smtpLatencyMs,
    },
    sync: {
      lastSyncAt: s.lastSyncAt ?? account.lastSyncAt,
      nextSyncAt: account.syncEnabled ? s.nextSyncAt : null,
      inProgress: s.syncing,
      progress: s.syncing ? s.progress : null,
      messagesStored: c?.messages ?? 0,
      folderCount: c?.folders ?? 0,
      historyPending: c?.historyPending ?? 0,
      historyRunning: s.historyActive,
    },
  };
}

export function statusesFor(userId: string): AccountStatus[] {
  const c = counts(userId);
  return listAccounts(userId).map((a) => buildStatus(userId, a, c.get(a.id)));
}

export function statusFor(userId: string, accountId: string): AccountStatus | null {
  const account = getAccount(userId, accountId);
  if (!account) return null;
  return buildStatus(userId, account, counts(userId).get(accountId));
}
