/**
 * OWNER: Agent A — per-account runtime: IDLE watcher, reconnect/backoff, sync queue, periodic sync, latency & SMTP probes.
 */
import type { ImapFlow } from 'imapflow';
import { db } from '../../db';
import { publish } from '../../realtime/hub';
import { getAccountWithSecret } from '../accounts';
import { getSettings } from '../settings';
import { foldersNeedingHistory, refreshFolderCounts, type FolderRow } from '../store';
import { connectImap, createImapClient, safeClose, safeLogout, verifySmtp, pinEndpoint, type PinnedEndpoint } from './clients';
import { BlockedHostError } from '../../lib/netguard';
import { folderRowByPath } from './folders';
import type { ImapPool } from './pool';
import { getLive, updateLive } from './status';
import { applyPushedFlags, syncAccount } from './sync';
import { SyncAbortedError } from './rows';
import { smtpLane } from '../outbound/lane';
import { friendlyError } from './util';
import { credentialsFor } from './oauthAuth';
import { HttpError } from '../../lib/http';

const LATENCY_INTERVAL_MS = 60_000;
const SMTP_INTERVAL_MS = 10 * 60_000;
const RECONNECT_MAX_MS = 5 * 60_000;
const IDLE_DEBOUNCE_MS = 500;

export class AccountRuntime {
  private watcher: ImapFlow | null = null;
  private stopped = false;
  private started = false;
  private attempt = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private latencyTimer: NodeJS.Timeout | null = null;
  private smtpTimer: NodeJS.Timeout | null = null;
  private debounceTimers = new Map<string, NodeJS.Timeout>();

  private pendingFull = false;
  private pendingFolders = new Set<string>();
  private running: Promise<void> | null = null;
  /** The background walk through the archive, on its own connection so new mail never queues behind it. */
  private history: Promise<void> | null = null;
  private smtpChecking: Promise<void> | null = null;

  constructor(
    readonly userId: string,
    readonly accountId: string,
    private readonly pool: () => ImapPool,
  ) {}

  /* ───────── lifecycle ───────── */

  start() {
    if (this.started || this.stopped) return;
    this.started = true;
    const account = getAccountWithSecret(this.userId, this.accountId);
    if (!account) return;
    if (!account.syncEnabled) {
      updateLive(this.userId, this.accountId, { watcherState: 'disabled', nextSyncAt: null });
      return;
    }
    void this.connectWatcher();
    this.schedulePoll();
    this.latencyTimer = setInterval(() => void this.measureLatency(), LATENCY_INTERVAL_MS);
    this.latencyTimer.unref();
    const smtpKick = setTimeout(() => void this.checkSmtp(), 3_000);
    smtpKick.unref();
    this.smtpTimer = setInterval(() => void this.checkSmtp(), SMTP_INTERVAL_MS);
    this.smtpTimer.unref();
  }

  async stop() {
    this.stopped = true;
    for (const t of [this.reconnectTimer, this.pollTimer]) if (t) clearTimeout(t);
    for (const t of [this.latencyTimer, this.smtpTimer]) if (t) clearInterval(t);
    for (const t of this.debounceTimers.values()) clearTimeout(t);
    this.debounceTimers.clear();
    const w = this.watcher;
    this.watcher = null;
    await safeLogout(w);
  }

  get isStopped() {
    return this.stopped;
  }

  /* ───────── watcher (IDLE on INBOX) ───────── */

