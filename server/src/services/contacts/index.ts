/**
 * OWNER: Agent B (outbound & rules). Contact book, maintained from bus 'message:stored'.
 */
import type { Address, Contact, ContactPhone, ContactPhoneType, ContactsResponse, SignaturePhones } from '@shared/types';
import { db, tx } from '../../db';
import { encryptJson, tryDecryptJson } from '../../crypto/cipher';
import { newId } from '../../lib/ids';
import { bus } from '../../lib/bus';
import { HttpError, badRequest } from '../../lib/http';
import { listAccounts } from '../accounts';
import { decodeMeta, hashAddress, hashDomain } from '../store';
import { bodyText } from '../ai/text';
import { findSignaturePhones, mergePhones, phoneKey, type FoundPhone } from './phones';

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
  phones?: ContactPhone[];
  /** Keys (see phoneKey) of found numbers the user removed — never picked up again */
  dismissedPhones?: string[];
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
    phones: [...(d.phones ?? [])].sort((a, b) => Number(b.source === 'manual') - Number(a.source === 'manual') || b.seenAt - a.seenAt),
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
  body_enc: string | null;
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
    .prepare<[string, string], StoredRow>('SELECT meta_enc, body_enc, date, is_draft, is_outgoing, message_id_hash FROM messages WHERE id = ? AND user_id = ?')
    .get(p.messageId, p.userId);
  if (!row || row.is_draft) return;
  const outgoing = p.isOutgoing || !!row.is_outgoing;
  if (row.message_id_hash && alreadyCounted(`${p.userId}:${row.message_id_hash}:${outgoing ? 's' : 'r'}`)) return;
  const meta = decodeMeta(p.userId, row);
  if (outgoing) {
    recordAddresses(p.userId, p.accountId, [...meta.to, ...meta.cc, ...meta.bcc], 'sent', row.date);
  } else {
    recordAddresses(p.userId, p.accountId, [meta.from, ...(meta.replyTo ?? [])], 'received', row.date);
    if (row.body_enc) recordSignaturePhones(p.userId, meta.from, row.body_enc, row.date);
  }
}

/* ───────────────────────── Phone numbers from signatures ───────────────────────── */

function phonesInBody(userId: string, bodyEnc: string | null): FoundPhone[] {
  if (!bodyEnc) return [];
  const body = tryDecryptJson<{ html: string | null; text: string | null } | null>(userId, bodyEnc, null);
  return findSignaturePhones(bodyText(body));
}

/** Save the numbers in a received message's signature to the sender's contact. */
function recordSignaturePhones(userId: string, from: Address | undefined, bodyEnc: string, date: number): boolean {
  const email = (from?.address ?? '').trim().toLowerCase();
  if (!email || isNoReply(email) || getOwnAddresses(userId).has(email)) return false;
  const found = phonesInBody(userId, bodyEnc);
  if (!found.length) return false;
  const row = getRowByEmail(userId, email);
  if (!row) return false;
  const d = tryDecryptJson<ContactData | null>(userId, row.data_enc, null);
  if (!d) return false;
  d.phones ??= [];
  if (!mergePhones(d.phones, found, 'signature', date, d.dismissedPhones)) return false;
  db.prepare('UPDATE contacts SET data_enc = ? WHERE id = ?').run(encryptJson(userId, d), row.id);
  invalidate(userId);
  return true;
}

/** The phone numbers in the sender's signature of one message, and whether each is already in their contact. */
export function signaturePhonesFor(userId: string, messageId: string): SignaturePhones | null {
  const row = db
    .prepare<[string, string], StoredRow>('SELECT meta_enc, body_enc, date, is_draft, is_outgoing, message_id_hash FROM messages WHERE id = ? AND user_id = ?')
    .get(messageId, userId);
  if (!row) throw new HttpError(404, 'Message not found');
  const meta = decodeMeta(userId, row);
  const email = (meta.from?.address ?? '').trim().toLowerCase();
  if (row.is_outgoing || !email || getOwnAddresses(userId).has(email)) return null;
  const found = phonesInBody(userId, row.body_enc);
  const contactRow = getRowByEmail(userId, email);
  const contact = contactRow ? toContact(userId, contactRow) : null;
  const have = new Set((contact?.phones ?? []).map((p) => phoneKey(p.number)));
  return {
    email,
    name: contact?.name || cleanName(meta.from?.name, email),
    contactId: contact?.id ?? null,
    phones: found.map((p) => ({ ...p, source: 'signature', seenAt: row.date, saved: have.has(phoneKey(p.number)) })),
  };
}

