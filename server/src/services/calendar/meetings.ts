/**
 * Meetings organised from AuraMail: build an iCalendar invitation and email it to the attendees from the user's own
 * mailbox, so it lands as a real invitation (Accept / Decline) in Outlook, NHSmail, Gmail and Apple Mail.
 *
 * This deliberately needs no calendar API: it works for any mailbox AuraMail can send from. When the user has also
 * connected Google/Microsoft under Settings → Calendar & cloud, the meeting is added to that calendar as well.
 */
import crypto from 'node:crypto';
import type { Address, Meeting, MeetingAttendee, MeetingInput, MeetingResponse } from '@shared/types';
import { db } from '../../db';
import { decryptJson, encryptJson } from '../../crypto/cipher';
import { HttpError } from '../../lib/http';
import { newId } from '../../lib/ids';
import { requireAccount } from '../accounts';
import { getIntegration } from '../integrations/store';
import { buildIcs, createCalendarEvent, resolveTimes } from '../integrations/calendar';
import { enqueueSend } from '../outbound';
import { escapeHtml } from '../ai/text';

const MAX_ATTENDEES = 100;
const DEFAULT_MINUTES = 30;

interface StoredMeeting {
  title: string;
  start: number;
  end: number;
  allDay: boolean;
  location?: string;
  description?: string;
  attendees: MeetingAttendee[];
  organizer: Address;
}

interface MeetingRow {
  id: string;
  account_id: string;
  uid: string;
  sequence: number;
  status: string;
  data_enc: string;
  created_at: number;
  updated_at: number;
}

/* ───────────── Attendees ───────────── */

const EMAIL_RE = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;

/**
 * Accept whatever people paste: "a@b.com, c@d.com", one per line, "Name <a@b.com>", Outlook's
 * "Name <a@b.com>; Name2 <c@d.com>", or a column copied out of a spreadsheet.
 */
