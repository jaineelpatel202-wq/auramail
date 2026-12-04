import { HttpError } from '../lib/http';

/**
 * Brute-force limits for password checks. Attempts are counted *before* the (deliberately slow) password hash runs,
 * so a burst of parallel requests can't slip past the limit while earlier ones are still hashing.
 */
const WINDOW_MS = 15 * 60_000;
export const LOGIN_LIMITS = { perIpAndAccount: 8, perAccount: 30, perIp: 60 } as const;

interface Bucket {
  count: number;
  until: number;
}

const buckets = new Map<string, Bucket>();

function live(key: string, now: number): Bucket | undefined {
  const bucket = buckets.get(key);
  return bucket && bucket.until > now ? bucket : undefined;
}

function prune(now: number) {
  if (buckets.size < 10_000) return;
  for (const [key, bucket] of buckets) if (bucket.until <= now) buckets.delete(key);
}

/** Count one attempt against every key, or throw 429 if any key is already at its limit. */
export function countAttempt(limits: [key: string, limit: number][], now = Date.now()) {
  prune(now);
  if (limits.some(([key, limit]) => (live(key, now)?.count ?? 0) >= limit)) {
    throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  }
  for (const [key] of limits) {
    const bucket = live(key, now);
    if (bucket) bucket.count++;
    else buckets.set(key, { count: 1, until: now + WINDOW_MS });
  }
}

export function clearAttempts(key: string) {
  buckets.delete(key);
}

/**
 * Login: at most 8 attempts per IP + account, 30 per account across all IPs, and 60 per IP across all accounts, per
 * 15 minutes. The per-IP cap stops one address trying a common password against many accounts (password spraying),
 * which the per-account limits alone never notice.
 * Returns a callback for a successful login, which clears this IP's counter (the per-account one just expires).
 */
export function beginLoginAttempt(ip: string, email: string, now = Date.now()): () => void {
  const account = email.trim().toLowerCase();
  const pair = `login:${ip}:${account}`;
  countAttempt([
    [pair, LOGIN_LIMITS.perIpAndAccount],
    [`login-account:${account}`, LOGIN_LIMITS.perAccount],
    [`login-ip:${ip}`, LOGIN_LIMITS.perIp],
  ], now);
  return () => clearAttempts(pair);
}

export function resetThrottleForTests() {
  buckets.clear();
}