/** Save one phone number to a contact (creating the contact when there isn't one yet). */
export function addContactPhone(userId: string, input: { email: string; name?: string; number: string; type?: ContactPhoneType }): Contact {
  const email = input.email.trim().toLowerCase();
  const key = phoneKey(input.number);
  if (key.replace(/\D/g, '').length < 5) throw badRequest('That doesn’t look like a phone number');
  let row = getRowByEmail(userId, email);
  if (!row) {
    const created = createContact(userId, { email, name: input.name });
    row = getRow(userId, created.id)!;
  }
  const d = tryDecryptJson<ContactData | null>(userId, row.data_enc, null);
  if (!d) throw new HttpError(500, 'Contact data could not be decrypted');
  d.phones ??= [];
  d.dismissedPhones = (d.dismissedPhones ?? []).filter((k) => k !== key);
  const type: ContactPhoneType = input.type ?? (/^(07|\+447)/.test(key) ? 'mobile' : 'work');
  mergePhones(d.phones, [{ number: input.number.replace(/\s+/g, ' ').trim().slice(0, 40), type }], 'manual', Date.now());
  db.prepare("UPDATE contacts SET data_enc = ?, source = 'manual' WHERE id = ?").run(encryptJson(userId, d), row.id);
  invalidate(userId);
  return toContact(userId, getRow(userId, row.id)!);
}

/**
 * Look through received mail already in the mailbox for signature phone numbers (newest first), so contacts made
 * before this feature existed get their numbers too. Runs in small slices so it never holds up the server.
 */
const scanning = new Set<string>();
export function scanSignaturePhones(userId: string, limit = 5000): Promise<{ scanned: number; updated: number }> {
  if (scanning.has(userId)) return Promise.resolve({ scanned: 0, updated: 0 });
  scanning.add(userId);
  const ids = db
    .prepare<[string, number], { id: string }>(
      `SELECT id FROM messages WHERE user_id = ? AND is_outgoing = 0 AND is_draft = 0 AND body_enc IS NOT NULL ORDER BY date DESC LIMIT ?`,
    )
    .all(userId, limit)
    .map((r) => r.id);
  const contacted = new Set<string>();
  let scanned = 0;
  let updated = 0;
  return new Promise((resolve) => {
    const step = () => {
      try {
        const slice = ids.splice(0, 100);
        for (const id of slice) {
          const row = db
            .prepare<[string, string], StoredRow>('SELECT meta_enc, body_enc, date, is_draft, is_outgoing, message_id_hash FROM messages WHERE id = ? AND user_id = ?')
            .get(id, userId);
          if (!row?.body_enc) continue;
          scanned++;
          const meta = decodeMeta(userId, row);
          const email = (meta.from?.address ?? '').toLowerCase();
          // Newest first: a sender's latest signature is enough (older ones only add stale numbers)
          if (!email || contacted.has(email)) continue;
          if (recordSignaturePhones(userId, meta.from, row.body_enc, row.date)) {
            contacted.add(email);
            updated++;
          }
        }
      } catch (err) {
        console.error('[contacts] phone scan failed', (err as Error).message);
        ids.length = 0;
      }
      if (ids.length) setImmediate(step);
      else {
        scanning.delete(userId);
        resolve({ scanned, updated });
      }
    };
    step();
  });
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
  // "0116 454" finds a contact by phone number too
  const qDigits = /^[\d\s()+.-]+$/.test(q) ? phoneKey(q).replace(/^\+/, '') : '';
  const base = allContacts(userId).filter((c) => {
    if (query.favorite !== undefined && c.isFavorite !== query.favorite) return false;
    if (query.accountId && !c.accountIds.includes(query.accountId)) return false;
    if (
      q &&
      !c.email.includes(q) &&
      !c.name.toLowerCase().includes(q) &&
      !c.notes.toLowerCase().includes(q) &&
      !(qDigits.length >= 3 && c.phones.some((p) => phoneKey(p.number).includes(qDigits)))
    )
      return false;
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

export function updateContact(
  userId: string,
  id: string,
  patch: { name?: string; notes?: string; isFavorite?: boolean; phones?: { number: string; type: ContactPhoneType }[] },
): Contact {
  const row = getRow(userId, id);
  if (!row) throw new HttpError(404, 'Contact not found');
  const d = tryDecryptJson<ContactData | null>(userId, row.data_enc, null);
  if (!d) throw new HttpError(500, 'Contact data could not be decrypted');
  if (patch.name !== undefined) {
    d.name = cleanName(patch.name, d.email);
    d.nameLocked = true;
  }
  if (patch.notes !== undefined) d.notes = patch.notes;
  if (patch.phones !== undefined) {
    // The list as the user edited it: everything in it is kept; found numbers they removed are not picked up again.
    const before = d.phones ?? [];
    const next: ContactPhone[] = [];
    const now = Date.now();
    for (const p of patch.phones) {
      const number = p.number.replace(/\s+/g, ' ').trim().slice(0, 40);
      const key = phoneKey(number);
      if (key.replace(/\D/g, '').length < 5 || next.some((x) => phoneKey(x.number) === key)) continue;
      const prev = before.find((x) => phoneKey(x.number) === key);
      next.push({ number, type: p.type, source: prev?.source ?? 'manual', seenAt: prev?.seenAt ?? now });
    }
    const kept = new Set(next.map((x) => phoneKey(x.number)));
    const removed = before.filter((x) => !kept.has(phoneKey(x.number))).map((x) => phoneKey(x.number));
    d.dismissedPhones = [...new Set([...(d.dismissedPhones ?? []).filter((k) => !kept.has(k)), ...removed])].slice(-50);
    d.phones = next;
  }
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
