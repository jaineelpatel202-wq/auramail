/**
 * Search token generation. Plaintext tokens never leave this process — they are HMAC'd with the user's
 * search key (`searchToken`) before they touch the database.
 *
 * Layout (keeps the index lean — no plain duplicates of header words):
 *   body words            → "word"
 *   subject words         → "subject:word" + "subject:<prefix>"   (prefixes 3..min(len-1, 12))
 *   sender name/address   → "from:word" + "from:<prefix>", "from:<full address>", "from:<domain>"
 *   recipients (to/cc/bcc)→ "to:word"   + "to:<prefix>",   "to:<full address>",   "to:<domain>"
 *   attachment filenames  → "att:word", "att:<ext>"
 * A free-text query term is expanded to the OR-group [word, subject:word, from:word, to:word, att:word].
 */
import type { Address, AttachmentMeta } from '@shared/types';
import { fold } from '../ai/text';

export const INDEX_STOPWORDS = new Set(
  'a an and are as at be but by for if in into is it no not of on or so such that the their then there these they this to was will with re fw fwd'.split(' '),
);

export const BODY_INDEX_CHARS = 20_000;
export const MAX_PREFIX = 12;
const MAX_RECIPIENTS = 30;

/** Marker tokens: every indexed message gets HEAD; messages whose body was indexed also get BODY. */
export const MARKER_HEAD = '~idx:v3';
export const MARKER_BODY = '~body:v3';

export const FIELDS = ['subject', 'from', 'to', 'att'] as const;

/** Normalise + split into index terms (lowercase, no diacritics, alnum, ≥2 chars, no stopwords). */
export function normTokens(text: string): string[] {
  const out: string[] = [];
  for (const w of fold(text).split(/[^\p{L}\p{N}]+/u)) {
    if (w.length < 2 || w.length > 64 || INDEX_STOPWORDS.has(w)) continue;
    out.push(w);
  }
  return out;
}

function addWithPrefixes(set: Set<string>, field: string, token: string) {
  set.add(`${field}:${token}`);
  const maxLen = Math.min(token.length - 1, MAX_PREFIX);
  for (let len = 3; len <= maxLen; len++) set.add(`${field}:${token.slice(0, len)}`);
}

function addAddress(set: Set<string>, a: Address, field: 'from' | 'to') {
  const address = (a.address ?? '').trim().toLowerCase();
  for (const t of normTokens(a.name ?? '')) addWithPrefixes(set, field, t);
  if (!address) return;
  set.add(`${field}:${address}`);
  const [local, domain] = address.split('@');
  if (domain) {
    set.add(`${field}:${domain}`);
    for (const label of normTokens(domain)) addWithPrefixes(set, field, label);
  }
  for (const t of normTokens(local ?? '')) addWithPrefixes(set, field, t);
}

export interface IndexableMessage {
  subject: string;
  from: Address;
  to: Address[];
  cc: Address[];
  bcc?: Address[];
  attachments: AttachmentMeta[];
  bodyText: string | null;
}

/** All plaintext tokens for a message (before HMAC). */
export function messageTokens(m: IndexableMessage): Set<string> {
  const set = new Set<string>();
  for (const t of normTokens(m.subject)) addWithPrefixes(set, 'subject', t);
  addAddress(set, m.from, 'from');
  for (const a of [...m.to, ...m.cc, ...(m.bcc ?? [])].slice(0, MAX_RECIPIENTS)) addAddress(set, a, 'to');
  for (const att of m.attachments) {
    if (att.inline) continue;
    for (const t of normTokens(att.filename ?? '')) set.add(`att:${t}`);
    const ext = (att.filename ?? '').split('.').pop()?.toLowerCase();
    if (ext && ext.length <= 5) set.add(`att:${ext}`);
  }
  if (m.bodyText) {
    for (const t of normTokens(m.bodyText.slice(0, BODY_INDEX_CHARS))) set.add(t);
  }
  set.add(MARKER_HEAD);
  if (m.bodyText != null) set.add(MARKER_BODY);
  return set;
}

/** OR-group for a free-text term: body word or any header field. */
export function termGroup(term: string, fields: readonly string[] = FIELDS): string[] {
  return [term, ...fields.map((f) => `${f}:${term}`)];
}
