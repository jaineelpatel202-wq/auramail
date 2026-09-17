/**
 * Network guard for LLM endpoints: AuraMail's AI is private — only loopback / LAN / VPN endpoints are allowed,
 * never public cloud APIs.
 */
import dns from 'node:dns/promises';
import net from 'node:net';

const hostCache = new Map<string, { ok: boolean; at: number }>();

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 127 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) // CGNAT / Tailscale
    );
    // 169.254/16 (link-local, cloud metadata) and 0.0.0.0/8 are never valid AI endpoints.
  }
  const v6 = ip.toLowerCase();
  if (v6 === '::1') return true;
  if (v6.startsWith('fc') || v6.startsWith('fd')) return true;
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  return mapped ? isPrivateIp(mapped[1]) : false;
}

/** true when every address the host resolves to is loopback/private. */
export async function isLocalEndpoint(url: string): Promise<boolean> {
  let host: string;
  // Paths get appended to the base URL: a query, fragment or embedded credentials would let it target arbitrary paths.
  if (/[?#@]/.test(url)) return false;
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    host = u.hostname.replace(/^\[|\]$/g, '');
  } catch {
    return false;
  }
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  const cached = hostCache.get(host);
  if (cached && Date.now() - cached.at < 5 * 60_000) return cached.ok;
  let ok = false;
  if (net.isIP(host)) ok = isPrivateIp(host);
  else {
    try {
      const addrs = await dns.lookup(host, { all: true });
      ok = addrs.length > 0 && addrs.every((a) => isPrivateIp(a.address));
    } catch {
      ok = false;
    }
  }
  hostCache.set(host, { ok, at: Date.now() });
  return ok;
}

export async function fetchJson<T>(url: string, init: RequestInit & { timeoutMs: number }): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs);
  const outer = init.signal;
  if (outer) outer.addEventListener('abort', () => controller.abort(), { once: true });
  try {
    const res = await fetch(url, { ...init, signal: controller.signal, redirect: 'error' });
    const body = await res.text();
    // Never echo remote bodies back to the client (these URLs are user-configurable)
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    if (body.length > 5_000_000) throw new Error('response too large');
    try {
      return JSON.parse(body) as T;
    } catch {
      throw new Error('invalid JSON response');
    }
  } finally {
    clearTimeout(timer);
  }
}

export const trimSlash = (s: string) => s.replace(/\/+$/, '');
