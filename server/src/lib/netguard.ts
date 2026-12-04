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
  const h = expandIPv6(ip);
  if (!h) return true;
  // Forms that carry an IPv4 address inside: judge the IPv4 address. The URL parser and the resolver write these in
  // hex (`::ffff:7f00:1`), so matching only the dotted form let `https://[::ffff:7f00:1]/` reach loopback.
  const v4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
  const zeros = (n: number) => h.slice(0, n).every((x) => x === 0);
  if (zeros(5) && h[5] === 0xffff) return isPrivateAddress(v4(h[6], h[7])); // ::ffff:a.b.c.d (IPv4-mapped)
  if (zeros(4) && h[4] === 0xffff && h[5] === 0) return isPrivateAddress(v4(h[6], h[7])); // ::ffff:0:a.b.c.d (translated)
  if (zeros(6)) return true; // ::, ::1 and the deprecated IPv4-compatible ::a.b.c.d
  if (h[0] === 0x64 && h[1] === 0xff9b) return true; // NAT64 64:ff9b::/96 and 64:ff9b:1::/48
  if (h[0] === 0x2002) return isPrivateAddress(v4(h[1], h[2])); // 6to4 embeds an IPv4 address
  if (h[0] === 0x2001 && h[1] === 0) return true; // Teredo
  return (
    (h[0] & 0xfe00) === 0xfc00 || // unique local fc00::/7
    (h[0] & 0xffc0) === 0xfe80 || // link-local fe80::/10
    (h[0] & 0xffc0) === 0xfec0 || // site-local fec0::/10 (deprecated)
    (h[0] & 0xff00) === 0xff00 || // multicast
    (h[0] === 0x2001 && h[1] === 0x0db8) || // documentation
    h[0] === 0x0100 // discard-only 100::/64
  );
}

/** An IPv6 address as its eight 16-bit groups, or null if it isn't one. Handles `::` and a trailing dotted IPv4. */
export function expandIPv6(ip: string): number[] | null {
  let s = ip.toLowerCase().replace(/%.*$/, '');
  const dotted = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    if (!net.isIPv4(dotted[1])) return null;
    const [a, b, c, d] = dotted[1].split('.').map(Number);
    s = s.slice(0, -dotted[1].length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const part = (x: string) => (x ? x.split(':') : []);
  const head = part(halves[0]);
  const tail = halves.length === 2 ? part(halves[1]) : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 1 ? fill !== 0 : fill < 1) return null;
  const groups = [...head, ...Array(halves.length === 2 ? fill : 0).fill('0'), ...tail];
  if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  return groups.map((g) => parseInt(g, 16));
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
