/**
 * OWNER: Agent B. Pooled SMTP transports, one per account (rebuilt when credentials/servers change).
 */
import crypto from 'node:crypto';
import { credentialsFor } from '../mail/oauthAuth';
import nodemailer from 'nodemailer';
import { bus } from '../../lib/bus';
import { resolvePublicHost } from '../../lib/netguard';
import type { AccountWithSecret } from '../accounts';

type Transporter = ReturnType<typeof nodemailer.createTransport>;

interface PoolEntry {
  transport: Transporter;
  fingerprint: string;
  lastUsed: number;
}

const pools = new Map<string, PoolEntry>();
const IDLE_CLOSE_MS = 5 * 60_000;

function fingerprintOf(account: AccountWithSecret, address: string, secret: string): string {
  const s = account.secret.smtp;
  return crypto.createHash('sha256').update(JSON.stringify([s.host, address, s.port, s.secure, s.user, secret])).digest('hex');
}

/** Connects to the vetted address of the SMTP host (private addresses refused in production — see lib/netguard). */
export async function getTransport(userId: string, account: AccountWithSecret): Promise<Transporter> {
  const { address } = await resolvePublicHost(account.secret.smtp.host);
  const creds = await credentialsFor(userId, account, 'smtp');
  // A refreshed OAuth token must replace the pooled transport, so it is part of the fingerprint
  const fp = fingerprintOf(account, address, creds.accessToken ?? creds.password);
  const existing = pools.get(account.id);
  if (existing && existing.fingerprint === fp) {
    existing.lastUsed = Date.now();
    return existing.transport;
  }
  if (existing) closeQuietly(existing.transport);
  const s = account.secret.smtp;
  const transport = nodemailer.createTransport({
    pool: true,
    host: address,
    port: s.port,
    secure: s.secure,
    auth: creds.accessToken ? { type: 'OAuth2' as const, user: s.user, accessToken: creds.accessToken } : s.user ? { user: s.user, pass: s.password } : undefined,
    maxConnections: 2,
    maxMessages: 100,
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 120_000,
    dnsTimeout: 15_000,
    name: domainOf(account.email) || undefined,
    tls: { minVersion: 'TLSv1.2', servername: s.host },
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  pools.set(account.id, { transport, fingerprint: fp, lastUsed: Date.now() });
  return transport;
}

function domainOf(email: string) {
  return (email.split('@')[1] ?? '').toLowerCase();
}

function closeQuietly(t: Transporter) {
  try {
    t.close();
  } catch {
    /* ignore */
  }
}

export function closeTransport(accountId: string) {
  const entry = pools.get(accountId);
  if (entry) {
    closeQuietly(entry.transport);
    pools.delete(accountId);
  }
}

let started = false;
export function startTransportJanitor() {
  if (started) return;
  started = true;
  bus.on('account:updated', ({ accountId }) => closeTransport(accountId));
  bus.on('account:removed', ({ accountId }) => closeTransport(accountId));
  setInterval(() => {
    const cutoff = Date.now() - IDLE_CLOSE_MS;
    for (const [id, entry] of pools) if (entry.lastUsed < cutoff) closeTransport(id);
  }, 60_000).unref();
}

/** SMTP/network errors worth retrying (connection problems, 4xx temporary failures). */
export function isTransientError(err: unknown): boolean {
  const e = err as { code?: string; responseCode?: number; message?: string };
  if (typeof e?.responseCode === 'number') return e.responseCode >= 400 && e.responseCode < 500;
  const code = e?.code ?? '';
  if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'EPROTOCOL'].includes(code)) {
    return true;
  }
  return /timeout|timed out|socket hang up|connection closed/i.test(e?.message ?? '');
}
