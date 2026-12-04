/**
 * Council brokerage briefings, and the offer that answers one.
 *
 * Leicester City Council's Brokerage Team sends each package of care to providers as an email from
 * ASC-Brokerage@leicester.gov.uk with the details in an attached "Package Briefing" (RTF). The provider answers with
 * an offer. Whatever the offer says is exactly what Brokerage tell the family, so the reply is drafted here and
 * always left for a person to check and send: nothing in this file sends anything.
 *
 * Shared by the server (which reads the attachment) and the web app (which draws the offer into the composer), so
 * the two can never disagree about what a briefing said.
 */

export type BriefingDay = 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday' | 'Sunday';
export const BRIEFING_DAYS: readonly BriefingDay[] = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export interface BriefingCall {
  /** Call number as the briefing numbers it (1-based). */
  n: number;
  /** As written in the briefing, e.g. "Morning call (7am to 10am)". */
  band: string;
  /** "07:00 am to 10:00 am"; null when the band carries no times. */
  window: string | null;
  /** "Morning visit", "Lunch visit", "Tea visit", "Bedtime visit" — what the start line says. */
  visit: string | null;
  /** Minutes per call, null when unreadable. */
  minutes: number | null;
  carers: number | null;
  /** Days the call is needed; empty when the briefing did not say. */
  days: BriefingDay[];
}

export interface Briefing {
  /** Care First ID ("Social Care Reference"). */
  reference: string | null;
  postcode: string | null;
  /** URGENT / STANDARD / Hospital Discharge … as the email states it. */
  urgency: string | null;
  /** "04/12/26 13:00" — the response deadline, as written. */
  deadline: string | null;
  /** "Female Worker", "Male Worker", "No Preference" … */
  carerGender: string | null;
  calls: BriefingCall[];
  sleepIn: boolean;
  liveIn: boolean;
  /** First name of the officer who sent it, for "Dear …". */
  officer: string | null;
  /** Things a person must look at before sending (unreadable fields, sleep-ins…). */
  warnings: string[];
}

export interface BriefingResponse {
  messageId: string;
  isBriefing: boolean;
  /** The attachment it was read from. */
  source: { attachmentId: string; filename: string } | null;
  briefing: Briefing | null;
  /** Company name for the offer, from the mailbox the briefing arrived in. */
  company: string | null;
}

/* ───────────────────────── recognising one ───────────────────────── */

const BROKERAGE_SENDER = /brokerage/i;
const COUNCIL_DOMAIN = /@leicester\.gov\.uk$/i;
/** Replies, awards and cancellations come from the same address but are not requests. */
const NOT_A_REQUEST = /^\s*(re|fw|fwd)\s*:|awarded|cancel|withdrawn|no longer required|filled|closed/i;

export function looksLikeBriefingEmail(m: { from: { address: string; name?: string }; subject: string; text?: string | null; snippet?: string }): boolean {
  const addr = (m.from.address || '').trim();
  if (!COUNCIL_DOMAIN.test(addr) || !(BROKERAGE_SENDER.test(addr) || BROKERAGE_SENDER.test(m.from.name ?? ''))) return false;
  if (NOT_A_REQUEST.test(m.subject)) return false;
  const body = `${m.text ?? ''} ${m.snippet ?? ''}`;
  return /package briefing/i.test(body) || /\bLE\d{1,2}\s*\d[A-Z]{2}\b/i.test(m.subject);
}

/* ───────────────────────── reading the email ───────────────────────── */

const POSTCODE = /\b(LE\d{1,2}|[A-Z]{1,2}\d[A-Z\d]?)\s*(\d[A-Z]{2})\b/i;

