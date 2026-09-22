/**
 * OWNER: Agent A — IMAP/SMTP client factories, connection probes.
 */
import { ImapFlow, type ImapFlowOptions } from 'imapflow';
import nodemailer from 'nodemailer';
import type { ConnectionTestResult, ServerEndpoint } from '@shared/types';
import { resolvePublicHost } from '../../lib/netguard';
import { friendlyError, withTimeout } from './util';

/** Password auth, or (for mailboxes signed in with Google/Microsoft) an OAuth access token used over XOAUTH2. */
export type EndpointWithPassword = ServerEndpoint & { password: string; accessToken?: string };
/** An endpoint whose host was resolved and vetted: connect to `host` (an address), verify TLS against `servername`. */
export type PinnedEndpoint = EndpointWithPassword & { servername?: string };

export const CONNECT_TIMEOUT_MS = 20_000;

/** Resolve the server host and refuse private/internal addresses in production (see lib/netguard). */
export async function pinEndpoint(ep: EndpointWithPassword): Promise<PinnedEndpoint> {
  const { address, servername } = await resolvePublicHost(ep.host);
  return { ...ep, host: address, servername: servername || undefined };
}

export function createImapClient(ep: PinnedEndpoint, extra: Partial<ImapFlowOptions> = {}): ImapFlow {
  const client = new ImapFlow({
    host: ep.host,
    ...(ep.servername ? { servername: ep.servername } : {}),
    port: ep.port,
    secure: ep.secure,
    auth: ep.accessToken ? { user: ep.user, accessToken: ep.accessToken } : { user: ep.user, pass: ep.password },
    logger: false,
    clientInfo: { name: 'AuraMail', version: '1.0' },
    connectionTimeout: CONNECT_TIMEOUT_MS,
    greetingTimeout: 15_000,
    socketTimeout: 5 * 60_000,
    ...extra,
  });
  // ImapFlow emits 'error' events; without a listener Node would crash the process.
  client.on('error', () => {});
  return client;
}

/** Connect + authenticate with a hard deadline. Closes the client on failure. */
export async function connectImap(client: ImapFlow, timeoutMs = CONNECT_TIMEOUT_MS): Promise<void> {
  try {
    await withTimeout(client.connect(), timeoutMs, 'Connection timed out', () => client.close());
  } catch (err) {
    safeClose(client);
    throw err;
  }
}

export function safeClose(client: ImapFlow | null | undefined) {
  if (!client) return;
  try {
    client.close();
  } catch {
    /* ignore */
  }
}

export async function safeLogout(client: ImapFlow | null | undefined) {
  if (!client) return;
  try {
    if (client.usable) await withTimeout(client.logout(), 5_000, 'logout timeout');
  } catch {
    /* ignore */
  } finally {
    safeClose(client);
  }
}

export function createSmtpTransport(ep: PinnedEndpoint, timeoutMs = 15_000) {
  return nodemailer.createTransport({
    host: ep.host,
    port: ep.port,
    secure: ep.secure,
    auth: ep.accessToken ? { type: 'OAuth2' as const, user: ep.user, accessToken: ep.accessToken } : { user: ep.user, pass: ep.password },
    ...(ep.servername ? { tls: { servername: ep.servername } } : {}),
    connectionTimeout: timeoutMs,
    greetingTimeout: Math.min(timeoutMs, 10_000),
    socketTimeout: timeoutMs,
  });
}

export async function verifySmtp(ep: EndpointWithPassword, timeoutMs = 15_000): Promise<{ ok: boolean; error?: string; latencyMs?: number }> {
  let pinned: PinnedEndpoint;
  try {
    pinned = await pinEndpoint(ep);
  } catch (err) {
    return { ok: false, error: friendlyError(err, ep, 'smtp') };
  }
  const transport = createSmtpTransport(pinned, timeoutMs);
  const started = Date.now();
  try {
    await withTimeout(transport.verify(), timeoutMs, 'SMTP verify timed out', () => transport.close());
    return { ok: true, latencyMs: Date.now() - started };
  } catch (err) {
    return { ok: false, error: friendlyError(err, ep, 'smtp') };
  } finally {
    try {
      transport.close();
    } catch {
      /* ignore */
    }
  }
}

export async function probeImap(ep: EndpointWithPassword, timeoutMs = 15_000): Promise<ConnectionTestResult['imap']> {
  let pinned: PinnedEndpoint;
  try {
    pinned = await pinEndpoint(ep);
  } catch (err) {
    return { ok: false, error: friendlyError(err, ep, 'imap') };
  }
  const client = createImapClient(pinned, { connectionTimeout: timeoutMs, greetingTimeout: Math.min(timeoutMs, 10_000), disableAutoIdle: true });
  try {
    const run = async () => {
      await client.connect();
      const folders = await client.list();
      const t0 = Date.now();
      await client.noop();
      const latencyMs = Date.now() - t0;
      return { ok: true, latencyMs, folderCount: folders.length };
    };
    return await withTimeout(run(), timeoutMs, 'IMAP test timed out', () => client.close());
  } catch (err) {
    return { ok: false, error: friendlyError(err, ep, 'imap') };
  } finally {
    await safeLogout(client);
  }
}

export async function testEndpoints(input: { imap: EndpointWithPassword; smtp: EndpointWithPassword }): Promise<ConnectionTestResult> {
  const [imap, smtp] = await Promise.all([probeImap(input.imap), verifySmtp(input.smtp)]);
  return { imap, smtp };
}
