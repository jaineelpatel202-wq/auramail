/**
 * OWNER: Agent B (outbound & rules). Contact book, maintained from bus 'message:stored'.
 */
import type { Address, Contact, ContactsResponse } from '@shared/types';
import { db, tx } from '../../db';
import { encryptJson, tryDecryptJson } from '../../crypto/cipher';
import { newId } from '../../lib/ids';
import { bus } from '../../lib/bus';
import { HttpError, badRequest } from '../../lib/http';
import { listAccounts } from '../accounts';
import { decodeMeta, hashAddress, hashDomain } from '../store';

interface ContactRow {
  id: string;
  user_id: string;
  email_hash: string;
  domain_hash: string | null;
  data_enc: string;
  received_count: number;
  sent_count: number;
  first_seen_at: number;
  last_seen_at: number;
  is_favorite: number;
  source: 'auto' | 'manual';
}

interface ContactData {
  email: string;
  name: string;
  domain: string;
  tld: string;
  notes: string;
  accountIds: string[];
  /** Set when the user edited the name — automatic updates never overwrite it */
  nameLocked?: boolean;
}

const EMAIL_RE = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]+$/;

const domainOf = (email: string) => (email.split('@')[1] ?? '').toLowerCase();
const tldOf = (domain: string) => {
  const labels = domain.split('.').filter(Boolean);
  return labels.length > 1 ? '.' + labels[labels.length - 1] : '';
};

