/**
 * Phone numbers in email signatures.
 *
 * Pure text helpers (no I/O): given the plain text of a received message, find the phone numbers the
 * sender put in their own signature, so they can be saved to that sender's contact.
 *
 * Only the sender's own part of the message is read: quoted history ("> …", "On … wrote:", Outlook
 * "From: / Sent:" blocks, "-----Original Message-----") is cut first, so numbers from other people's
 * signatures further down a reply chain are never attributed to the sender.
 */
import type { ContactPhone, ContactPhoneType } from '@shared/types';

export interface FoundPhone {
  /** As written, with whitespace tidied, e.g. "0116 454 1004" or "+44 7700 900123" */
  number: string;
  type: ContactPhoneType;
}

/** How many lines from the end of the sender's own text count as the signature. */
const SIGNATURE_LINES = 25;

const QUOTE_START = [
  /^On\s.{4,200}\s(wrote|writes):\s*$/i,
  /^-{2,}\s*Original Message\s*-{2,}$/i,
  /^-{3,}\s*Forwarded message\s*-{3,}$/i,
  /^Begin forwarded message:?$/i,
];

/** The part of a message the sender wrote themselves: everything above the first quoted message. */
export function ownText(text: string): string {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim();
    if (t.startsWith('>')) break;
    if (QUOTE_START.some((re) => re.test(t))) break;
    // "On Tue, 15 Sep 2026 at 10:00, Priya Shah <priya@…>" wrapped over two lines
    if (/^On\s.{4,160}$/i.test(t) && /(wrote|writes):\s*$/i.test(lines[i + 1]?.trim() ?? '')) break;
    // Outlook header block: From: … then Sent:/Date: and To:/Subject: within the next few lines
    if (/^\*?From:\*?\s.+/i.test(t)) {
      const next = lines.slice(i + 1, i + 6).join('\n');
      if (/^\s*\*?(Sent|Date):\*?\s/im.test(next) && /^\s*\*?(To|Subject):\*?\s/im.test(next)) break;
    }
    // A long underscore rule directly above a From: line
    if (/^_{8,}$/.test(t) && /^\s*\*?From:/i.test(lines[i + 1] ?? '')) break;
    out.push(lines[i]);
  }
  return out.join('\n');
}

/** Digits only, with a UK +44 / 0044 prefix folded to a leading 0, so "+44 (0)116 454 1004" and "0116 4541004" match. */
export function phoneKey(number: string): string {
  let d = number.replace(/\s*(?:ext\.?|extension|x)\s*\d+\s*$/i, '');
  const plus = /^\s*\+/.test(d);
  d = d.replace(/\(0\)/g, '').replace(/\D/g, '');
  if (plus && d.startsWith('44')) d = '0' + d.slice(2);
  else if (!plus && d.startsWith('0044')) d = '0' + d.slice(4);
  else if (plus) d = '+' + d;
  return d;
}

