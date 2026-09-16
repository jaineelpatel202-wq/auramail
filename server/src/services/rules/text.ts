/**
 * OWNER: Agent B. Fast text helpers shared by filters, spam classifier and categorizer.
 */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

/** Cheap HTML → text (good enough for classification; not for display). */
export function stripHtml(html: string): string {
  return html
    .slice(0, 400_000)
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+\d*);/gi, (m, e: string) => {
      const k = e.toLowerCase();
      if (ENTITIES[k]) return ENTITIES[k];
      if (k.startsWith('#x')) return safeChar(parseInt(k.slice(2), 16));
      if (k.startsWith('#')) return safeChar(parseInt(k.slice(1), 10));
      return m;
    })
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim();
}

function safeChar(code: number) {
  try {
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
  } catch {
    return ' ';
  }
}

export function bodyText(text: string | null | undefined, html: string | null | undefined, max = 60_000): string {
  const t = text?.trim() ? text : html ? stripHtml(html) : '';
  return t.length > max ? t.slice(0, max) : t;
}

export const domainOfAddress = (address: string) => (address.split('@')[1] ?? '').trim().toLowerCase().replace(/[>\s]+$/, '');

const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu', 'ne', 'or', 'go', 'gv', 'mil', 'sch', 'ltd', 'plc']);

/** Naive registrable domain ("mail.acme.co.uk" → "acme.co.uk"). */
export function registrableDomain(domain: string): string {
  const labels = domain.toLowerCase().split('.').filter(Boolean);
  if (labels.length <= 2) return labels.join('.');
  const tld = labels[labels.length - 1];
  const sld = labels[labels.length - 2];
  if (tld.length === 2 && SECOND_LEVEL.has(sld)) return labels.slice(-3).join('.');
  return labels.slice(-2).join('.');
}

export function tldOf(domain: string): string {
  const labels = domain.toLowerCase().split('.').filter(Boolean);
  return labels.length > 1 ? '.' + labels[labels.length - 1] : '';
}

export const WEBMAIL_DOMAINS = new Set([
  'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.uk', 'yahoo.fr', 'ymail.com', 'outlook.com', 'hotmail.com', 'hotmail.co.uk',
  'live.com', 'msn.com', 'icloud.com', 'me.com', 'mac.com', 'aol.com', 'proton.me', 'protonmail.com', 'pm.me', 'gmx.com', 'gmx.de',
  'gmx.net', 'web.de', 'mail.com', 'zoho.com', 'yandex.com', 'yandex.ru', 'fastmail.com', 'tutanota.com', 'hey.com', 'qq.com', '163.com',
  'mail.ru', 'orange.fr', 'free.fr', 'btinternet.com', 'comcast.net', 'verizon.net', 'att.net', 'rocketmail.com',
]);

export function isWebmailDomain(domain: string): boolean {
  return WEBMAIL_DOMAINS.has(domain.toLowerCase());
}

export function isNoReplyAddress(address: string): boolean {
  const local = (address.split('@')[0] ?? '').toLowerCase();
  return /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|donotreply|noreply|bounces?|mailer-daemon|postmaster|notifications?|notify|alerts?|automated|auto-confirm|system)([-+_.].*)?$/.test(
    local,
  );
}

/** Count (non-overlapping) occurrences of each keyword; keywords are matched on word boundaries. */
export function keywordHits(haystack: string, keywords: string[]): number {
  let hits = 0;
  for (const k of keywords) if (matchesWord(haystack, k)) hits++;
  return hits;
}

const wordRegexCache = new Map<string, RegExp>();
export function matchesWord(haystack: string, keyword: string): boolean {
  let re = wordRegexCache.get(keyword);
  if (!re) {
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    re = new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'iu');
    wordRegexCache.set(keyword, re);
  }
  return re.test(haystack);
}

/** Tokens for the Bayes model: unique, lower-cased words (3–24 chars) + a few structural tokens. */
export function tokenize(input: { subject: string; body: string; fromAddress: string }): string[] {
  const out = new Set<string>();
  const add = (t: string) => {
    if (out.size < 600) out.add(t);
  };
  const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}$€£][\p{L}\p{N}'_$€£%-]{2,23}/gu) ?? [];
  for (const w of words(input.subject)) add('s:' + w);
  for (const w of words(input.body.slice(0, 20_000))) if (!/^\d+$/.test(w)) add(w);
  const domain = domainOfAddress(input.fromAddress);
  if (domain) {
    add('d:' + registrableDomain(domain));
    add('t:' + tldOf(domain));
  }
  return [...out];
}
