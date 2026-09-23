/** OWNER: Agent D (platform). Calendar: pre-filled template links, direct event creation (Google / Microsoft Graph), ICS. */
import crypto from 'node:crypto';
import type { CalendarEventDraft, CreateCalendarEventResponse } from '@shared/types';
import { HttpError } from '../../lib/http';
import { getIntegration } from './store';
import { ensureOk, providerFetch } from './oauth';

export type CalendarProvider = 'google' | 'microsoft' | 'link';

const DAY = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');

/** Normalised event times. All-day dates are taken literally from the ISO string (no timezone shift); end is exclusive. */
export interface ResolvedTimes {
  allDay: boolean;
  start: Date;
  end: Date;
  /** YYYY-MM-DD, all-day only */
  startDate: string;
  endDate: string;
}

function datePart(iso: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso.trim());
  if (m) return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

const isoDay = (utcMidnight: number) => {
  const d = new Date(utcMidnight);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

export function resolveTimes(event: CalendarEventDraft): ResolvedTimes {
  if (event.allDay) {
    const s = datePart(event.start);
    if (s === null) throw new HttpError(400, 'Event start is not a valid date');
    let e = event.end ? datePart(event.end) : null;
    if (e === null || e <= s) e = s + DAY;
    return { allDay: true, start: new Date(s), end: new Date(e), startDate: isoDay(s), endDate: isoDay(e) };
  }
  const s = Date.parse(event.start);
  if (Number.isNaN(s)) throw new HttpError(400, 'Event start is not a valid date/time');
  let e = event.end ? Date.parse(event.end) : NaN;
  if (Number.isNaN(e) || e <= s) e = s + 60 * 60_000;
  return { allDay: false, start: new Date(s), end: new Date(e), startDate: '', endDate: '' };
}

/** 20260920T150000Z */
export const utcStamp = (d: Date) =>
  `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
const compactDate = (ymd: string) => ymd.replace(/-/g, '');

export function googleTemplateUrl(event: CalendarEventDraft): string {
  const t = resolveTimes(event);
  const dates = t.allDay ? `${compactDate(t.startDate)}/${compactDate(t.endDate)}` : `${utcStamp(t.start)}/${utcStamp(t.end)}`;
  const params = new URLSearchParams({ action: 'TEMPLATE', text: event.title || 'Event', dates });
  if (event.description) params.set('details', event.description.slice(0, 1500));
  if (event.location) params.set('location', event.location);
  return `https://calendar.google.com/calendar/render?${params.toString().replace(/\+/g, '%20')}`;
}

export function outlookTemplateUrl(event: CalendarEventDraft): string {
  const t = resolveTimes(event);
  const params = new URLSearchParams({
    path: '/calendar/action/compose',
    rru: 'addevent',
    subject: event.title || 'Event',
    startdt: t.allDay ? t.startDate : t.start.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    enddt: t.allDay ? t.endDate : t.end.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    allday: String(t.allDay),
  });
  if (event.description) params.set('body', event.description.slice(0, 1500));
  if (event.location) params.set('location', event.location);
  return `https://outlook.live.com/calendar/0/deeplink/compose?${params.toString().replace(/\+/g, '%20')}`;
}

export function templateUrlFor(provider: CalendarProvider, event: CalendarEventDraft): string {
  return provider === 'microsoft' ? outlookTemplateUrl(event) : googleTemplateUrl(event);
}

/** IANA zone names only (e.g. "Europe/Berlin") — used as a hint for all-day / display time zone. */
const safeZone = (tz?: string) => (tz && /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(tz) ? tz : undefined);