export function readBriefingEmail(subject: string, text: string): Pick<Briefing, 'reference' | 'postcode' | 'urgency' | 'deadline' | 'officer'> {
  const pc = subject.match(POSTCODE);
  const ref = subject.match(/\b(\d{5,8})\b/);
  const urgency =
    text.match(/This request is an?\s+([A-Za-z][A-Za-z -]{2,40}?)\s+request/i)?.[1]?.trim() ?? subject.match(/\b(URGENT|STANDARD)\b/i)?.[1]?.toUpperCase() ?? null;
  const deadline = text.match(/deadline for response is\s*-?\s*([^\n.]+?)(?:\.\s|\.$|\n|$)/i)?.[1]?.trim() ?? null;
  const officer = text.match(/\b(?:Kind |Best |Many )?(?:regards|thanks)[,.!]?[ \t]*\r?\n\s*([A-Z][a-zA-Z'-]+)/i)?.[1] ?? null;
  return {
    reference: ref?.[1] ?? null,
    postcode: pc ? `${pc[1].toUpperCase()} ${pc[2].toUpperCase()}` : null,
    urgency,
    deadline,
    officer,
  };
}

/* ───────────────────────── reading the attachment ───────────────────────── */

/** The attachment's text as cells: table cells, paragraph by paragraph, in reading order. */
export function briefingCells(text: string): string[] {
  return text
    .split(/\s*\|\s*|\r?\n|\t/)
    .map((c) => c.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();

function valueAfter(cells: string[], label: RegExp, from = 0, to = cells.length): string | null {
  for (let i = from; i < to; i++) {
    const c = cells[i];
    const m = c.match(label);
    if (!m) continue;
    // "Label: value" in one cell, or the label alone with the value in the next.
    const rest = c.slice((m.index ?? 0) + m[0].length).trim();
    if (rest) return rest;
    const next = cells[i + 1];
    if (next !== undefined && i + 1 < to) return next;
  }
  return null;
}

const CALL_HEADER = /(?:^|[-–]\s*)Call\s+(\d+)\s*$/i;
const YES_NO = /^(yes|no)$/i;

export function parseBriefingCells(cells: string[]): Omit<Briefing, 'urgency' | 'deadline' | 'officer'> {
  const warnings: string[] = [];
  const reference = valueAfter(cells, /^Social Care Reference:?/i)?.match(/\d{3,}/)?.[0] ?? null;
  const pcRaw = valueAfter(cells, /^The Person.?s Postcode:?/i);
  const pc = pcRaw?.match(POSTCODE);
  const carerGender = valueAfter(cells, /^Gender of Care Worker:?/i);

  const headers: { n: number; at: number }[] = [];
  cells.forEach((c, i) => {
    const m = c.match(CALL_HEADER);
    if (m && !/required/i.test(c) && !/duration/i.test(c)) headers.push({ n: Number(m[1]), at: i });
  });

  const calls: BriefingCall[] = [];
  headers.forEach((h, k) => {
    const end = headers[k + 1]?.at ?? cells.length;
    // A segment stops at the next call, or where sleep-in / live-in / totals begin.
    let stop = end;
    for (let i = h.at + 1; i < end; i++) {
      if (/^(Is a Call \d+ required|Sleep In Service|Live-In Service|Grand Total)/i.test(cells[i])) {
        stop = i;
        break;
      }
    }
    const seg = cells.slice(h.at + 1, stop);
    const dayIdx = seg.map((c, i) => [c, i] as const).filter(([c]) => (BRIEFING_DAYS as readonly string[]).includes(c));
    const days: BriefingDay[] = [];
    if (dayIdx.length) {
      const afterDays = seg.slice(dayIdx[dayIdx.length - 1][1] + 1).filter((c) => YES_NO.test(c)).slice(0, dayIdx.length);
      if (afterDays.length === dayIdx.length) dayIdx.forEach(([d], i) => /yes/i.test(afterDays[i]) && days.push(d as BriefingDay));
    }
    const band = valueAfter(seg, /^Requested time(?: band)?:?/i) ?? '';
    const minutes = parseDuration(valueAfter(seg, /^Call\s*\d+\s*[–-]?\s*Duration:?/i) ?? valueAfter(seg, /^Duration:?/i));
    const carersRaw = valueAfter(seg, /^Number of Carers:?/i);
    const carers = carersRaw && /\d/.test(carersRaw) ? Number(carersRaw.match(/\d+/)![0]) : null;
    if (!band) warnings.push(`Call ${h.n}: the time band could not be read.`);
    if (minutes == null) warnings.push(`Call ${h.n}: the duration could not be read.`);
    if (carers == null) warnings.push(`Call ${h.n}: the number of carers could not be read.`);
    calls.push({ n: h.n, band, window: timeWindow(band), visit: visitName(band), minutes, carers, days });
  });
  if (!calls.length) warnings.push('No calls could be read from the briefing. Check the attachment.');

  const sleepIn = /^yes/i.test(valueAfter(cells, /^Is a Sleep-?In service required/i) ?? '');
  const liveIn = /^yes/i.test(valueAfter(cells, /^Is a Live-?In service required/i) ?? '');
  if (sleepIn) warnings.push('A sleep-in service is requested: add it to the offer.');
  if (liveIn) warnings.push('A live-in service is requested: add it to the offer.');

  return {
    reference,
    postcode: pc ? `${pc[1].toUpperCase()} ${pc[2].toUpperCase()}` : (pcRaw?.trim() || null),
    carerGender,
    calls,
    sleepIn,
    liveIn,
    warnings,
  };
}

/* ───────────────────────── small readers ───────────────────────── */

export function parseDuration(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const hm = raw.match(/(\d{1,2})\s*:\s*(\d{2})/);
  if (hm) return Number(hm[1]) * 60 + Number(hm[2]);
  const mins = raw.match(/(\d+)\s*(?:min|mins|minutes)\b/i);
  if (mins) return Number(mins[1]);
  const hrs = raw.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/i);
  if (hrs) return Math.round(Number(hrs[1]) * 60);
  return null;
}

/** 30 → "30 Mins", 60 → "1 Hour", 210 → "3 Hours 30 Mins" — the way the offers write it. */
export function formatDuration(minutes: number | null): string {
  if (minutes == null) return '[duration]';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  const parts: string[] = [];
  if (h) parts.push(`${h} Hour${h > 1 ? 's' : ''}`);
  if (m || !h) parts.push(`${m} Mins`);
  return parts.join(' ');
}

function clock(h: number, m: number, ap?: string): string {
  let hh = h;
  let suffix = ap?.toLowerCase();
  if (!suffix) {
    suffix = hh >= 12 ? 'pm' : 'am';
    if (hh > 12) hh -= 12;
  }
  if (hh === 0) hh = 12;
  return `${String(hh).padStart(2, '0')}:${String(m).padStart(2, '0')} ${suffix}`;
}

/** "Morning call (7am to 10am)" → "07:00 am to 10:00 am"; "between 10:00 and 11:00" → "10:00 am to 11:00 am". */
export function timeWindow(band: string): string | null {
  const ampm = band.match(/(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\s*(?:to|-|–|and)\s*(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)/i);
  if (ampm) return `${clock(Number(ampm[1]), Number(ampm[2] ?? 0), ampm[3])} to ${clock(Number(ampm[4]), Number(ampm[5] ?? 0), ampm[6])}`;
  const h24 = band.match(/(\d{1,2})[:.](\d{2})\s*(?:to|-|–|and)\s*(\d{1,2})[:.](\d{2})/);
  if (h24) return `${clock(Number(h24[1]), Number(h24[2]))} to ${clock(Number(h24[3]), Number(h24[4]))}`;
  const single = band.match(/(\d{1,2})[:.](\d{2})/);
  if (single) return clock(Number(single[1]), Number(single[2]));
  return null;
}

export function visitName(band: string): string | null {
  const b = norm(band);
  if (/morning|breakfast/.test(b)) return 'Morning visit';
  if (/lunch/.test(b)) return 'Lunch visit';
  if (/tea|afternoon/.test(b)) return 'Tea visit';
  if (/bed|night|evening/.test(b)) return 'Bedtime visit';
  return null;
}

export function daysPhrase(days: BriefingDay[]): string {
  if (!days.length || days.length === 7) return 'daily';
  const weekdays = BRIEFING_DAYS.slice(0, 5);
  if (days.length === 5 && weekdays.every((d) => days.includes(d))) return 'Monday to Friday';
  if (days.length === 2 && days.includes('Saturday') && days.includes('Sunday')) return 'weekends';
  return days.join(', ');
}

const NUMBER_WORDS = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'];

/** "One Female Carer will visit the person." / "Two Male Carers will visit the person." */
export function staffLine(carers: number, gender: string | null): string {
  const g = norm(gender ?? '');
  const who = /female/.test(g) ? 'Female ' : /\bmale\b/.test(g) ? 'Male ' : '';
  const count = NUMBER_WORDS[carers] ?? String(carers);
  return `${count} ${who}Carer${carers === 1 ? '' : 's'} will visit the person.`;
}

/** The company name an offer goes out under, from the mailbox the briefing arrived in. */
export function companyFor(account: { email: string; displayName?: string | null }): string {
  const domain = account.email.split('@')[1]?.toLowerCase() ?? '';
  if (domain.includes('ndhcare')) return 'NDH Care';
  if (domain.includes('wyville')) return 'Wyville Home Care';
  const name = (account.displayName ?? '').split(/\s+-\s+/).pop()?.trim();
  return name || domain;
}

/* ───────────────────────── the offer ───────────────────────── */

export interface OfferOptions {
  company: string;
  /** The day the package can start, ISO yyyy-mm-dd. Never "ASAP": Brokerage read that as the next call. */
  startDate: string | null;
  /** The first visit that will be covered, e.g. "Morning visit". */
  startVisit: string | null;
  /** Start only after the provider's own initial assessment. */
  afterAssessment: boolean;
  /** Calls left out of the offer (by number). */
  skipCalls?: number[];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const MISSING = (what: string) => `<span style="background:#fff3a3">[${esc(what)}]</span>`;

const ORDINAL = (d: number) => (d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function parseIsoDate(iso: string | null): Date | null {
  const m = iso?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "07/12/2026" */
export function ukDate(iso: string | null): string | null {
  const d = parseIsoDate(iso);
  if (!d) return null;
  return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
}

/** "Monday 7th December" */
export function longDate(iso: string | null): string | null {
  const d = parseIsoDate(iso);
  if (!d) return null;
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()}${ORDINAL(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]}`;
}

/**
 * The offer email body, in the provider's own template, with the field labels in bold.
 *
 * Anything that could not be read is left as a highlighted [placeholder] — never guessed — so it cannot go out
 * unnoticed.
 */
export function buildOfferHtml(b: Briefing, o: OfferOptions): string {
  const calls = b.calls.filter((c) => !o.skipCalls?.includes(c.n));
  const carers = Math.max(0, ...calls.map((c) => c.carers ?? 0));
  const greeting = `Dear ${esc(b.officer ?? 'Brokerage Team')},`;
  const p = (html: string) => `<div>${html}</div>`;
  const blank = '<div><br></div>';

  const callLines = calls.length
    ? calls.map((c, i) => {
        const window = c.window ? esc(c.window) : MISSING(c.band || 'call time');
        return p(`<b>Call ${i + 1}:</b> ${window} - ${c.minutes != null ? esc(formatDuration(c.minutes)) : MISSING('duration')} (${esc(daysPhrase(c.days))})`);
      })
    : [p(`<b>Call 1:</b> ${MISSING('call time')} - ${MISSING('duration')} (${MISSING('days')})`)];

  const date = o.afterAssessment ? longDate(o.startDate) : ukDate(o.startDate);
  const startLine = o.afterAssessment
    ? `<b>Date POC can be commenced:</b> Available to start package from ${date ? esc(date) : MISSING('start date')} following initial assessment.`
    : `<b>Date POC can be commenced:</b> ${date ? esc(date) : MISSING('start date')} ${o.startVisit ? esc(o.startVisit) : MISSING('first visit')} we can start the package of care.`;

  return [
    p(greeting),
    blank,
    p('I would like to submit the package of care for,'),
    blank,
    p(`<b>Care first ID:</b> ${b.reference ? esc(b.reference) : MISSING('Care First ID')}`),
    p(`<b>Post Code:</b> ${b.postcode ? esc(b.postcode) : MISSING('postcode')}`),
    p(`${calls.length || MISSING('N')} call${calls.length === 1 ? '' : 's'} with ${carers || MISSING('N')} carer.`),
    p(`<b>Company Name:</b> ${esc(o.company)}`),
    blank,
    p('<b>We are able to provide the following: (fully flexible)</b>'),
    ...callLines,
    blank,
    p('<b>Care staff that shall be provided:</b>'),
    p(carers ? esc(staffLine(carers, b.carerGender)) : MISSING('number and gender of carers')),
    p('All staff are competent to meet the client needs.'),
    blank,
    p(startLine),
  ].join('');
}