function cleanName(name: string | undefined, email: string): string {
  let n = (name ?? '').replace(/[\r\n\t]+/g, ' ').trim();
  n = n.replace(/^["'`]+|["'`]+$/g, '').trim();
  if (!n || n.toLowerCase() === email.toLowerCase() || n.includes('@') && n.toLowerCase().includes(email.toLowerCase())) return '';
  return n.slice(0, 200);
}

function isNoReply(email: string): boolean {
  const local = email.split('@')[0] ?? '';
  return /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|donotreply|noreply|bounces?|mailer-daemon|postmaster|notifications?|notify|alerts?)([-+_.].*)?$/i.test(local);
}

/* ───────────────────────── Caches ───────────────────────── */

const listCache = new Map<string, Contact[]>();
const ownCache = new Map<string, { at: number; set: Set<string> }>();

function invalidate(userId: string) {
  listCache.delete(userId);
}

/** Lower-cased addresses of the user's own linked accounts. */
export function getOwnAddresses(userId: string): Set<string> {
  const hit = ownCache.get(userId);
  if (hit && Date.now() - hit.at < 60_000) return hit.set;
  const set = new Set<string>();
  try {
    for (const a of listAccounts(userId)) {
      set.add(a.email.toLowerCase());
      if (a.smtp.user?.includes('@')) set.add(a.smtp.user.toLowerCase());
    }
  } catch (err) {
    console.error('[contacts] could not list accounts', (err as Error).message);
  }
  ownCache.set(userId, { at: Date.now(), set });
  return set;
}

/* ───────────────────────── Row mapping ───────────────────────── */

function toContact(userId: string, row: ContactRow): Contact {
  const d = tryDecryptJson<ContactData>(userId, row.data_enc, { email: '', name: '', domain: '', tld: '', notes: '', accountIds: [] });
  return {
    id: row.id,
    email: d.email,
    name: d.name,
    domain: d.domain,
    tld: d.tld,
    receivedCount: row.received_count,
    sentCount: row.sent_count,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    isFavorite: !!row.is_favorite,
    accountIds: d.accountIds ?? [],
    notes: d.notes ?? '',
    source: row.source,
  };
}

function allContacts(userId: string): Contact[] {
  let list = listCache.get(userId);
  if (!list) {
    list = db
      .prepare<[string], ContactRow>('SELECT * FROM contacts WHERE user_id = ?')
      .all(userId)
      .map((r) => toContact(userId, r))
      .filter((c) => c.email);
    listCache.set(userId, list);
  }
  return list;
}

function getRowByEmail(userId: string, email: string) {
  return db.prepare<[string, string], ContactRow>('SELECT * FROM contacts WHERE user_id = ? AND email_hash = ?').get(userId, hashAddress(userId, email));
}

function getRow(userId: string, id: string) {
  return db.prepare<[string, string], ContactRow>('SELECT * FROM contacts WHERE id = ? AND user_id = ?').get(id, userId);
}

/** How many times the user has written to this address (0 when unknown). */
export function contactSentCount(userId: string, email: string): number {
  const row = db
    .prepare<[string, string], { sent_count: number }>('SELECT sent_count FROM contacts WHERE user_id = ? AND email_hash = ?')
    .get(userId, hashAddress(userId, email));
  return row?.sent_count ?? 0;
}

/* ───────────────────────── Automatic recording ───────────────────────── */

export function recordAddresses(userId: string, accountId: string, addresses: Address[], direction: 'received' | 'sent', date: number) {
  const own = getOwnAddresses(userId);
  const seen = new Set<string>();
  let changed = false;
  tx(() => {
    for (const a of addresses) {
      const email = (a?.address ?? '').trim().toLowerCase();
      if (!email || !EMAIL_RE.test(email) || email.length > 320 || own.has(email) || seen.has(email)) continue;
      seen.add(email);
      if (direction === 'sent' && isNoReply(email)) continue;
      const name = cleanName(a.name, email);
      const row = getRowByEmail(userId, email);
      const sentInc = direction === 'sent' ? 1 : 0;
      const recvInc = direction === 'received' ? 1 : 0;
      if (row) {
        const d = tryDecryptJson<ContactData | null>(userId, row.data_enc, null);
        if (!d) continue;
        if (name && !d.nameLocked && (date >= row.last_seen_at || !d.name)) d.name = name;
        if (!d.accountIds.includes(accountId)) d.accountIds.push(accountId);
        db.prepare(
          `UPDATE contacts SET data_enc = ?, received_count = received_count + ?, sent_count = sent_count + ?,
             first_seen_at = MIN(first_seen_at, ?), last_seen_at = MAX(last_seen_at, ?) WHERE id = ?`,
        ).run(encryptJson(userId, d), recvInc, sentInc, date, date, row.id);
      } else {
        const domain = domainOf(email);
        const data: ContactData = { email, name, domain, tld: tldOf(domain), notes: '', accountIds: [accountId] };
        db.prepare(
          `INSERT INTO contacts (id, user_id, email_hash, domain_hash, data_enc, received_count, sent_count, first_seen_at, last_seen_at, is_favorite, source)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'auto')`,
        ).run(newId(), userId, hashAddress(userId, email), hashDomain(userId, domain), encryptJson(userId, data), recvInc, sentInc, date, date);
      }
      changed = true;
    }
  });
  if (changed) invalidate(userId);
}

/** Recently processed messages (Message-ID based) so duplicate copies (e.g. local + server Sent copy) count once. */
const recent = new Map<string, number>();
function alreadyCounted(key: string): boolean {
  if (recent.has(key)) return true;
  recent.set(key, Date.now());
  if (recent.size > 10_000) {
    const drop = [...recent.keys()].slice(0, 2_000);
    for (const k of drop) recent.delete(k);
  }
  return false;
}

interface StoredRow {
  meta_enc: string;
  date: number;
  is_draft: number;
  is_outgoing: number;
  message_id_hash: string | null;
}

function onMessageStored(p: {
  userId: string;
  accountId: string;
  messageId: string;
  specialUse: string | null;
  isOutgoing: boolean;
  isSpam: boolean;
}) {
  if (p.isSpam || p.specialUse === 'all' || p.specialUse === 'flagged' || p.specialUse === 'junk' || p.specialUse === 'drafts') return;
  const row = db
    .prepare<[string, string], StoredRow>('SELECT meta_enc, date, is_draft, is_outgoing, message_id_hash FROM messages WHERE id = ? AND user_id = ?')
    .get(p.messageId, p.userId);
  if (!row || row.is_draft) return;
  const outgoing = p.isOutgoing || !!row.is_outgoing;
  if (row.message_id_hash && alreadyCounted(`${p.userId}:${row.message_id_hash}:${outgoing ? 's' : 'r'}`)) return;
  const meta = decodeMeta(p.userId, row);
  if (outgoing) {
    recordAddresses(p.userId, p.accountId, [...meta.to, ...meta.cc, ...meta.bcc], 'sent', row.date);
  } else {
    recordAddresses(p.userId, p.accountId, [meta.from, ...(meta.replyTo ?? [])], 'received', row.date);
  }
}

/* ───────────────────────── Queries ───────────────────────── */

export interface ContactQuery {
  q?: string;
  domain?: string;
  tld?: string;
  accountId?: string;
  favorite?: boolean;
  sort?: 'recent' | 'name' | 'frequency';
  limit?: number;
  offset?: number;
}

const byName = (a: Contact, b: Contact) => (a.name || a.email).localeCompare(b.name || b.email, undefined, { sensitivity: 'base' });

export function listContacts(userId: string, query: ContactQuery): ContactsResponse {
  const q = query.q?.trim().toLowerCase() ?? '';
  const base = allContacts(userId).filter((c) => {
    if (query.favorite !== undefined && c.isFavorite !== query.favorite) return false;
    if (query.accountId && !c.accountIds.includes(query.accountId)) return false;
    if (q && !c.email.includes(q) && !c.name.toLowerCase().includes(q) && !c.notes.toLowerCase().includes(q)) return false;
    return true;
  });

  const domainFilter = query.domain?.trim().toLowerCase().replace(/^@/, '');
  const tldFilter = query.tld ? (query.tld.startsWith('.') ? query.tld : '.' + query.tld).toLowerCase() : '';
  const inDomain = (c: Contact) => !domainFilter || c.domain === domainFilter || c.domain.endsWith('.' + domainFilter);
  const inTld = (c: Contact) => !tldFilter || c.tld === tldFilter;

  const domainCounts = new Map<string, number>();
  const tldCounts = new Map<string, number>();
  for (const c of base) {
    if (inTld(c) && c.domain) domainCounts.set(c.domain, (domainCounts.get(c.domain) ?? 0) + 1);
    if (inDomain(c) && c.tld) tldCounts.set(c.tld, (tldCounts.get(c.tld) ?? 0) + 1);
  }

  const filtered = base.filter((c) => inDomain(c) && inTld(c));
  const sort = query.sort ?? 'recent';
  filtered.sort((a, b) => {
    if (sort === 'name') return byName(a, b);
    if (sort === 'frequency') return b.sentCount + b.receivedCount - (a.sentCount + a.receivedCount) || b.lastSeenAt - a.lastSeenAt;
    return b.lastSeenAt - a.lastSeenAt || byName(a, b);
  });
  const offset = Math.max(0, query.offset ?? 0);
  const limit = Math.min(5000, Math.max(1, query.limit ?? 1000));
  return {
    contacts: filtered.slice(offset, offset + limit),
    domains: [...domainCounts.entries()]
      .map(([domain, count]) => ({ domain, count }))
      .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain))
      .slice(0, 100),
    tlds: [...tldCounts.entries()].map(([tld, count]) => ({ tld, count })).sort((a, b) => b.count - a.count || a.tld.localeCompare(b.tld)),
    total: filtered.length,
  };
}