async function createGoogleEvent(userId: string, event: CalendarEventDraft, timeZone?: string): Promise<string | undefined> {
  const t = resolveTimes(event);
  const body: Record<string, unknown> = {
    summary: event.title || 'Event',
    description: event.description || undefined,
    location: event.location || undefined,
    start: t.allDay ? { date: t.startDate } : { dateTime: t.start.toISOString(), ...(timeZone ? { timeZone } : {}) },
    end: t.allDay ? { date: t.endDate } : { dateTime: t.end.toISOString(), ...(timeZone ? { timeZone } : {}) },
  };
  const res = await providerFetch(userId, 'google', 'https://www.googleapis.com/calendar/v3/calendars/primary/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  await ensureOk(res, 'Google Calendar');
  const json = (await res.json()) as { htmlLink?: string };
  return json.htmlLink;
}

async function createMicrosoftEvent(userId: string, event: CalendarEventDraft, timeZone?: string): Promise<string | undefined> {
  const t = resolveTimes(event);
  const zone = t.allDay ? (timeZone ?? 'UTC') : 'UTC';
  const local = (d: Date) => d.toISOString().slice(0, 19);
  const body = {
    subject: event.title || 'Event',
    body: { contentType: 'text', content: event.description ?? '' },
    start: { dateTime: t.allDay ? `${t.startDate}T00:00:00` : local(t.start), timeZone: zone },
    end: { dateTime: t.allDay ? `${t.endDate}T00:00:00` : local(t.end), timeZone: zone },
    isAllDay: t.allDay,
    ...(event.location ? { location: { displayName: event.location } } : {}),
  };
  const res = await providerFetch(userId, 'microsoft', 'https://graph.microsoft.com/v1.0/me/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  await ensureOk(res, 'Outlook Calendar');
  const json = (await res.json()) as { webLink?: string };
  return json.webLink;
}

export async function createCalendarEvent(
  userId: string,
  provider: CalendarProvider,
  event: CalendarEventDraft,
  timeZone?: string,
): Promise<CreateCalendarEventResponse & { error?: string }> {
  const templateUrl = templateUrlFor(provider, event); // validates dates (400 on garbage)
  if (provider === 'link' || !getIntegration(userId, provider)) return { created: false, templateUrl };
  const zone = safeZone(timeZone);
  try {
    const htmlLink = provider === 'google' ? await createGoogleEvent(userId, event, zone) : await createMicrosoftEvent(userId, event, zone);
    return { created: true, htmlLink, templateUrl };
  } catch (err) {
    // Fall back to the template link so the user can still add the event manually.
    const message = (err as Error).message;
    console.warn(`[calendar] ${provider} event creation failed:`, message);
    return { created: false, templateUrl, error: message };
  }
}

/* ───────────── ICS (RFC 5545) ───────────── */

export function escapeIcsText(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
}

/** Fold content lines at 75 octets without splitting UTF-8 sequences; continuation lines start with a space. */
export function foldIcsLine(line: string): string {
  const out: string[] = [];
  let current = '';
  let bytes = 0;
  for (const ch of line) {
    const len = Buffer.byteLength(ch);
    if (bytes + len > 75) {
      out.push(current);
      current = ' ';
      bytes = 1;
    }
    current += ch;
    bytes += len;
  }
  out.push(current);
  return out.join('\r\n');
}

export interface IcsInviteOptions {
  /** PUBLISH = "here's an event"; REQUEST = a real invitation; CANCEL = calling it off */
  method?: 'PUBLISH' | 'REQUEST' | 'CANCEL' | 'REPLY';
  /** stable across updates and cancellations of the same meeting */
  uid?: string;
  /** bumped on every update so clients accept the newer copy */
  sequence?: number;
  organizer?: { name?: string; email: string };
  attendees?: { name?: string; email: string; optional?: boolean; partstat?: string }[];
}

/** ORGANIZER / ATTENDEE property, e.g. `ATTENDEE;CN="Dr Patel";ROLE=REQ-PARTICIPANT;RSVP=TRUE:mailto:a@nhs.net` */
function personLine(kind: 'ORGANIZER' | 'ATTENDEE', p: { name?: string; email: string; optional?: boolean; partstat?: string }, method: string): string {
  const params: string[] = [];
  // CN is a quoted string: double quotes, control characters and the param separators can't appear inside it
  const name = p.name?.replace(/[\u0000-\u001F\u007F\u2028\u2029"\\;:,]+/g, ' ').trim();
  if (name) params.push(`CN="${name}"`);
  if (kind === 'ATTENDEE') {
    params.push(`ROLE=${p.optional ? 'OPT-PARTICIPANT' : 'REQ-PARTICIPANT'}`);
    // A REPLY says what this person answered; a REQUEST asks
    if (p.partstat) params.push(`PARTSTAT=${p.partstat}`);
    else if (method === 'REQUEST') params.push('PARTSTAT=NEEDS-ACTION', 'RSVP=TRUE');
  }
  return `${kind}${params.length ? `;${params.join(';')}` : ''}:mailto:${p.email}`;
}

export function buildIcs(event: CalendarEventDraft, now = new Date(), invite: IcsInviteOptions = {}): string {
  const t = resolveTimes(event);
  const method = invite.method ?? 'PUBLISH';
  const uid = invite.uid ?? `${crypto.randomUUID()}@auramail.local`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AuraMail//AuraMail Calendar//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${method}`,
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${utcStamp(now)}`,
    `SEQUENCE:${invite.sequence ?? 0}`,
    t.allDay ? `DTSTART;VALUE=DATE:${compactDate(t.startDate)}` : `DTSTART:${utcStamp(t.start)}`,
    t.allDay ? `DTEND;VALUE=DATE:${compactDate(t.endDate)}` : `DTEND:${utcStamp(t.end)}`,
    `SUMMARY:${escapeIcsText(event.title || 'Event')}`,
  ];
  if (event.description) lines.push(`DESCRIPTION:${escapeIcsText(event.description)}`);
  if (event.location) lines.push(`LOCATION:${escapeIcsText(event.location)}`);
  if (invite.organizer) lines.push(personLine('ORGANIZER', invite.organizer, method));
  for (const a of invite.attendees ?? []) lines.push(personLine('ATTENDEE', a, method));
  lines.push(method === 'CANCEL' ? 'STATUS:CANCELLED' : 'STATUS:CONFIRMED', 'TRANSP:OPAQUE', 'END:VEVENT', 'END:VCALENDAR');
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}

export function icsFilename(event: CalendarEventDraft): string {
  const base = (event.title || 'event')
    .replace(/[^\p{L}\p{N} _.-]+/gu, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60);
  return `${base || 'event'}.ics`;
}
