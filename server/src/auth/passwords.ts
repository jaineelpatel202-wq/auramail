import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt) as (pw: string, salt: Buffer, len: number, opts: crypto.ScryptOptions) => Promise<Buffer>;
const N = 1 << 15;
const r = 8;
const p = 1;

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 32, { N, r, p, maxmem: 128 * N * r * 2 });
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [algo, nStr, rStr, pStr, saltB64, hashB64] = stored.split('$');
  if (algo !== 'scrypt') return false;
  const n = Number(nStr);
  const rr = Number(rStr);
  const pp = Number(pStr);
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, { N: n, r: rr, p: pp, maxmem: 128 * n * rr * 2 });
  return crypto.timingSafeEqual(actual, expected);
}

let dummyHash: Promise<string> | null = null;

/** A real hash of a random password: verifying against it takes as long as a real login, so timing can't reveal whether an email exists. */
export function dummyPasswordHash(): Promise<string> {
  return (dummyHash ??= hashPassword(crypto.randomBytes(24).toString('base64')));
}

export function validatePasswordStrength(password: string): string | null {
  if (password.length < 8) return 'Password must be at least 8 characters';
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return 'Password must contain letters and numbers';
  return null;
}

/**
 * How often a password appears in known data breaches, via Have I Been Pwned's range API (k-anonymity: only the first
 * 5 characters of its SHA-1 hash leave the server, and padded responses hide which suffix matched).
 * Fails open (returns 0) when the service can't be reached, so an outage never blocks sign-ups or password changes.
 */
export async function breachCount(password: string, timeoutMs = 3000): Promise<number> {
  if (process.env.AURAMAIL_DISABLE_BREACH_CHECK === '1') return 0;
  const sha1 = crypto.createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
  const prefix = sha1.slice(0, 5);
  const suffix = sha1.slice(5);
  try {
    const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { 'Add-Padding': 'true', 'User-Agent': 'AuraMail' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    for (const line of (await res.text()).split('\n')) {
      const [hashSuffix, count] = line.trim().split(':');
      if (hashSuffix === suffix) return Number(count) || 0;
    }
    return 0;
  } catch (err) {
    console.warn('[auth] breached-password check unavailable:', (err as Error).message);
    return 0;
  }
}

/** Strength rules plus the breached-password check. Returns a user-facing problem, or null when the password is fine. */
export async function checkNewPassword(password: string): Promise<string | null> {
  const weak = validatePasswordStrength(password);
  if (weak) return weak;
  const seen = await breachCount(password);
  if (seen > 0) {
    return `This password has appeared in ${seen.toLocaleString('en-US')} known data breach${seen === 1 ? '' : 'es'}. Choose a different one.`;
  }
  return null;
}