export function parseAttendees(input: (MeetingAttendee | string)[]): MeetingAttendee[] {
  const out: MeetingAttendee[] = [];
  const seen = new Set<string>();
  const add = (email: string, name?: string, optional?: boolean) => {
    const clean = email.trim().replace(/^mailto:/i, '').replace(/^[<"']+|[>"']+$/g, '');
    if (!EMAIL_RE.test(clean)) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ email: clean, ...(name?.trim() ? { name: name.trim().replace(/^["']|["']$/g, '') } : {}), ...(optional ? { optional: true } : {}) });
  };
  for (const item of input) {
    if (typeof item !== 'string') {
      add(item.email, item.name, item.optional);
      continue;
    }
    for (const part of item.split(/[,;\n\r\t]+/)) {
      const piece = part.trim();
      if (!piece) continue;
      const angle = /^(.*?)<([^>]+)>$/.exec(piece);
      if (angle) add(angle[2], angle[1]);
      else for (const token of piece.split(/\s+/)) add(token);
    }
  }
  return out;
}

/* ───────────── Create ───────────── */

function toMeeting(row: MeetingRow, data: StoredMeeting): Meeting {
  return {
    id: row.id,
    accountId: row.account_id,
    uid: row.uid,
    title: data.title,
    start: data.start,
    end: data.end,
    allDay: data.allDay,
    ...(data.location ? { location: data.location } : {}),
    ...(data.description ? { description: data.description } : {}),
    attendees: data.attendees,
    organizer: data.organizer,
    status: row.status === 'cancelled' ? 'cancelled' : 'confirmed',
    sequence: row.sequence,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function when(start: Date, end: Date, allDay: boolean): string {
  const date = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(start);
  if (allDay) return date;
  const time = (d: Date) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }).format(d);
  return `${date}, ${time(start)}–${time(end)} UTC`;
}

function inviteBody(data: StoredMeeting, cancelled: boolean): { html: string; text: string } {
  const start = new Date(data.start);
  const end = new Date(data.end);
  const rows: [string, string][] = [['When', when(start, end, data.allDay)]];
  if (data.location) rows.push(['Where', data.location]);
  rows.push(['Organiser', data.organizer.name ? `${data.organizer.name} <${data.organizer.address}>` : data.organizer.address]);
  rows.push(['Attendees', data.attendees.map((a) => a.name || a.email).join(', ')]);

  const heading = cancelled ? `Cancelled: ${data.title}` : data.title;
  const intro = cancelled ? 'This meeting has been cancelled.' : 'You are invited to this meeting. Your mail app should offer Accept and Decline.';
  const html = [
    `<p style="margin:0 0 12px"><strong style="font-size:16px">${escapeHtml(heading)}</strong></p>`,
    `<p style="margin:0 0 12px">${escapeHtml(intro)}</p>`,
    '<table cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:14px">',
    ...rows.map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;color:#555">${escapeHtml(k)}</td><td style="padding:2px 0">${escapeHtml(v)}</td></tr>`),
    '</table>',
    data.description ? `<p style="margin:12px 0 0;white-space:pre-wrap">${escapeHtml(data.description)}</p>` : '',
  ].join('');
  const text = [heading, '', intro, '', ...rows.map(([k, v]) => `${k}: ${v}`), ...(data.description ? ['', data.description] : [])].join('\n');
  return { html, text };
}

export async function createMeeting(userId: string, input: MeetingInput): Promise<MeetingResponse> {
  const account = requireAccount(userId, input.accountId);
  const title = input.title.trim();
  if (!title) throw new HttpError(400, 'Give the meeting a title');
  const attendees = parseAttendees(input.attendees);
  if (!attendees.length) throw new HttpError(400, 'Add at least one attendee — paste or type their email addresses');
  if (attendees.length > MAX_ATTENDEES) throw new HttpError(400, `That is more than ${MAX_ATTENDEES} attendees`);
  if (attendees.some((a) => a.email.toLowerCase() === account.email.toLowerCase())) {
    throw new HttpError(400, 'You are the organiser — no need to invite yourself');
  }

  const startMs = Date.parse(input.start);
  if (Number.isNaN(startMs)) throw new HttpError(400, 'That start date and time could not be read');
  const draft = {
    title,
    start: input.start,
    end: input.end ?? new Date(startMs + (input.durationMinutes ?? DEFAULT_MINUTES) * 60_000).toISOString(),
    allDay: !!input.allDay,
    ...(input.location?.trim() ? { location: input.location.trim() } : {}),
    ...(input.description?.trim() ? { description: input.description.trim() } : {}),
  };
  const times = resolveTimes(draft);
  const organizer: Address = { name: account.displayName || '', address: account.email };
  const data: StoredMeeting = {
    title,
    start: times.start.getTime(),
    end: times.end.getTime(),
    allDay: times.allDay,
    ...(draft.location ? { location: draft.location } : {}),
    ...(draft.description ? { description: draft.description } : {}),
    attendees,
    organizer,
  };

  const id = newId();
  const uid = `${crypto.randomUUID()}@auramail`;
  const ts = Date.now();
  const ics = buildIcs(draft, new Date(ts), {
    method: 'REQUEST',
    uid,
    sequence: 0,
    organizer: { name: organizer.name || undefined, email: organizer.address },
    attendees,
  });

  const sent = await enqueueSend(userId, {
    accountId: account.id,
    to: attendees.map((a) => ({ name: a.name ?? '', address: a.email })),
    cc: [],
    bcc: [],
    subject: `Invitation: ${title}`,
    ...inviteBody(data, false),
    mode: 'new',
    attachments: [],
    invite: { ics, method: 'REQUEST' },
  });

  db.prepare(
    `INSERT INTO meetings (id, user_id, account_id, uid, sequence, starts_at, status, data_enc, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, ?, 'confirmed', ?, ?, ?)`,
  ).run(id, userId, account.id, uid, data.start, encryptJson(userId, data), ts, ts);

  const response: MeetingResponse = { meeting: toMeeting({ id, account_id: account.id, uid, sequence: 0, status: 'confirmed', data_enc: '', created_at: ts, updated_at: ts }, data), outboxId: sent.outboxId, sendAt: sent.sendAt };

  if (input.addToMyCalendar) {
    const provider = getIntegration(userId, 'google') ? 'google' : getIntegration(userId, 'microsoft') ? 'microsoft' : null;
    if (!provider) response.calendarError = 'No calendar is connected — connect one under Settings → Calendar & cloud.';
    else {
      try {
        const created = await createCalendarEvent(userId, provider, draft);
        if (created.htmlLink) response.calendarLink = created.htmlLink;
      } catch (err) {
        response.calendarError = err instanceof HttpError ? err.message : 'Could not add it to your calendar';
      }
    }
  }
  return response;
}

/* ───────────── Read & cancel ───────────── */

function rowOf(userId: string, id: string): { row: MeetingRow; data: StoredMeeting } {
  const row = db.prepare<[string, string], MeetingRow>('SELECT id, account_id, uid, sequence, status, data_enc, created_at, updated_at FROM meetings WHERE id = ? AND user_id = ?').get(id, userId);
  if (!row) throw new HttpError(404, 'Meeting not found');
  return { row, data: decryptJson<StoredMeeting>(userId, row.data_enc) };
}

export function listMeetings(userId: string, limit = 50): Meeting[] {
  return db
    .prepare<[string, number], MeetingRow>('SELECT id, account_id, uid, sequence, status, data_enc, created_at, updated_at FROM meetings WHERE user_id = ? ORDER BY starts_at DESC LIMIT ?')
    .all(userId, Math.min(200, Math.max(1, limit)))
    .map((row) => toMeeting(row, decryptJson<StoredMeeting>(userId, row.data_enc)));
}

export function getMeeting(userId: string, id: string): Meeting {
  const { row, data } = rowOf(userId, id);
  return toMeeting(row, data);
}

/** Tell the attendees it's off (iCalendar CANCEL, same UID, next SEQUENCE) so it disappears from their calendars. */
export async function cancelMeeting(userId: string, id: string): Promise<MeetingResponse> {
  const { row, data } = rowOf(userId, id);
  if (row.status === 'cancelled') throw new HttpError(400, 'That meeting is already cancelled');
  const account = requireAccount(userId, row.account_id);
  const sequence = row.sequence + 1;
  const ics = buildIcs(
    { title: data.title, start: new Date(data.start).toISOString(), end: new Date(data.end).toISOString(), allDay: data.allDay, location: data.location, description: data.description },
    new Date(),
    { method: 'CANCEL', uid: row.uid, sequence, organizer: { name: data.organizer.name || undefined, email: data.organizer.address }, attendees: data.attendees },
  );
  const sent = await enqueueSend(userId, {
    accountId: account.id,
    to: data.attendees.map((a) => ({ name: a.name ?? '', address: a.email })),
    cc: [],
    bcc: [],
    subject: `Cancelled: ${data.title}`,
    ...inviteBody(data, true),
    mode: 'new',
    attachments: [],
    invite: { ics, method: 'CANCEL' },
  });
  const ts = Date.now();
  db.prepare("UPDATE meetings SET status = 'cancelled', sequence = ?, updated_at = ? WHERE id = ? AND user_id = ?").run(sequence, ts, id, userId);
  return { meeting: { ...toMeeting(row, data), status: 'cancelled', sequence, updatedAt: ts }, outboxId: sent.outboxId, sendAt: sent.sendAt };
}