/** Candidate: an optional +, then digits with spaces, dots, dashes or brackets between them. */
const CANDIDATE = /(?<![\w+/.-])(\+?\(?\d[\d\s().-]{7,22}\d)(\s*(?:ext\.?|extension|x)\s*\d{1,6})?(?![\w/])/gi;

const LABEL_BEFORE =
  /(?:^|[\s|•·,;(])(tel(?:ephone)?|phone|ph|t|m|mob(?:ile)?|cell|direct(?: dial| line)?|ddi|dd|office|work|landline|switchboard|main|call|contact|o|w|d|f|fax|whats ?app)\s*(?:no\.?|number|num)?\s*[:.\-–]?\s*$/i;

const NOT_CONTACT = /\b(ref(erence)?|nhs|account|sort code|invoice|order|case|registered (in|no)|company (no|number)|reg(istration)? no|vat|charity)\b/i;
const PHONE_WORD = /\b(tel(ephone)?|phone|mob(ile)?|direct|ddi|call)\b/i;

/** A UK number (leading 0, 10–11 digits) or any international number written with a + (8–15 digits). */
function plausible(key: string): boolean {
  if (key.startsWith('+')) {
    const n = key.length - 1;
    return n >= 8 && n <= 15;
  }
  if (/^0[1-35789]\d{8,9}$/.test(key)) {
    // 0800 / 0300 numbers are 10–11 digits; geographic and mobile numbers are 11
    if (key.length === 10 && !/^0(800|808|500|1\d{3})/.test(key)) return false;
    return true;
  }
  return false;
}

/** Looks like a date or a time range rather than a phone ("04.12.2026", "2026-12-04", "09:00-17:00"). */
function looksLikeDate(raw: string): boolean {
  return /\b\d{1,4}[./-]\d{1,2}[./-]\d{2,4}\b/.test(raw) && !/\s/.test(raw.trim());
}

function typeFor(key: string, label: string | undefined): ContactPhoneType | 'fax' {
  const l = (label ?? '').toLowerCase();
  if (/^f(ax)?$/.test(l)) return 'fax';
  if (/^(m|mob|mobile|cell|whats ?app)$/.test(l)) return 'mobile';
  if (/^(07|\+447)/.test(key)) return 'mobile';
  return 'work';
}

/**
 * Phone numbers in the sender's signature, in the order they appear (fax numbers left out).
 * `text` is the plain text of one message.
 */
export function findSignaturePhones(text: string, max = 4): FoundPhone[] {
  if (!text) return [];
  const own = ownText(text)
    .split('\n')
    .map((l) => l.replace(/\u00a0/g, ' ').trim())
    .filter(Boolean);
  const tail = own.slice(-SIGNATURE_LINES);
  const found: FoundPhone[] = [];
  const keys = new Set<string>();
  for (const line of tail) {
    // Skip lines that are obviously not contact details
    if (NOT_CONTACT.test(line) && !PHONE_WORD.test(line)) continue;
    for (const m of line.matchAll(CANDIDATE)) {
      const raw = m[1];
      const ext = m[2]?.trim();
      const before = line.slice(0, m.index);
      if (looksLikeDate(raw)) continue;
      const key = phoneKey(raw);
      if (!plausible(key) || keys.has(key)) continue;
      const label = LABEL_BEFORE.exec(before)?.[1];
      const type = typeFor(key, label);
      if (type === 'fax') continue;
      keys.add(key);
      const number = (raw.replace(/\s+/g, ' ').trim() + (ext ? ' ' + ext.replace(/\s+/g, ' ') : '')).slice(0, 40);
      found.push({ number, type });
      if (found.length >= max) return found;
    }
  }
  return found;
}

/** Add phones to a list without duplicating a number already in it. Returns true when the list changed. */
export function mergePhones(
  list: ContactPhone[],
  add: FoundPhone[],
  source: ContactPhone['source'],
  at: number,
  dismissed: string[] = [],
  cap = 6,
): boolean {
  let changed = false;
  for (const p of add) {
    const key = phoneKey(p.number);
    if (!key) continue;
    const existing = list.find((x) => phoneKey(x.number) === key);
    if (existing) {
      if (at > existing.seenAt) {
        existing.seenAt = at;
        changed = true;
      }
      // Saving by hand turns a found number into a kept one
      if (source === 'manual' && existing.source !== 'manual') {
        existing.source = 'manual';
        changed = true;
      }
      continue;
    }
    if (source === 'signature' && dismissed.includes(key)) continue;
    list.push({ number: p.number, type: p.type, source, seenAt: at });
    changed = true;
  }
  // Keep every number saved by hand; drop the stalest found ones beyond the cap
  if (list.length > cap) {
    const found = list.filter((x) => x.source === 'signature').sort((a, b) => a.seenAt - b.seenAt);
    while (list.length > cap && found.length) {
      const drop = found.shift()!;
      list.splice(list.indexOf(drop), 1);
    }
  }
  return changed;
}
