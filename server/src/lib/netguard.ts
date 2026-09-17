/**
 * Outbound connection guard for user-supplied mail server hosts (SSRF protection).
 *
 * In production, IMAP/SMTP hosts must resolve to public addresses: a signed-in user must not be able to make the
 * server connect to loopback, the hosting provider's private network or cloud metadata endpoints. Connections are
 * made to the address that was checked (pinned), with the original name kept for TLS, so DNS can't change between
 * the check and the connect. Development, and instances with AURAMAIL_ALLOW_PRIVATE_HOSTS=1 (mail server on your
 * LAN), allow private addresses.
 */
import dns from 'node:dns/promises';
import net from 'node:net';
import { config } from '../config';

export class BlockedHostError extends Error {
  readonly code = 'EBLOCKEDHOST';
  constructor(host: string) {
    super(`${host} points to a private or internal network address, which isn't allowed for mail servers`);
  }
}

export function privateHostsAllowed(): boolean {
  return !config.isProd || process.env.AURAMAIL_ALLOW_PRIVATE_HOSTS === '1';
}

function ipv4ToInt(ip: string): number {
  return ip.split('.').reduce((acc, part) => (acc << 8) + Number(part), 0) >>> 0;
}

const V4_BLOCKED: [string, number][] = [
  ['0.0.0.0', 8], // "this" network
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link-local (cloud metadata)
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved + broadcast
];

/** Loopback, private, link-local, CGNAT, multicast, documentation and other non-public addresses. */
export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const n = ipv4ToInt(ip);
    return V4_BLOCKED.some(([base, bits]) => (n & (bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0)) >>> 0 === ipv4ToInt(base));
  }
  if (!net.isIPv6(ip)) return true;
  const v6 = ip.toLowerCase();
  const mapped = v6.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/) ?? v6.match(/^::(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateAddress(mapped[1]);
  if (v6 === '::' || v6 === '::1') return true;
  const first = parseInt(v6.split(':')[0] || '0', 16);
  return (
    (first & 0xfe00) === 0xfc00 || // unique local fc00::/7
    (first & 0xffc0) === 0xfe80 || // link-local fe80::/10
    (first & 0xff00) === 0xff00 || // multicast
    v6.startsWith('64:ff9b:') || // NAT64 (maps onto IPv4)
    v6.startsWith('2001:db8:') // documentation
  );
}

export interface PinnedHost {
  /** Address to connect to */
  address: string;
  /** Original host name for TLS SNI / certificate checks (false for IP literals) */
  servername: string | false;
}

/** Resolve `host` and refuse private addresses (unless allowed). */
export async function resolvePublicHost(host: string, opts: { allowPrivate?: boolean } = {}): Promise<PinnedHost> {
  const name = host.trim().replace(/^\[|\]$/g, '');
  const literal = net.isIP(name) !== 0;
  const addresses = literal ? [name] : (await dns.lookup(name, { all: true, verbatim: true })).map((a) => a.address);
  const allowPrivate = opts.allowPrivate ?? privateHostsAllowed();
  if (!allowPrivate && addresses.some(isPrivateAddress)) throw new BlockedHostError(name);
  return { address: addresses[0], servername: literal ? false : name };
}
