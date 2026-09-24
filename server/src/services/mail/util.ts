/**
 * OWNER: Agent A — small helpers shared by the mail engine modules.
 */

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Reject with `message` if `promise` does not settle within `ms`. Calls `onTimeout` (e.g. close a socket) on expiry. */
export function withTimeout<T>(promise: Promise<T>, ms: number, message: string, onTimeout?: () => void): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      try {
        onTimeout?.();
      } catch {
        /* ignore */
      }
      const err = new Error(message) as Error & { code?: string };
      err.code = 'AM_TIMEOUT';
      reject(err);
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** Compact a list of UIDs into an IMAP sequence set ("1:4,7,9:12"). */
export function toSeqSet(uids: number[]): string {
  const sorted = [...new Set(uids)].filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  const parts: string[] = [];
  let start = -1;
  let prev = -1;
  for (const n of sorted) {
    if (start < 0) {
      start = prev = n;
    } else if (n === prev + 1) {
      prev = n;
    } else {
      parts.push(start === prev ? `${start}` : `${start}:${prev}`);
      start = prev = n;
    }
  }
  if (start >= 0) parts.push(start === prev ? `${start}` : `${start}:${prev}`);
  return parts.join(',');
}

/**
 * Run `fn` over every item with at most `limit` in flight, in order. Used where the work is a mix of CPU and I/O
 * (parsing downloaded messages): strictly one at a time leaves the process idle waiting on itself.
 */
export async function mapLimit<T>(items: T[], limit: number, fn: (item: T, index: number) => Promise<void>): Promise<void> {
  if (items.length <= 1 || limit <= 1) {
    for (let i = 0; i < items.length; i++) await fn(items[i], i);
    return;
  }
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      await fn(items[i], i);
    }
  });
  await Promise.all(workers);
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Simple async mutex (FIFO). */
export class Mutex {
  private queue: (() => void)[] = [];
  private locked = false;

  get isLocked() {
    return this.locked;
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (!this.locked) {
      this.locked = true;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.queue.push(resolve));
  }

  private release() {
    const next = this.queue.shift();
    if (next) next();
    else this.locked = false;
  }
}

type ErrLike = {
  code?: string;
  message?: string;
  authenticationFailed?: boolean;
  tlsFailed?: boolean;
  responseText?: string;
  serverResponseCode?: string;
  response?: unknown;
  command?: string;
  _err?: ErrLike;
  cause?: ErrLike;
  reason?: string;
};

function collectCodes(err: ErrLike | undefined, depth = 0): { codes: string[]; messages: string[] } {
  if (!err || depth > 4) return { codes: [], messages: [] };
  const codes = [err.code, err.serverResponseCode].filter((c): c is string => !!c);
  const messages = [err.message, err.responseText, typeof err.response === 'string' ? err.response : undefined, err.reason].filter(
    (m): m is string => !!m,
  );
  for (const inner of [err._err, err.cause]) {
    const sub = collectCodes(inner, depth + 1);
    codes.push(...sub.codes);
    messages.push(...sub.messages);
  }
  return { codes, messages };
}

interface EndpointHint {
  host: string;
  port: number;
  secure: boolean;
}

function tlsHint(ep: EndpointHint, kind: 'imap' | 'smtp'): string {
  if (kind === 'imap') {
    if (ep.port === 993 && !ep.secure) return ' Port 993 needs SSL/TLS turned on.';
    if (ep.port === 143 && ep.secure) return ' Port 143 uses STARTTLS — turn SSL/TLS off.';
  } else {
    if (ep.port === 465 && !ep.secure) return ' Port 465 needs SSL/TLS turned on.';
    if ((ep.port === 587 || ep.port === 25) && ep.secure) return ` Port ${ep.port} uses STARTTLS — turn SSL/TLS off.`;
  }
  return '';
}

/** Turn low-level socket/IMAP/SMTP errors into something a human can act on. */
export function friendlyError(raw: unknown, ep: EndpointHint, kind: 'imap' | 'smtp'): string {
  const err = (raw ?? {}) as ErrLike;
  const { codes, messages } = collectCodes(err);
  const text = messages.join(' | ');
  const has = (...c: string[]) => c.some((x) => codes.includes(x));
  const mentions = (re: RegExp) => re.test(text);
  const where = `${ep.host}:${ep.port}`;
  const label = kind === 'imap' ? 'IMAP' : 'SMTP';
  if (err.code === 'EBLOCKEDHOST' && err.message) return err.message;

  if (err.authenticationFailed || has('AUTHENTICATIONFAILED', 'EAUTH') || mentions(/auth(entication)?\s*(failed|unsuccessful)|invalid credentials|login failed|username and password not accepted|535/i)) {
    return `Authentication failed — check the username and password (many providers require an app password).`;
  }
  if (has('ENOTFOUND', 'EAI_AGAIN', 'EDNS') || mentions(/getaddrinfo|ENOTFOUND/i)) return `Host not found: ${ep.host}. Check the ${label} server name.`;
  if (has('ECONNREFUSED') || mentions(/ECONNREFUSED/)) return `Connection refused by ${where}. Check the ${label} port.${tlsHint(ep, kind)}`;
  if (has('EHOSTUNREACH', 'ENETUNREACH')) return `Network unreachable while connecting to ${where}.`;
  if (
    err.tlsFailed ||
    has('ERR_SSL_WRONG_VERSION_NUMBER', 'EPROTO', 'ERR_SSL_PACKET_LENGTH_TOO_LONG', 'ECONNRESET') && mentions(/ssl|tls|wrong version|packet length/i) ||
    mentions(/wrong version number|ssl routines|packet length too long/i)
  ) {
    return `TLS handshake with ${where} failed.${tlsHint(ep, kind) || ' Check the SSL/TLS setting for this port.'}`;
  }
  if (has('DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE', 'CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID') || mentions(/certificate/i)) {
    return `The server certificate for ${ep.host} is not trusted (self-signed, expired or wrong host name).`;
  }
  if (has('AM_TIMEOUT', 'ETIMEDOUT', 'ETIMEOUT', 'CONNECT_TIMEOUT', 'GreetingTimeout', 'ESOCKETTIMEDOUT') || mentions(/timed? ?out|timeout/i)) {
    return `Timed out connecting to ${where}.${tlsHint(ep, kind) || ' The server may be unreachable or the port/SSL setting is wrong.'}`;
  }
  if (has('ECONNRESET', 'EPIPE') || mentions(/closed unexpectedly|socket hang up|connection closed|ECONNRESET/i)) {
    return `The connection to ${where} was closed unexpectedly.${tlsHint(ep, kind)}`;
  }
  if (has('NoConnection')) return `Not connected to ${where}.`;
  const msg = (err.responseText || err.message || String(raw)).replace(/\s+/g, ' ').trim();
  return msg ? `${label} error: ${msg.slice(0, 300)}` : `${label} error`;
}

/** base64url JSON cursor helpers */
export function encodeCursor(value: unknown): string {
  return Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
}

export function decodeCursor<T>(cursor: string | undefined | null): T | null {
  if (!cursor) return null;
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as T;
  } catch {
    return null;
  }
}
