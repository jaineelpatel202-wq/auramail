/**
 * OWNER: Agent A — IMAP/SMTP client factories, connection probes.
 */
import { ImapFlow, type ImapFlowOptions } from 'imapflow';
import nodemailer from 'nodemailer';
import type { ConnectionTestResult, ServerEndpoint } from '@shared/types';
import { friendlyError, withTimeout } from './util';

export type EndpointWithPassword = ServerEndpoint & { password: string };

export const CONNECT_TIMEOUT_MS = 20_000;

export function createImapClient(ep: EndpointWithPassword, extra: Partial<ImapFlowOptions> = {}): ImapFlow {
  const client = new ImapFlow({
    host: ep.host,
    port: ep.port,
    secure: ep.secure,
    auth: { user: ep.user, pass: ep.password },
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

export function createSmtpTransport(ep: EndpointWithPassword, timeoutMs = 15_000) {
  return nodemailer.createTransport({
    host: ep.host,
    port: ep.port,
    secure: ep.secure,
    auth: { user: ep.user, pass: ep.password },
    connectionTimeout: timeoutMs,
    greetingTimeout: Math.min(timeoutMs, 10_000),
    socketTimeout: timeoutMs,
  });
}

export async function verifySmtp(ep: EndpointWithPassword, timeoutMs = 15_000): Promise<{ ok: boolean; error?: string; latencyMs?: number }> {
  const transport = createSmtpTransport(ep, timeoutMs);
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
  const client = createImapClient(ep, { connectionTimeout: timeoutMs, greetingTimeout: Math.min(timeoutMs, 10_000), disableAutoIdle: true });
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
