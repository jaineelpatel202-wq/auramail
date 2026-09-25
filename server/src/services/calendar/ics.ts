/**
 * Reading iCalendar (RFC 5545) out of email: the invitations Outlook, Google, Apple and NHSmail send.
 *
 * Deliberately small and dependency-free — it reads what an invitation needs (what, when, who, and whether this is an
 * update or a cancellation) and ignores the rest of the spec. Anything it can't make sense of is skipped rather than
 * guessed at, because this input arrives from strangers.
 */

export interface IcsPerson {
  email: string;
  name?: string;
  /** PARTSTAT: what they have answered so far */
  status?: 'accepted' | 'declined' | 'tentative' | 'needs-action';
  optional?: boolean;
}

export interface IcsEvent {
  uid: string;
  sequence: number;
  summary: string;
  description?: string;
  location?: string;
  /** epoch ms */
  start: number;
  end: number;
  allDay: boolean;
  organizer?: IcsPerson;
  attendees: IcsPerson[];
  cancelled: boolean;
  /** the event repeats; AuraMail shows the first occurrence and says so */
  recurring: boolean;
}

export interface IcsCalendar {
  method: 'REQUEST' | 'REPLY' | 'CANCEL' | 'PUBLISH' | 'COUNTER' | 'REFRESH' | 'ADD' | 'DECLINECOUNTER' | 'NONE';
  events: IcsEvent[];
}

interface Line {
  name: string;
  params: Map<string, string>;
  value: string;
}

/** Undo the 75-octet folding, then split each line into name, parameters and value. */
function parseLines(text: string): Line[] {
  const unfolded = text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
  const out: Line[] = [];
  for (const raw of unfolded.split('\n')) {
    const line = raw.trimEnd();
    if (!line) continue;
    const colon = splitOutsideQuotes(line);
    if (colon < 0) continue;
    const head = line.slice(0, colon);
    const value = line.slice(colon + 1);
    const [name, ...paramParts] = head.split(';');
    const params = new Map<string, string>();
    for (const p of paramParts) {
      const eq = p.indexOf('=');
      if (eq < 0) continue;
      params.set(p.slice(0, eq).toUpperCase(), p.slice(eq + 1).replace(/^"|"$/g, ''));
    }
    out.push({ name: name.toUpperCase(), params, value });
  }
  return out;
}

/** Index of the first colon that isn't inside a quoted parameter (CN="A:B" is legal). */
function splitOutsideQuotes(line: string): number {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') quoted = !quoted;
    else if (c === ':' && !quoted) return i;
  }
  return -1;
}

