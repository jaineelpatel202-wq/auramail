/**
 * OWNER: Agent A — small per-account pool of exclusive IMAP worker connections.
 */
import type { ImapFlow } from 'imapflow';
import { credentialsFor, isAuthFailure, markNeedsReconnect } from './oauthAuth';
import { HttpError } from '../../lib/http';
import { getAccountWithSecret } from '../accounts';
import { connectImap, createImapClient, pinEndpoint, safeClose, safeLogout } from './clients';
import { friendlyError } from './util';

/** Keep a signed-in connection warm between uses: a delete or move then skips TLS + LOGIN (often a second or more). */
const IDLE_CLOSE_MS = 10 * 60_000;
/** NOOP on idle connections so servers and NAT routers don't silently drop them (and dead ones are noticed early). */
const KEEPALIVE_MS = 2 * 60_000;
/** A connection idle longer than this is checked with a NOOP before reuse: it may have died quietly (sleep, network change). */
const PROBE_AFTER_MS = 30_000;
const PROBE_TIMEOUT_MS = 3_000;
const WAIT_TIMEOUT_MS = 120_000;

/** True when the server answers a NOOP in time. Never rejects (a late failure is swallowed). */
async function answers(client: ImapFlow): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      client.noop().then(
        () => true,
        () => false,
      ),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), PROBE_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** imapflow's error for a command on a connection that had already closed — nothing reached the server. */
const isDeadConnection = (err: unknown) => (err as { code?: string } | null)?.code === 'NoConnection';

interface Waiter {
  resolve: (c: ImapFlow) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

export class ImapPool {
  private idle: { client: ImapFlow; timer: NodeJS.Timeout; keepalive: NodeJS.Timeout; checkedAt: number }[] = [];
  private busy = new Set<ImapFlow>();
  private waiters: Waiter[] = [];
  private creating = 0;
  private closed = false;

  constructor(
    readonly userId: string,
    readonly accountId: string,
    private readonly max = 2,
  ) {}

  get size() {
    return this.idle.length + this.busy.size + this.creating;
  }

  private async open(): Promise<ImapFlow> {
    const account = getAccountWithSecret(this.userId, this.accountId);
    if (!account) throw new HttpError(404, 'Account not found');
    const ep = await credentialsFor(this.userId, account, 'imap');
    let client: ImapFlow;
    try {
      client = createImapClient(await pinEndpoint(ep), { disableAutoIdle: true });
      await connectImap(client);
    } catch (err) {
      if (isAuthFailure(err) && markNeedsReconnect(this.userId, account, friendlyError(err, ep, 'imap'))) {
        throw new HttpError(400, `${account.email} needs to be reconnected — open Settings → Linked accounts and sign in again.`);
      }
      throw new HttpError(502, `Could not connect to ${account.email}: ${friendlyError(err, ep, 'imap')}`);
    }
    return client;
  }

  async lease(): Promise<ImapFlow> {
    if (this.closed) throw new HttpError(503, 'Account connection is shutting down');
    while (this.idle.length) {
      const entry = this.idle.pop()!;
      clearTimeout(entry.timer);
      clearInterval(entry.keepalive);
      if (!entry.client.usable) {
        safeClose(entry.client);
        continue;
      }
      this.busy.add(entry.client);
      if (Date.now() - entry.checkedAt > PROBE_AFTER_MS && !(await answers(entry.client))) {
        this.busy.delete(entry.client);
        safeClose(entry.client);
        continue;
      }
      if (this.closed) {
        this.release(entry.client);
        throw new HttpError(503, 'Account connection is shutting down');
      }
      return entry.client;
    }
    if (this.busy.size + this.creating < this.max) {
      this.creating++;
      try {
        const client = await this.open();
        if (this.closed) {
          void safeLogout(client);
          throw new HttpError(503, 'Account connection is shutting down');
        }
        this.busy.add(client);
        return client;
      } finally {
        this.creating--;
      }
    }
    return new Promise<ImapFlow>((resolve, reject) => {
      const waiter: Waiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          this.waiters = this.waiters.filter((w) => w !== waiter);
          reject(new HttpError(503, 'Timed out waiting for a free mail server connection'));
        }, WAIT_TIMEOUT_MS),
      };
      this.waiters.push(waiter);
    });
  }

  release(client: ImapFlow) {
    this.busy.delete(client);
    if (this.closed || !client.usable) {
      void safeLogout(client);
      this.serveWaiterWithNewConnection();
      return;
    }
    // Leave no mailbox selected state assumptions for the next user: they must take their own lock.
    const waiter = this.waiters.shift();
    if (waiter) {
      clearTimeout(waiter.timer);
      this.busy.add(client);
      waiter.resolve(client);
      return;
    }
    const drop = () => {
      clearTimeout(timer);
      clearInterval(keepalive);
      this.idle = this.idle.filter((e) => e.client !== client);
    };
    const timer = setTimeout(() => {
      drop();
      void safeLogout(client);
    }, IDLE_CLOSE_MS);
    const discard = () => {
      if (!this.idle.some((e) => e.client === client)) return; // leased meanwhile: its user sees the error
      drop();
      safeClose(client);
    };
    const keepalive = setInterval(() => {
      if (!client.usable) discard();
      else
        client.noop().then(() => {
          entry.checkedAt = Date.now();
        }, discard);
    }, KEEPALIVE_MS);
    timer.unref();
    keepalive.unref();
    const entry = { client, timer, keepalive, checkedAt: Date.now() };
    this.idle.push(entry);
  }

  private serveWaiterWithNewConnection() {
    if (this.closed || !this.waiters.length || this.busy.size + this.creating >= this.max) return;
    const waiter = this.waiters.shift()!;
    clearTimeout(waiter.timer);
    this.creating++;
    this.open()
      .then((client) => {
        this.busy.add(client);
        waiter.resolve(client);
      })
      .catch((err) => waiter.reject(err))
      .finally(() => {
        this.creating--;
      });
  }

  async use<T>(fn: (client: ImapFlow) => Promise<T>): Promise<T> {
    const client = await this.lease();
    try {
      return await fn(client);
    } catch (err) {
      if (this.closed || !isDeadConnection(err)) throw err;
      safeClose(client); // never hand this one out again
    } finally {
      this.release(client);
    }
    // The connection had died quietly before the command left, so nothing reached the server: run once more on a fresh one.
    const fresh = await this.lease();
    try {
      return await fn(fresh);
    } finally {
      this.release(fresh);
    }
  }

  async close() {
    this.closed = true;
    for (const w of this.waiters) {
      clearTimeout(w.timer);
      w.reject(new HttpError(503, 'Account connection closed'));
    }
    this.waiters = [];
    const idle = this.idle;
    this.idle = [];
    await Promise.all(
      idle.map(async (e) => {
        clearTimeout(e.timer);
        clearInterval(e.keepalive);
        await safeLogout(e.client);
      }),
    );
    // busy clients are logged out when released
  }
}
