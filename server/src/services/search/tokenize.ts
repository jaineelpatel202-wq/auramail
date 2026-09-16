/**
 * Search token generation. Plaintext tokens never leave this process — they are HMAC'd with the user's
 * search key (`searchToken`) before they touch the database.
 */
import type { Address, AttachmentMeta } from '@shared/types';
import { fold } from '../ai/text';

export const INDEX_STOPWORDS = new Set(
  'a an and are as at be but by for if in into is it no not of on or so such that the their then there these they this to was will with re fw fwd'.split(' '),
);

export const BODY_INDEX_CHARS = 20_000;
const MAX_PREFIX = 12;

/** Marker tokens: every indexed message gets HEAD; messages whose body was indexed also get BODY. */
export const MARKER_HEAD = 'idx:v1';
export const MARKER_BODY = 'body:v1';

/** Normalise + split into index terms (lowercase, no diacritics, alnum, ≥2 chars, no stopwords). */
export function normTokens(text: string): string[] {
  const out: string[] = [];
  for (const w of fold(text).split(/[^\p{L}\p{N}]+/u)) {
    if (w.length < 2 || w.length > 64 || INDEX_STOPWORDS.has(w)) continue;
    out.push(w);
  }
  return out;
}

function addWithPrefixes(set: Set<string>, token: string, field?: string) {
  set.add(token);
  if (field) set.add(`${field}:${token}`);
  const maxLen = Math.min(token.length - 1, MAX_PREFIX);
  for (let len = 3; len <= maxLen; len++) {
    const p = token.slice(0, len);
    set.add(p);
    if (field) set.add(`${field}:${p}`);
  }
}

function addAddress(set: Set<string>, a: Address, field: 'from' | 'to') {
  const address = (a.address ?? '').trim().toLowerCase();
  for (const t of normTokens(a.name ?? '')) addWithPrefixes(set, t, field);
  if (!address) return;
  // full address & domain as exact tokens
  set.add(address);
  set.add(`${field}:${address}`);
  const [local, domain] = address.split('@');
  if (domain) {
    set.add(domain);
    set.add(`${field}:${domain}`);
    for (const label of normTokens(domain)) addWithPrefixes(set, label, field);
  }
  for (const t of normTokens(local ?? '')) addWithPrefixes(set, t, field);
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
  for (const t of normTokens(m.subject)) {
    addWithPrefixes(set, t);
    set.add(`subject:${t}`);
  }
  addAddress(set, m.from, 'from');
  for (const a of [...m.to, ...m.cc, ...(m.bcc ?? [])]) addAddress(set, a, 'to');
  for (const att of m.attachments) {
    if (att.inline) continue;
    for (const t of normTokens(att.filename ?? '')) {
      set.add(t);
      set.add(`att:${t}`);
    }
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
