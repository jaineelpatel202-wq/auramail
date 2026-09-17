/**
 * Text utilities shared by the AI engine, search indexer and attachment extraction.
 * Everything here is pure (no I/O) so it can be reused anywhere.
 */
import { convert } from 'html-to-text';

/* ───────────── Normalisation & tokens ───────────── */

export const STOPWORDS = new Set(
  (
    'a an and are as at be been but by for from has have he her his i if in into is it its me my no not of on or our she so ' +
    'than that the their them then there these they this those to too us was we were what when where which who whom why will ' +
    'with would you your yours about after again all also am any because before being both can could did do does doing down ' +
    'during each few further had having here how just more most nor now off once only other ought out over own same should ' +
    'some such through under until up very while re fw fwd'
  ).split(' '),
);

/** lowercase + strip diacritics */
export function fold(s: string): string {
  return s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase();
}

/** Split folded text into alphanumeric words (no filtering). */
export function words(s: string): string[] {
  return fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** Words minus stopwords & 1-char tokens — used for TF-IDF and search. */
export function contentTokens(s: string): string[] {
  return words(s).filter((w) => w.length > 1 && !STOPWORDS.has(w));
}

/* ───────────── HTML ⇄ text ───────────── */

export function htmlToText(html: string): string {
  try {
    return convert(html, {
      wordwrap: false,
      preserveNewlines: false,
      selectors: [
        { selector: 'a', options: { ignoreHref: true } },
        { selector: 'img', format: 'skip' },
        { selector: 'style', format: 'skip' },
        { selector: 'script', format: 'skip' },
        { selector: 'h1', options: { uppercase: false } },
        { selector: 'h2', options: { uppercase: false } },
        { selector: 'h3', options: { uppercase: false } },
        { selector: 'table', format: 'dataTable', options: { uppercaseHeaderCells: false } },
      ],
    })
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  } catch {
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Plain text → simple HTML paragraphs (blank line = new paragraph, single newline = <br>). */
export function textToHtml(text: string): string {
  return text
    .trim()
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${p.split('\n').map(escapeHtml).join('<br>')}</p>`)
    .join('');
}

export function bodyText(body: { html: string | null; text: string | null } | null | undefined): string {
  if (!body) return '';
  if (body.text && body.text.trim()) return body.text.replace(/\r\n/g, '\n');
  if (body.html) return htmlToText(body.html);
  return '';
}

/* ───────────── Email body cleaning (token saving) ───────────── */

const QUOTE_HEADER = [
  /^\s*On\s.{4,200}\s(wrote|writes|a écrit|schrieb|escribió):\s*$/i,
  /^\s*-{2,}\s*Original Message\s*-{2,}\s*$/i,
  /^\s*_{10,}\s*$/,
  /^\s*From:\s.+$/i, // Outlook header block (checked together with Sent:/Date: below)
  /^\s*Le\s.{4,200}\sa écrit\s*:\s*$/i,
  /^\s*Am\s.{4,200}\sschrieb.*:\s*$/i,
];

const SIGNATURE_MARKERS = [
  /^--\s*$/,
  /^—\s*$/,
  /^sent from my (iphone|ipad|android|phone|mobile|galaxy|pixel|blackberry)/i,
  /^sent from (outlook|mail|yahoo mail|gmail) for/i,
  /^get outlook for (ios|android)/i,
];

const DISCLAIMER = /(confidential|privileged).{0,200}(intended (solely )?(only )?for|intended recipient)|this (e-?mail|message) and any (files|attachments)|please consider the environment before printing|if you (are not|have received this).{0,40}(intended recipient|in error)/i;

/** Remove quoted history ("> …", "On … wrote:", Outlook headers), signatures and legal disclaimers. */
export function stripQuotedAndSignature(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (trimmed.startsWith('>')) continue;
    if (SIGNATURE_MARKERS.some((re) => re.test(trimmed))) break;
    const wroteHeader = QUOTE_HEADER[0].test(trimmed) || QUOTE_HEADER[4].test(trimmed) || QUOTE_HEADER[5].test(trimmed);
    // "On Tue, 15 Sep 2026 at 10:00, Priya Shah <priya@…>" wrapped over two lines
    const wrappedHeader = /^\s*On\s.{4,120}$/i.test(trimmed) && /(wrote|writes):\s*$/i.test(lines[i + 1]?.trim() ?? '');
    if (wroteHeader || wrappedHeader) {
      // Bottom-posting: skip the header + ">"-quoted block and keep any reply written below it.
      let j = i + (wrappedHeader ? 2 : 1);
      while (j < lines.length && (!lines[j].trim() || lines[j].trim().startsWith('>'))) j++;
      if (j < lines.length && lines.slice(i + 1, j).some((l) => l.trim().startsWith('>'))) {
        i = j - 1;
        continue;
      }
      break;
    }
    if (/^-{3,}\s*Forwarded message\s*-{3,}$|^Begin forwarded message:?$/i.test(trimmed)) {
      // forwarded content is the point of the email — keep it (and its header block)
      out.push(...lines.slice(i));
      break;
    }
    if (QUOTE_HEADER[1].test(trimmed)) break;
    if (QUOTE_HEADER[2].test(trimmed) && /^\s*From:/i.test(lines[i + 1] ?? '')) break;
    if (/^\s*From:\s.+/i.test(trimmed)) {
      const next = lines.slice(i + 1, i + 4).join('\n');
      if (/^\s*(Sent|Date):\s/im.test(next) && /^\s*(To|Subject):\s/im.test(next + '\n' + (lines[i + 4] ?? ''))) break;
    }
    out.push(line);
  }
  let result = out.join('\n');
  // Drop disclaimer paragraphs
  result = result
    .split(/\n{2,}/)
    .filter((p) => !(DISCLAIMER.test(p) && p.length > 80))
    .join('\n\n');
  return result.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Cap text at roughly `max` chars, cutting at a sentence or word boundary. */
export function capText(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const sentenceEnd = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  if (sentenceEnd > max * 0.6) return cut.slice(0, sentenceEnd + 1) + ' …';
  const space = cut.lastIndexOf(' ');
  return (space > max * 0.6 ? cut.slice(0, space) : cut) + ' …';
}

/** Clean + cap an email body for use in prompts (~2.5k chars). */
export function trimMessageForPrompt(text: string, max = 2500): string {
  return capText(stripQuotedAndSignature(text), max);
}

/**
 * Cap attachment text (~4k chars): keep the beginning (first pages) and then prefer lines that carry
 * numbers, amounts or dates (totals, due dates…), preserving document order.
 */
export function trimAttachmentText(text: string, max = 4000): string {
  const clean = text.replace(/\r\n/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (clean.length <= max) return clean;
  const headBudget = Math.floor(max * 0.5);
  const head = capText(clean, headBudget).replace(/ …$/, '');
  const rest = clean.slice(head.length).split('\n');
  const scored = rest
    .map((line, idx) => {
      const t = line.trim();
      let score = 0;
      if (/\d/.test(t)) score += 1;
      if (/[$€£¥₹]|\b(usd|eur|gbp|inr)\b/i.test(t)) score += 2;
      if (/\b(total|subtotal|amount|due|balance|invoice|price|cost|fee|tax|payment|deadline|date|sum)\b/i.test(t)) score += 2;
      if (/\b(\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{4}-\d{2}-\d{2}|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(t)) score += 1;
      return { idx, t, score };
    })
    .filter((l) => l.t && l.score > 0)
    .sort((a, b) => b.score - a.score || a.idx - b.idx);
  let budget = max - head.length - 20;
  const chosen: { idx: number; t: string }[] = [];
  for (const l of scored) {
    if (l.t.length + 1 > budget) continue;
    chosen.push(l);
    budget -= l.t.length + 1;
    if (budget < 40) break;
  }
  chosen.sort((a, b) => a.idx - b.idx);
  return head + '\n…\n' + chosen.map((c) => c.t).join('\n');
}

/* ───────────── Sentences ───────────── */

const ABBREVIATIONS = /\b(mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|e\.g|i\.e|no|approx|inc|ltd|co|corp|dept|est|fig|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec|mon|tue|wed|thu|fri|sat|sun)\.$/i;

/** Split text into sentences (also treats lines/bullets as boundaries). */
export function splitSentences(text: string): string[] {
  const out: string[] = [];
  for (const rawLine of text.replace(/\r\n/g, '\n').split(/\n+/)) {
    const line = rawLine.replace(/^\s*([-*•●▪◦]|\d+[.)])\s+/, '').trim();
    if (!line) continue;
    let start = 0;
    const re = /[.!?]+["')\]]?(?=\s+|$)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      const end = m.index + m[0].length;
      const candidate = line.slice(start, end).trim();
      const next = line.slice(end).trimStart();
      if (m[0] === '.' && ABBREVIATIONS.test(candidate)) continue;
      if (m[0] === '.' && /\d$/.test(line.slice(0, m.index)) && /^\d/.test(next)) continue;
      if (next && /^[a-z]/.test(next) && m[0] === '.') continue;
      if (candidate) out.push(candidate);
      start = end;
    }
    const tail = line.slice(start).trim();
    if (tail) out.push(tail);
  }
  return out;
}

/* ───────────── Greetings / sign-offs ───────────── */

export const GREETING_RE = /^(hi|hello|hey|hiya|dear|good (morning|afternoon|evening)|greetings|morning|afternoon|yo|howdy)\b[^\n.!?]{0,40}[,!:.]?\s*$/i;
export const SIGNOFF_RE =
  /^(best|best regards|kind regards|warm regards|warmest regards|regards|many thanks|thanks( again| so much| a lot)?|thank you( very much| so much)?|thx|cheers|sincerely|yours sincerely|yours truly|yours faithfully|all the best|talk soon|take care|speak soon|with thanks|respectfully|br|rgds|ttyl|love)\s*[,.!]?\s*$/i;

/** Remove greeting line(s) and trailing sign-off/name lines from a cleaned body. */
export function stripGreetingAndSignoff(text: string): string {
  const lines = text.split('\n');
  while (lines.length && !lines[0].trim()) lines.shift();
  if (lines.length && GREETING_RE.test(lines[0].trim())) lines.shift();
  // drop trailing blank + name lines after a sign-off
  let cut = false;
  for (let i = lines.length - 1; i >= Math.max(0, lines.length - 5); i--) {
    if (SIGNOFF_RE.test(lines[i].trim())) {
      lines.splice(i);
      cut = true;
      break;
    }
  }
  if (!cut) {
    // bare name line at the end ("…\n\nPriya")
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    const last = lines[lines.length - 1]?.trim() ?? '';
    if (lines.length > 2 && !lines[lines.length - 2].trim() && /^[A-Z][\w.'-]*(\s+[A-Z][\w.'-]*){0,2}$/.test(last)) lines.pop();
  }
  return lines.join('\n').trim();
}

const ROLE_LOCAL = /^(no-?reply|do-?not-?reply|donotreply|info|support|billing|invoices?|accounts?|notifications?|notify|hello|hi|contact|team|admin|sales|mail|mailer|alerts?|updates?|news|newsletters?|service|customerservice|help|helpdesk|orders?|bookings?|reservations?|receipts?|marketing|hr|jobs|careers|security|feedback|office|reception|enquiries|inquiries|press|legal|finance|payments?|payroll|it|ops|bounce|postmaster)$/i;

export function firstName(name: string | null | undefined, address?: string): string {
  const n = (name ?? '').replace(/["']/g, '').trim();
  const localPart = (address ?? '').split('@')[0] ?? '';
  if (localPart && ROLE_LOCAL.test(localPart.replace(/[._+-].*$/, ''))) return '';
  if (n && !n.includes('@')) {
    // "Shah, Priya" → Priya
    if (/^[^,]+,\s*\S+/.test(n)) return capitalize(n.split(',')[1].trim().split(/\s+/)[0]);
    const first = n.split(/\s+/)[0];
    if (/^(mr|mrs|ms|dr|prof)\.?$/i.test(first)) return n.split(/\s+/).slice(0, 2).join(' ');
    return first;
  }
  const local = (address ?? n).split('@')[0] ?? '';
  if (!local || /^(no-?reply|info|support|billing|notifications?|hello|contact|team|admin|sales|mail|alerts?|updates?|news)$/i.test(local)) return '';
  const part = local.split(/[._-]/)[0];
  return part && /^[a-z]+$/i.test(part) ? capitalize(part) : '';
}

export function capitalize(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

export function isNoReplyAddress(address: string): boolean {
  return /(^|[._-])(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|notifications?|bounce|alerts?)([._+-]|@)/i.test(address);
}

/* ───────────── Formatting ───────────── */

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Tue 15 Sep 2026" */
export function formatDay(ms: number, withYear = true): string {
  const d = new Date(ms);
  return `${DAY[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}${withYear ? ' ' + d.getFullYear() : ''}`;
}

/** "Tue 15 Sep 2026, 10:15" */
export function formatDateTime(ms: number, withYear = true): string {
  const d = new Date(ms);
  return `${formatDay(ms, withYear)}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** "3pm" / "3:30pm" */
export function formatTime(d: Date): string {
  const h = d.getHours();
  const m = d.getMinutes();
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? ':' + String(m).padStart(2, '0') : ''}${h < 12 ? 'am' : 'pm'}`;
}

export function formatMoney(n: number, currency = '$'): string {
  const fixed = Math.abs(n % 1) > 0.001 ? n.toFixed(2) : String(Math.round(n));
  const [int, dec] = fixed.split('.');
  const withSep = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const sym = currency.length === 1 ? currency : '';
  const suffix = currency.length > 1 ? ' ' + currency : '';
  return `${sym}${withSep}${dec ? '.' + dec : ''}${suffix}`;
}

export function uniqueBy<T>(items: T[], key: (t: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((i) => {
    const k = key(i);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export function jaccard(a: string, b: string): number {
  const sa = new Set(contentTokens(a));
  const sb = new Set(contentTokens(b));
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}

export function ensureTerminalPunctuation(s: string): string {
  const t = s.trim();
  if (!t) return t;
  return /[.!?:;…)"']$/.test(t) ? t : t + '.';
}

export function normalizeSpaces(s: string): string {
  return s.replace(/[ \t]{2,}/g, ' ').replace(/\s+([,.!?;:])(?=\s|$)/g, '$1').trim();
}