  private async connectWatcher() {
    if (this.stopped) return;
    const account = getAccountWithSecret(this.userId, this.accountId);
    if (!account) return;
    updateLive(this.userId, this.accountId, { watcherState: 'connecting' });
    let ep: Awaited<ReturnType<typeof credentialsFor>>;
    let pinned: PinnedEndpoint;
    try {
      ep = await credentialsFor(this.userId, account, 'imap');
      pinned = await pinEndpoint(ep);
    } catch (err) {
      const message = err instanceof HttpError ? err.message : friendlyError(err, account.secret.imap, 'imap');
      updateLive(this.userId, this.accountId, { watcherState: 'error', lastError: message });
      // A blocked host or a revoked sign-in won't fix itself: back off like an authentication failure.
      this.scheduleReconnect(err instanceof BlockedHostError || err instanceof HttpError);
      return;
    }
    if (this.stopped) return;
    const client = createImapClient(pinned, { autoIdleDelay: 1_000, maxIdleTime: 4 * 60_000, missingIdleCommand: 'NOOP' });
    this.watcher = client;

    client.on('exists', (d: { path: string; count: number; prevCount: number }) => {
      if (this.watcher !== client) return;
      updateLive(this.userId, this.accountId, { lastEventAt: Date.now() });
      if (d.count !== d.prevCount) this.debouncedFolderSync(d.path);
    });
    client.on('expunge', (d: { path: string }) => {
      if (this.watcher !== client) return;
      updateLive(this.userId, this.accountId, { lastEventAt: Date.now() });
      this.debouncedFolderSync(d.path);
    });
    client.on('flags', (d: { path: string; uid?: number; flags: Set<string> }) => {
      if (this.watcher !== client) return;
      updateLive(this.userId, this.accountId, { lastEventAt: Date.now() });
      const folder = this.folderByPath(d.path);
      if (folder && d.uid) {
        const changed = applyPushedFlags(folder.id, d.uid, d.flags);
        if (changed) {
          refreshFolderCounts([folder.id]);
          publish(this.userId, { type: 'mail:updated', accountId: this.accountId, folderIds: [folder.id], messageIds: [changed] });
          publish(this.userId, { type: 'folders:updated', accountId: this.accountId });
        }
      } else {
        this.debouncedFolderSync(d.path);
      }
    });
    client.on('close', () => {
      if (this.watcher !== client) return;
      this.watcher = null;
      if (this.stopped) return;
      const live = getLive(this.userId, this.accountId);
      updateLive(this.userId, this.accountId, {
        watcherState: 'disconnected',
        lastError: live.watcherState === 'error' ? live.lastError : 'Connection to the mail server was lost — reconnecting',
      });
      this.scheduleReconnect(false);
    });

    try {
      await connectImap(client);
      if (this.stopped || this.watcher !== client) {
        void safeLogout(client);
        return;
      }
      await client.mailboxOpen('INBOX');
      const idleSupported = client.capabilities.has('IDLE');
      this.attempt = 0;
      updateLive(this.userId, this.accountId, {
        watcherState: idleSupported ? 'idle' : 'connected',
        lastConnectedAt: Date.now(),
        lastError: null,
        idleSupported,
      });
      this.requestSync();
      void this.measureLatency();
    } catch (err) {
      if (this.watcher === client) this.watcher = null;
      safeClose(client);
      if (this.stopped) return;
      const authFailed = !!(err as { authenticationFailed?: boolean }).authenticationFailed;
      updateLive(this.userId, this.accountId, { watcherState: 'error', lastError: friendlyError(err, ep, 'imap') });
      this.scheduleReconnect(authFailed);
    }
  }