export function autocompleteContacts(userId: string, rawQ: string, limit = 8): Contact[] {
  const q = rawQ.trim().toLowerCase();
  const rank = (a: Contact, b: Contact) => b.sentCount - a.sentCount || b.receivedCount - a.receivedCount || b.lastSeenAt - a.lastSeenAt;
  const list = allContacts(userId);
  if (!q) return [...list].sort(rank).slice(0, limit);
  const tiers: [Contact[], Contact[]] = [[], []];
  for (const c of list) {
    const name = c.name.toLowerCase();
    const words = [c.email, c.email.split('@')[0], c.domain, name, ...name.split(/[\s.\-_'"]+/)].filter(Boolean);
    if (words.some((w) => w.startsWith(q))) tiers[0].push(c);
    else if (c.email.includes(q) || name.includes(q)) tiers[1].push(c);
  }
  return [...tiers[0].sort(rank), ...tiers[1].sort(rank)].slice(0, limit);
}

export function createContact(userId: string, input: { email: string; name?: string; notes?: string }): Contact {
  const email = input.email.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) throw badRequest('Invalid email address');
  const existing = getRowByEmail(userId, email);
  const ts = Date.now();
  if (existing) {
    const d = tryDecryptJson<ContactData | null>(userId, existing.data_enc, null);
    if (!d) throw new HttpError(500, 'Contact data could not be decrypted');
    if (input.name !== undefined) {
      d.name = cleanName(input.name, email);
      d.nameLocked = true;
    }
    if (input.notes !== undefined) d.notes = input.notes;
    db.prepare("UPDATE contacts SET data_enc = ?, source = 'manual' WHERE id = ?").run(encryptJson(userId, d), existing.id);
    invalidate(userId);
    return toContact(userId, getRow(userId, existing.id)!);
  }
  const domain = domainOf(email);
  const data: ContactData = {
    email,
    name: cleanName(input.name, email),
    domain,
    tld: tldOf(domain),
    notes: input.notes ?? '',
    accountIds: [],
    nameLocked: input.name !== undefined,
  };
  const id = newId();
  db.prepare(
    `INSERT INTO contacts (id, user_id, email_hash, domain_hash, data_enc, received_count, sent_count, first_seen_at, last_seen_at, is_favorite, source)
     VALUES (?, ?, ?, ?, ?, 0, 0, ?, ?, 0, 'manual')`,
  ).run(id, userId, hashAddress(userId, email), hashDomain(userId, domain), encryptJson(userId, data), ts, ts);
  invalidate(userId);
  return toContact(userId, getRow(userId, id)!);
}

export function updateContact(userId: string, id: string, patch: { name?: string; notes?: string; isFavorite?: boolean }): Contact {
  const row = getRow(userId, id);
  if (!row) throw new HttpError(404, 'Contact not found');
  const d = tryDecryptJson<ContactData | null>(userId, row.data_enc, null);
  if (!d) throw new HttpError(500, 'Contact data could not be decrypted');
  if (patch.name !== undefined) {
    d.name = cleanName(patch.name, d.email);
    d.nameLocked = true;
  }
  if (patch.notes !== undefined) d.notes = patch.notes;
  db.prepare('UPDATE contacts SET data_enc = ?, is_favorite = ? WHERE id = ? AND user_id = ?').run(
    encryptJson(userId, d),
    patch.isFavorite === undefined ? row.is_favorite : patch.isFavorite ? 1 : 0,
    id,
    userId,
  );
  invalidate(userId);
  return toContact(userId, getRow(userId, id)!);
}

export function deleteContact(userId: string, id: string) {
  const r = db.prepare('DELETE FROM contacts WHERE id = ? AND user_id = ?').run(id, userId);
  if (r.changes === 0) throw new HttpError(404, 'Contact not found');
  invalidate(userId);
}

/* ───────────────────────── Lifecycle ───────────────────────── */

let started = false;

export async function startContacts(): Promise<void> {
  if (started) return;
  started = true;
  bus.on('message:stored', (p) => {
    try {
      onMessageStored(p);
    } catch (err) {
      console.error('[contacts] failed to record message', (err as Error).message);
    }
  });
  const resetOwn = ({ userId }: { userId: string }) => {
    ownCache.delete(userId);
    invalidate(userId);
  };
  bus.on('account:created', resetOwn);
  bus.on('account:updated', resetOwn);
  bus.on('account:removed', resetOwn);
  bus.on('user:deleted', ({ userId }) => {
    ownCache.delete(userId);
    listCache.delete(userId);
  });
  bus.on('data:flushed', ({ userId }) => {
    listCache.delete(userId);
    ownCache.delete(userId);
  });
}