/** TEXT values escape backslash, semicolon, comma and newline. */
function unescapeText(value: string): string {
  return value.replace(/\\([\\;,nN])/g, (_m, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

/**
 * Wall-clock time in an IANA zone → epoch ms, using Intl rather than a timezone library: format a first guess in that
 * zone, measure how far off it is, and correct. Two passes settle the DST boundary cases.
 */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string): number {
  let guess = Date.UTC(y, mo - 1, d, h, mi, s);
  for (let i = 0; i < 2; i++) {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(new Date(guess));
    const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0');
    const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
    const diff = Date.UTC(y, mo - 1, d, h, mi, s) - asUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** DTSTART/DTEND → epoch ms. Handles UTC (Z), a TZID, floating local time, and whole-day VALUE=DATE. */
export function parseIcsDate(line: Line, fallbackZone?: string): { ms: number; allDay: boolean } | null {
  const v = line.value.trim();
  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/.exec(v);
  if (dateOnly || line.params.get('VALUE') === 'DATE') {
    const m = dateOnly ?? /^(\d{4})(\d{2})(\d{2})/.exec(v);
    if (!m) return null;
    return { ms: Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])), allDay: true };
  }
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/.exec(v);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  if (m[7] === 'Z') return { ms: Date.UTC(y, mo - 1, d, h, mi, s), allDay: false };
  const tz = line.params.get('TZID') ?? fallbackZone;
  if (tz && isValidTimeZone(tz)) return { ms: zonedToUtc(y, mo, d, h, mi, s, tz), allDay: false };
  // Floating time (no zone, or one we don't recognise): read it as UTC rather than invent an offset
  return { ms: Date.UTC(y, mo - 1, d, h, mi, s), allDay: false };
}

function person(line: Line): IcsPerson | null {
  const email = line.value.trim().replace(/^mailto:/i, '').replace(/^["']|["']$/g, '');
  if (!/^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/.test(email)) return null;
  const partstat = (line.params.get('PARTSTAT') ?? '').toUpperCase();
  const status = partstat === 'ACCEPTED' ? 'accepted' : partstat === 'DECLINED' ? 'declined' : partstat === 'TENTATIVE' ? 'tentative' : partstat ? 'needs-action' : undefined;
  const name = line.params.get('CN')?.trim();
  return {
    email,
    ...(name ? { name: unescapeText(name) } : {}),
    ...(status ? { status } : {}),
    ...(line.params.get('ROLE') === 'OPT-PARTICIPANT' ? { optional: true } : {}),
  };
}

const DEFAULT_MINUTES = 30;
const MAX_EVENTS = 50;

/** Parse one iCalendar document. Returns no events rather than throwing when the input is not usable. */
export function parseIcs(text: string): IcsCalendar {
  if (!text || text.length > 2_000_000 || !/BEGIN:VCALENDAR/i.test(text)) return { method: 'NONE', events: [] };
  const lines = parseLines(text);
  let method: IcsCalendar['method'] = 'NONE';
  const events: IcsEvent[] = [];
  let current: Partial<IcsEvent> & { attendees: IcsPerson[]; duration?: number } = { attendees: [] };
  let depth = 0; // ignore everything inside VTIMEZONE / VALARM

  for (const line of lines) {
    if (line.name === 'METHOD' && depth === 0) {
      const m = line.value.trim().toUpperCase();
      if (['REQUEST', 'REPLY', 'CANCEL', 'PUBLISH', 'COUNTER', 'REFRESH', 'ADD', 'DECLINECOUNTER'].includes(m)) method = m as IcsCalendar['method'];
      continue;
    }
    if (line.name === 'BEGIN') {
      if (line.value.toUpperCase() === 'VEVENT') {
        current = { attendees: [] };
        depth = 1;
      } else if (depth > 0) depth++;
      continue;
    }
    if (line.name === 'END') {
      if (line.value.toUpperCase() === 'VEVENT' && depth === 1) {
        depth = 0;
        const { uid, start } = current;
        if (uid && typeof start === 'number') {
          const end = typeof current.end === 'number' ? current.end : start + (current.duration ?? (current.allDay ? 86_400_000 : DEFAULT_MINUTES * 60_000));
          events.push({
            uid,
            sequence: current.sequence ?? 0,
            summary: current.summary || '(no subject)',
            ...(current.description ? { description: current.description } : {}),
            ...(current.location ? { location: current.location } : {}),
            start,
            end: end > start ? end : start + (current.allDay ? 86_400_000 : DEFAULT_MINUTES * 60_000),
            allDay: !!current.allDay,
            ...(current.organizer ? { organizer: current.organizer } : {}),
            attendees: current.attendees,
            cancelled: !!current.cancelled,
            recurring: !!current.recurring,
          });
        }
        if (events.length >= MAX_EVENTS) break;
      } else if (depth > 0) depth--;
      continue;
    }
    if (depth !== 1) continue; // inside VTIMEZONE/VALARM, or outside any event

    switch (line.name) {
      case 'UID':
        current.uid = line.value.trim().slice(0, 500);
        break;
      case 'SEQUENCE':
        current.sequence = Math.max(0, Math.min(1_000_000, Number(line.value.trim()) || 0));
        break;
      case 'SUMMARY':
        current.summary = unescapeText(line.value).trim().slice(0, 500);
        break;
      case 'DESCRIPTION':
        current.description = unescapeText(line.value).trim().slice(0, 10_000);
        break;
      case 'LOCATION':
        current.location = unescapeText(line.value).trim().slice(0, 1_000);
        break;
      case 'DTSTART': {
        const d = parseIcsDate(line);
        if (d) {
          current.start = d.ms;
          current.allDay = d.allDay;
        }
        break;
      }
      case 'DTEND': {
        const d = parseIcsDate(line);
        if (d) current.end = d.ms;
        break;
      }
      case 'DURATION':
        current.duration = parseDuration(line.value.trim());
        break;
      case 'ORGANIZER': {
        const p = person(line);
        if (p) current.organizer = p;
        break;
      }
      case 'ATTENDEE': {
        const p = person(line);
        if (p && current.attendees.length < 200 && !current.attendees.some((a) => a.email.toLowerCase() === p.email.toLowerCase())) current.attendees.push(p);
        break;
      }
      case 'STATUS':
        if (line.value.trim().toUpperCase() === 'CANCELLED') current.cancelled = true;
        break;
      case 'RRULE':
        current.recurring = true;
        break;
    }
  }
  return { method, events };
}

/** ISO 8601 duration (PT1H30M, P1D) → milliseconds; null when unreadable. */
export function parseDuration(value: string): number | undefined {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value);
  if (!m) return undefined;
  const [, sign, w, d, h, mi, s] = m;
  const ms = (Number(w ?? 0) * 604_800 + Number(d ?? 0) * 86_400 + Number(h ?? 0) * 3_600 + Number(mi ?? 0) * 60 + Number(s ?? 0)) * 1000;
  return sign === '-' ? -ms : ms;
}

/** Does this attachment look like a calendar invitation? */
export function looksLikeCalendar(filename: string, contentType: string): boolean {
  const ct = (contentType ?? '').toLowerCase();
  return ct.startsWith('text/calendar') || ct === 'application/ics' || /\.ics$/i.test(filename ?? '');
}
