/**
 * OWNER: Agent A (mail engine). Keep these exports & signatures — other modules import them.
 */
import crypto from 'node:crypto';
import type { ImapFlow } from 'imapflow';
import type { AccountStatus, ConnectionTestResult, ServerEndpoint } from '@shared/types';
import { db } from '../../db';
import { bus } from '../../lib/bus';
import { HttpError } from '../../lib/http';
import { getAccountWithSecret, listSyncTargets } from '../accounts';
import { testEndpoints } from './clients';
import { ImapPool } from './pool';
import { bumpFlushEpoch, forgetVanished } from './rows';
import { AccountRuntime } from './runtime';
import { forgetLive, statusFor, statusesFor, updateLive } from './status';
import { forgetFolderSnapshots } from './sync';

const runtimes = new Map<string, AccountRuntime>();
const pools = new Map<string, ImapPool>();
const fingerprints = new Map<string, string>();
let started = false;
let subscribed = false;

const key = (userId: string, accountId: string) => `${userId}:${accountId}`;

function fingerprint(userId: string, accountId: string): string | null {
  const a = getAccountWithSecret(userId, accountId);
  if (!a) return null;
  const s = a.secret;
  return crypto
    .createHash('sha256')
    .update(JSON.stringify([s.email, s.imap.host, s.imap.port, s.imap.secure, s.imap.user, s.imap.password, s.smtp.host, s.smtp.port, s.smtp.secure, s.smtp.user, s.smtp.password, a.syncEnabled, a.syncDays]))
    .digest('hex');
}

function getPool(userId: string, accountId: string): ImapPool {
  const k = key(userId, accountId);
  let pool = pools.get(k);
  if (!pool) pools.set(k, (pool = new ImapPool(userId, accountId, 3)));
  return pool;
}

function ensureRuntime(userId: string, accountId: string): AccountRuntime {
  const k = key(userId, accountId);
  let rt = runtimes.get(k);
  if (!rt || rt.isStopped) {
    rt = new AccountRuntime(userId, accountId, () => getPool(userId, accountId));
    runtimes.set(k, rt);
  }
  return rt;
}

async function teardown(userId: string, accountId: string, forget: boolean) {
  const k = key(userId, accountId);
  const rt = runtimes.get(k);
  runtimes.delete(k);
  const pool = pools.get(k);
  pools.delete(k);
  await Promise.all([rt?.stop(), pool?.close()]);
  if (forget) {
    fingerprints.delete(k);
    forgetLive(userId, accountId);
    forgetVanished(accountId);
  }
}

function startAccount(userId: string, accountId: string) {
  const k = key(userId, accountId);
  const fp = fingerprint(userId, accountId);
  if (!fp) return;
  fingerprints.set(k, fp);
  ensureRuntime(userId, accountId).start();
}

function subscribe() {
  if (subscribed) return;
  subscribed = true;
  bus.on('account:created', ({ userId, accountId }) => {
    if (!started) return;
    startAccount(userId, accountId);
  });
  bus.on('account:updated', async ({ userId, accountId }) => {
    if (!started) return;
    const k = key(userId, accountId);
    const fp = fingerprint(userId, accountId);
    if (!fp) return;
    if (fingerprints.get(k) === fp && runtimes.has(k)) {
      updateLive(userId, accountId, {}); // display name / colour changes → republish status
      return;
    }
    await teardown(userId, accountId, false);
    const account = getAccountWithSecret(userId, accountId);
    updateLive(userId, accountId, {
      watcherState: account?.syncEnabled ? 'connecting' : 'disabled',
      lastError: null,
      latencyMs: null,
      smtpState: 'unknown',
      smtpLastError: null,
    });
    startAccount(userId, accountId);
  });
  bus.on('account:removed', async ({ userId, accountId }) => {
    await teardown(userId, accountId, true);
  });
  bus.on('user:deleted', async ({ userId }) => {
    const mine = [...runtimes.values(), ...[...pools.values()]].filter((r) => r.userId === userId).map((r) => r.accountId);
    await Promise.all([...new Set(mine)].map((accountId) => teardown(userId, accountId, true)));
  });
  bus.on('user:status', async ({ userId, disabled }) => {
    if (!started) return;
    if (disabled) {
      const mine = [...runtimes.values(), ...[...pools.values()]].filter((r) => r.userId === userId).map((r) => r.accountId);
      await Promise.all([...new Set(mine)].map((accountId) => teardown(userId, accountId, false)));
      return;
    }
    for (const account of db.prepare<[string], { id: string }>('SELECT id FROM accounts WHERE user_id = ? AND sync_enabled = 1').all(userId)) {
      startAccount(userId, account.id);
    }
  });
  bus.on('data:flushed', ({ userId, scope }) => {
    if (scope !== 'mail' && scope !== 'everything') return;
    // In-flight syncs see the epoch change and abort before writing folder state, then start over.
    bumpFlushEpoch(userId);
    try {
      const folderIds = db.prepare<[string], { id: string }>('SELECT id FROM folders WHERE user_id = ?').all(userId).map((r) => r.id);
      forgetFolderSnapshots(folderIds);
      db.prepare('UPDATE folders SET uid_validity = NULL, uid_next = NULL, highest_modseq = NULL, last_synced_at = NULL WHERE user_id = ?').run(userId);
    } catch (err) {
      console.warn('[mail] resetting folder state after flush failed', (err as Error).message);
    }
    for (const account of db.prepare<[string], { id: string }>('SELECT id FROM accounts WHERE user_id = ?').all(userId)) {
      forgetVanished(account.id);
      const rt = runtimes.get(key(userId, account.id));
      if (rt) rt.requestSync();
    }
  });
}

