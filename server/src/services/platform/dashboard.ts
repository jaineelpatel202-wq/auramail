/**
 * OWNER: Agent D (platform). Weekly overview for the dashboard.
 *
 * Counting rules
 *  - received = non-outgoing, non-draft messages not in Trash/Drafts. Spam (is_spam or a Junk folder) is counted only in
 *    `totals.spam` and excluded from every other received aggregate (byDay, bySender, byDomain, byCategory, byAccount…).
 *  - sent = outgoing, non-draft messages (any folder except Drafts).
 *  - Copies of the same Message-ID inside one account (Gmail "All Mail", labels as folders) are counted once,
 *    preferring the copy outside All Mail / Trash.
 *  - Filters: accountId / category apply to both; sender / domain match the From address of received mail and the
 *    recipients (to/cc/bcc) of sent mail ("mail exchanged with …").
 *  - The week is 7×24h starting at local midnight of `weekStart` in the client's timezone (`tzOffset` from
 *    Date#getTimezoneOffset; a DST change inside the week shifts that day's boundary by one hour).
 *  - range.start is inclusive, range.end is the last millisecond of the week (inclusive).
 */
import type { Address, DashboardOverview, MailCategory, SpecialUse } from '@shared/types';
import { db } from '../../db';
import { listAccounts } from '../accounts';
import { decodeMeta, domainOf, hashAddress, hashDomain } from '../store';
import { HttpError } from '../../lib/http';

const DAY = 86_400_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export interface DashboardQuery {
  weekStart?: string;
  tzOffset?: number;
  accountId?: string;
  category?: MailCategory;
  sender?: string;
  domain?: string;
}

interface Row {
  id: string;
  account_id: string;
  message_id_hash: string | null;
  date: number;
  seen: number;
  is_draft: number;
  is_outgoing: number;
  is_followup: number;
  is_spam: number;
  category: MailCategory;
  has_attachments: number;
  meta_enc: string | null;
  special_use: SpecialUse | null;
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Date parts of a "local" timestamp that was shifted into UTC fields. */
const ymd = (shifted: number) => {
  const d = new Date(shifted);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate() };
};
const isoDate = (shifted: number) => {
  const p = ymd(shifted);
  return `${p.y}-${pad(p.m + 1)}-${pad(p.d)}`;
};

export function weekLabel(startShifted: number): string {
  const a = ymd(startShifted);
  const b = ymd(startShifted + 6 * DAY);
  if (a.y !== b.y) return `${a.d} ${MONTHS[a.m]} ${a.y} – ${b.d} ${MONTHS[b.m]} ${b.y}`;
  if (a.m !== b.m) return `${a.d} ${MONTHS[a.m]} – ${b.d} ${MONTHS[b.m]} ${b.y}`;
  return `${a.d} – ${b.d} ${MONTHS[b.m]} ${b.y}`;
}

/** Resolve the week window. Returns epoch ms of local midnight at weekStart, plus "shifted" (local-as-UTC) start. */
export function resolveWeek(weekStart: string | undefined, tzOffset: number, nowMs = Date.now()) {
  let shiftedStart: number;
  if (weekStart) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(weekStart);
    if (!m) throw new HttpError(400, 'weekStart must be YYYY-MM-DD');
    shiftedStart = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    if (Number.isNaN(shiftedStart) || isoDate(shiftedStart) !== weekStart) throw new HttpError(400, 'weekStart is not a valid date');
  } else {
    const localNow = nowMs - tzOffset * 60_000;
    const p = ymd(localNow);
    const midnight = Date.UTC(p.y, p.m, p.d);
    const dow = new Date(midnight).getUTCDay(); // 0 = Sunday
    shiftedStart = midnight - ((dow + 6) % 7) * DAY; // back to Monday
  }
  const start = shiftedStart + tzOffset * 60_000;
  return { start, end: start + 7 * DAY, shiftedStart };
}

const rank = (s: SpecialUse | null) => (s === 'trash' ? 3 : s === 'all' ? 2 : s === 'junk' ? 1 : 0);