  private scheduleReconnect(authFailed: boolean) {
    if (this.stopped || this.reconnectTimer) return;
    const base = Math.min(RECONNECT_MAX_MS, 2_000 * 2 ** this.attempt);
    const delay = Math.max(authFailed ? 60_000 : 0, Math.round(base * (0.8 + Math.random() * 0.4)));
    this.attempt = Math.min(this.attempt + 1, 12);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connectWatcher();
    }, Math.min(delay, RECONNECT_MAX_MS));
    this.reconnectTimer.unref();
  }

  private folderByPath(path: string): FolderRow | undefined {
    return folderRowByPath(this.userId, this.accountId, path) ??
      (path.toUpperCase() === 'INBOX'
        ? db
            .prepare<[string, string], FolderRow>("SELECT * FROM folders WHERE user_id = ? AND account_id = ? AND special_use = 'inbox' LIMIT 1")
            .get(this.userId, this.accountId)
        : undefined);
  }

  private debouncedFolderSync(path: string) {
    const existing = this.debounceTimers.get(path);
    if (existing) clearTimeout(existing);
    const t = setTimeout(() => {
      this.debounceTimers.delete(path);
      const folder = this.folderByPath(path);
      this.requestSync(folder?.id);
    }, IDLE_DEBOUNCE_MS);
    t.unref();
    this.debounceTimers.set(path, t);
  }

  async measureLatency() {
    const w = this.watcher;
    if (!w || !w.usable) return;
    try {
      const t0 = Date.now();
      await w.noop();
      updateLive(this.userId, this.accountId, { latencyMs: Date.now() - t0 });
    } catch {
      /* close handler deals with broken connections */
    }
  }

  async checkSmtp() {
    if (this.smtpChecking) return this.smtpChecking;
    this.smtpChecking = (async () => {
      const account = getAccountWithSecret(this.userId, this.accountId);
      if (!account) return;
      updateLive(this.userId, this.accountId, { smtpState: 'checking' });
      // One conversation per server at a time, and behind any send that is waiting: see outbound/lane.ts.
      const ep = await credentialsFor(this.userId, account, 'smtp').catch(() => account.secret.smtp);
      const res = await smtpLane(ep.host).run(() => verifySmtp(ep), { background: true });
      updateLive(this.userId, this.accountId, {
        smtpState: res.ok ? 'ok' : 'error',
        smtpLastCheckedAt: Date.now(),
        smtpLastError: res.ok ? null : (res.error ?? 'SMTP check failed'),
        smtpLatencyMs: res.ok ? (res.latencyMs ?? null) : null,
      });
    })().finally(() => {
      this.smtpChecking = null;
    });
    return this.smtpChecking;
  }

  /** Re-probe IMAP (reconnecting now if down) and SMTP. */
  async checkNow() {
    const account = getAccountWithSecret(this.userId, this.accountId);
    if (!account) return;
    const imapProbe = async () => {
      if (!account.syncEnabled) return;
      if (this.watcher?.usable) {
        await this.measureLatency();
        return;
      }
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      this.attempt = 0;
      if (!this.watcher) await this.connectWatcher();
    };
    await Promise.all([imapProbe(), this.checkSmtp()]);
  }

  /* ───────── sync queue ───────── */

  requestSync(folderId?: string) {
    if (folderId) this.pendingFolders.add(folderId);
    else this.pendingFull = true;
    this.kick();
  }

  private kick() {
    if (this.running) return;
    this.running = this.drain().finally(() => {
      this.running = null;
      if (!this.stopped && (this.pendingFull || this.pendingFolders.size)) this.kick();
    });
  }

  private async drain() {
    while (!this.stopped && (this.pendingFull || this.pendingFolders.size)) {
      const full = this.pendingFull;
      const folderIds = full ? undefined : [...this.pendingFolders];
      this.pendingFull = false;
      this.pendingFolders.clear();
      updateLive(this.userId, this.accountId, { syncing: true, progress: null });
      try {
        const res = await this.pool().use(
          (client) =>
            syncAccount(this.userId, this.accountId, client, {
              folderIds,
              scope: 'new',
              onProgress: (p) => {
                updateLive(this.userId, this.accountId, { progress: p });
                publish(this.userId, { type: 'sync:progress', accountId: this.accountId, ...p });
              },
            }),
          { background: true },
        );
        for (const id of res.resync) this.pendingFolders.add(id);
        if (full) {
          const live = getLive(this.userId, this.accountId);
          updateLive(this.userId, this.accountId, {
            lastSyncAt: Date.now(),
            ...(live.watcherState === 'idle' || live.watcherState === 'connected' ? { lastError: null } : {}),
          });
        }
      } catch (err) {
        if (err instanceof SyncAbortedError) {
          this.pendingFull = true; // start over against the flushed store
          continue;
        }
        const message = (err as Error).message || 'Sync failed';
        console.warn(`[mail] sync failed for account ${this.accountId}:`, message);
        updateLive(this.userId, this.accountId, { lastError: message });
      } finally {
        updateLive(this.userId, this.accountId, { syncing: false, progress: null });
      }
    }
    // New mail is up to date; the archive can have the spare connection now.
    this.kickHistory();
  }

  /* ───────── history (background) ───────── */

  /**
   * Walk back through the archive, only while nothing newer is waiting. It shares the one background connection
   * with the sync of new mail (the other is kept for what the person is doing), so it checks between slices and
   * between folders, and steps aside the moment new mail is requested.
   */
  private kickHistory() {
    if (this.history || this.stopped) return;
    this.history = this.drainHistory().finally(() => {
      this.history = null;
    });
  }

  private busyWithNewMail() {
    return this.pendingFull || this.pendingFolders.size > 0;
  }

  private async drainHistory() {
    while (!this.stopped) {
      if (this.busyWithNewMail()) return;
      const account = getAccountWithSecret(this.userId, this.accountId);
      if (!account?.syncEnabled) return;
      const folderIds = foldersNeedingHistory(this.userId, this.accountId);
      if (!folderIds.length) return;
      updateLive(this.userId, this.accountId, { historyActive: true });
      try {
        const res = await this.pool().use(
          (client) =>
            syncAccount(this.userId, this.accountId, client, {
              folderIds,
              scope: 'history',
              shouldYield: () => this.busyWithNewMail(),
              onProgress: (p) => {
                updateLive(this.userId, this.accountId, { progress: p });
                publish(this.userId, { type: 'sync:progress', accountId: this.accountId, ...p });
              },
            }),
          { background: true },
        );
        if (!res.resync.length) return; // every folder reached the start of its window
      } catch (err) {
        if (err instanceof SyncAbortedError) continue;
        console.warn(`[mail] history sync for account ${this.accountId}:`, (err as Error).message || err);
        return;
      } finally {
        updateLive(this.userId, this.accountId, { historyActive: false, progress: null });
      }
    }
  }

  private schedulePoll() {
    if (this.stopped) return;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    const minutes = Math.max(1, getSettings(this.userId).sync.pollMinutes || 5);
    const ms = minutes * 60_000;
    updateLive(this.userId, this.accountId, { nextSyncAt: Date.now() + ms });
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      this.requestSync();
      this.schedulePoll();
    }, ms);
    this.pollTimer.unref();
  }

  /** Settings changed (poll interval) — re-arm the timer. */
  reschedule() {
    if (this.started && !this.stopped && getAccountWithSecret(this.userId, this.accountId)?.syncEnabled) this.schedulePoll();
  }
}