/** Boot: connect every sync-enabled account, start IDLE watchers + periodic sync. Also subscribe to account:* bus events. */
export async function startMailEngine(): Promise<void> {
  if (started) return;
  started = true;
  subscribe();
  const targets = listSyncTargets();
  // Stagger connections a little so a big instance doesn't hammer servers at boot.
  targets.forEach(({ userId, accountId }, i) => {
    const t = setTimeout(() => startAccount(userId, accountId), Math.min(i * 250, 15_000));
    t.unref();
  });
  if (targets.length) console.log(`[mail] engine starting for ${targets.length} account(s)`);
}

export async function stopMailEngine(): Promise<void> {
  started = false;
  const keys = new Set([...runtimes.values(), ...pools.values()].map((r) => [r.userId, r.accountId] as const).map(([u, a]) => `${u}\n${a}`));
  await Promise.all(
    [...keys].map((k) => {
      const [userId, accountId] = k.split('\n');
      return teardown(userId, accountId, false);
    }),
  );
}

/** Run fn with a connected, authenticated IMAP client for the account (pooled or short-lived; caller must not logout). */
let clientForTests: ((userId: string, accountId: string) => ImapFlow | null) | null = null;

/** Tests hand in a fake connection in place of a pooled one. */
export function setImapClientForTests(provider: typeof clientForTests) {
  clientForTests = provider;
}

export async function withImap<T>(userId: string, accountId: string, fn: (client: ImapFlow) => Promise<T>): Promise<T> {
  if (!getAccountWithSecret(userId, accountId)) throw new HttpError(404, 'Account not found');
  const fake = clientForTests?.(userId, accountId);
  if (fake) return fn(fake);
  return getPool(userId, accountId).use(fn);
}

/** Queue a sync (whole account, or one folder). Resolves when queued, not when finished. */
export async function requestSync(userId: string, accountId: string, opts?: { folderId?: string }): Promise<void> {
  if (!getAccountWithSecret(userId, accountId)) throw new HttpError(404, 'Account not found');
  if (opts?.folderId) {
    const ok = db.prepare('SELECT 1 FROM folders WHERE id = ? AND user_id = ? AND account_id = ?').get(opts.folderId, userId, accountId);
    if (!ok) throw new HttpError(404, 'Folder not found');
  }
  ensureRuntime(userId, accountId).requestSync(opts?.folderId);
}

/** Live status for each of the user's accounts. */
export function getAccountStatuses(userId: string): AccountStatus[] {
  return statusesFor(userId);
}

/** Re-probe IMAP + SMTP for one account right now and return its status. */
export async function checkAccountStatus(userId: string, accountId: string): Promise<AccountStatus> {
  const account = getAccountWithSecret(userId, accountId);
  if (!account) throw new HttpError(404, 'Account not found');
  const rt = ensureRuntime(userId, accountId);
  if (account.syncEnabled && started) {
    fingerprints.set(key(userId, accountId), fingerprint(userId, accountId)!);
    rt.start();
  }
  await rt.checkNow();
  return statusFor(userId, accountId)!;
}

/** Probe IMAP login + SMTP verify without saving anything. */
export async function testConnection(input: {
  imap: ServerEndpoint & { password: string };
  smtp: ServerEndpoint & { password: string };
}): Promise<ConnectionTestResult> {
  return testEndpoints(input);
}