export function getDashboardOverview(userId: string, q: DashboardQuery): DashboardOverview {
  const tzOffset = q.tzOffset ?? 0;
  const { start, end, shiftedStart } = resolveWeek(q.weekStart, tzOffset);
  const prevStart = start - 7 * DAY;

  const accounts = listAccounts(userId);
  if (q.accountId && !accounts.some((a) => a.id === q.accountId)) throw new HttpError(404, 'Account not found');

  const sender = q.sender?.trim().toLowerCase() || '';
  const domain = (q.domain?.trim().toLowerCase() || '').replace(/^@/, '');
  const recipientFilter = !!(sender || domain);

  const where: string[] = ['m.user_id = ?', 'm.date >= ?', 'm.date < ?', 'm.is_draft = 0', "IFNULL(f.special_use, '') != 'drafts'"];
  const params: (string | number)[] = [userId, prevStart, end];
  if (q.accountId) {
    where.push('m.account_id = ?');
    params.push(q.accountId);
  }
  if (q.category) {
    where.push('m.category = ?');
    params.push(q.category);
  }
  if (sender) {
    where.push('(m.is_outgoing = 1 OR m.from_hash = ?)');
    params.push(hashAddress(userId, sender));
  }
  if (domain) {
    where.push('(m.is_outgoing = 1 OR m.from_domain_hash = ?)');
    params.push(hashDomain(userId, domain));
  }
  // Only ship ciphertext for rows we may need to decrypt: this week's mail, or sent mail when filtering by recipient.
  const rows = db
    .prepare<(string | number)[], Row>(
      `SELECT m.id, m.account_id, m.message_id_hash, m.date, m.seen, m.is_draft, m.is_outgoing, m.is_followup, m.is_spam,
              m.category, m.has_attachments, f.special_use,
              CASE WHEN m.date >= ? OR (m.is_outgoing = 1 AND ? = 1) THEN m.meta_enc END AS meta_enc
       FROM messages m JOIN folders f ON f.id = m.folder_id
       WHERE ${where.join(' AND ')}`,
    )
    .all(start, recipientFilter ? 1 : 0, ...params);

  // Dedupe copies of the same message within an account.
  const unique = new Map<string, Row>();
  for (const r of rows) {
    const key = r.message_id_hash ? `${r.account_id}|${r.is_outgoing}|${r.message_id_hash}` : r.id;
    const existing = unique.get(key);
    if (!existing || rank(r.special_use) < rank(existing.special_use)) unique.set(key, r);
  }

  const overview: DashboardOverview = {
    range: { start, end: end - 1, label: weekLabel(shiftedStart) },
    totals: { received: 0, sent: 0, unread: 0, spam: 0, withAttachments: 0, followUps: 0, accounts: accounts.length },
    previousTotals: { received: 0, sent: 0 },
    byDay: Array.from({ length: 7 }, (_, i) => ({ date: isoDate(shiftedStart + i * DAY), received: 0, sent: 0 })),
    bySender: [],
    byDomain: [],
    byAccount: accounts.map((a) => ({
      accountId: a.id,
      email: a.email,
      displayName: a.displayName,
      color: a.color,
      received: 0,
      sent: 0,
      unread: 0,
    })),
    byCategory: [],
    senderByDay: [],
  };
  const accountStats = new Map(overview.byAccount.map((a) => [a.accountId, a]));
  const senders = new Map<string, { address: string; name: string; nameDate: number; domain: string; count: number; lastDate: number; accountIds: Set<string>; days: number[] }>();
  const domains = new Map<string, number>();
  const categories = new Map<MailCategory, number>();

  const matchesRecipient = (list: Address[]) =>
    list.some((a) => {
      const addr = (a.address || '').trim().toLowerCase();
      if (!addr) return false;
      if (sender && addr !== sender) return false;
      if (domain && domainOf(addr) !== domain) return false;
      return true;
    });

  for (const r of unique.values()) {
    const current = r.date >= start;
    if (r.is_outgoing) {
      if (recipientFilter) {
        if (!r.meta_enc) continue;
        const meta = decodeMeta(userId, { meta_enc: r.meta_enc });
        if (!matchesRecipient([...meta.to, ...meta.cc, ...meta.bcc])) continue;
      }
      if (!current) {
        overview.previousTotals.sent++;
        continue;
      }
      overview.totals.sent++;
      overview.byDay[Math.floor((r.date - start) / DAY)].sent++;
      const acc = accountStats.get(r.account_id);
      if (acc) acc.sent++;
      continue;
    }

    if (r.special_use === 'trash') continue;
    const spam = !!r.is_spam || r.special_use === 'junk';
    if (!current) {
      if (!spam) overview.previousTotals.received++;
      continue;
    }
    if (spam) {
      overview.totals.spam++;
      continue;
    }
    const day = Math.floor((r.date - start) / DAY);
    overview.totals.received++;
    overview.byDay[day].received++;
    if (!r.seen) overview.totals.unread++;
    if (r.has_attachments) overview.totals.withAttachments++;
    if (r.is_followup) overview.totals.followUps++;
    const acc = accountStats.get(r.account_id);
    if (acc) {
      acc.received++;
      if (!r.seen) acc.unread++;
    }
    categories.set(r.category, (categories.get(r.category) ?? 0) + 1);

    const meta = r.meta_enc ? decodeMeta(userId, { meta_enc: r.meta_enc }) : null;
    const address = (meta?.from.address || '').trim().toLowerCase() || '(unknown)';
    const dom = domainOf(address);
    let s = senders.get(address);
    if (!s) {
      s = { address, name: '', nameDate: 0, domain: dom, count: 0, lastDate: 0, accountIds: new Set(), days: [0, 0, 0, 0, 0, 0, 0] };
      senders.set(address, s);
    }
    s.count++;
    s.days[day]++;
    s.accountIds.add(r.account_id);
    if (r.date > s.lastDate) s.lastDate = r.date;
    const name = meta?.from.name?.trim();
    if (name && r.date >= s.nameDate) {
      s.name = name;
      s.nameDate = r.date;
    }
    if (dom) domains.set(dom, (domains.get(dom) ?? 0) + 1);
  }

  const sortedSenders = [...senders.values()].sort((a, b) => b.count - a.count || b.lastDate - a.lastDate || a.address.localeCompare(b.address));
  overview.bySender = sortedSenders.slice(0, 25).map((s) => ({
    address: s.address,
    name: s.name || s.address,
    domain: s.domain,
    count: s.count,
    lastDate: s.lastDate,
    accountIds: [...s.accountIds],
  }));
  overview.senderByDay = sortedSenders.slice(0, 8).map((s) => ({ address: s.address, name: s.name || s.address, counts: s.days }));
  overview.byDomain = [...domains.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 15)
    .map(([d, count]) => ({ domain: d, count }));
  overview.byCategory = [...categories.entries()].sort((a, b) => b[1] - a[1]).map(([category, count]) => ({ category, count }));
  return overview;
}
