/**
 * Calendar commands for the AI assistant.
 *
 * "Add this appointment to my calendar", "put my dentist appointment on Friday at 3pm in my diary", "remind me twice,
 * one day before". The words are read by shared/calendarCommand.ts and the appointment by the same detector the
 * reading pane uses, so nothing leaves the server: no cloud AI is involved, whatever AI engine is configured.
 *
 * The user asked for it, so this is more willing than the automatic scan in detected.ts: any time still ahead that
 * the email (or the command itself) writes down will do, including a day with no time (an all-day entry).
 *
 * Entries go into `calendar_events` like the ones found automatically, keyed on the email's Message-ID where there is
 * one, so the automatic scan never adds the same appointment a second time. From there they reach Apple Calendar
 * through the subscription feed and Android's calendar through the app's sync, each with its alerts.
 */
import * as chrono from 'chrono-node';
import type { CalendarCommandResponse, CalendarEntry, CalendarEventDraft } from '@shared/types';
import { describeReminders, isAddToCalendar, parseReminders } from '@shared/calendarCommand';
import { db } from '../../db';
import { encryptJson, tryDecryptJson } from '../../crypto/cipher';
import { newId } from '../../lib/ids';
import { HttpError } from '../../lib/http';
import { listAccounts } from '../accounts';
import { readTimeZone } from '../settings';
import { decodeMeta, getMessageRow, normalizeSubject, type StoredBody } from '../store';
import { detectEventDetailed, inReaderZone } from '../ai/event';
import { bodyText, capitalize, capText, splitSentences, stripQuotedAndSignature } from '../ai/text';
import { detectedUidFor } from './detected';
import { getCalendarEntry, setEntryReminders } from './events';

export interface CalendarCommandInput {
  text: string;
  /** The email on screen (reading pane), or the one the conversation was about */
  messageId?: string | null;
  accountId?: string | null;
  /** An entry an earlier command added: "remind me an hour before too" changes it */
  entryId?: string | null;
  /** Emails that might hold the appointment, best first — Ask passes what its search found */
  candidates?: string[];
}

interface Found {
  draft: CalendarEventDraft;
  /** the email it came from, if any */
  messageId?: string;
  accountId?: string;
  messageIdHeader?: string | null;
  organizer?: { email: string; name?: string };
}

/* ───────────── Reading the command itself ───────────── */

/** The reminder part of a command ("…and remind me twice, one day before") — its times are not the appointment's. */
const REMINDER_CLAUSE = /(?:[,;.]?\s*(?:and\s+)?(?:please\s+)?(?:remind(?:ed)?\b|set\s+(?:up\s+)?(?:a|an|two|three|\d)?\s*(?:reminders?|alerts?|alarms?)|with\s+(?:a|an|two|three|\d)?\s*(?:reminders?|alerts?|alarms?)|(?:those|the|this|that|it)\s+(?:appointments?\s+)?needs?\s+to\s+be\s+remind)).*$/is;

/**
 * "Add dentist appointment on Friday at 3pm to my calendar" — an appointment written in the command. Null unless it
 * names a day (and, ideally, a time) still ahead.
 */
export function eventFromCommandText(text: string, timeZone: string, now = Date.now()): Found | null {
  const main = text.replace(REMINDER_CLAUSE, '').trim();
  if (!main) return null;
  let results: chrono.ParsedResult[] = [];
  try {
    results = chrono.parse(main, new Date(now), { forwardDate: true });
  } catch {
    return null;
  }
  const r = results.find((x) => x.start.isCertain('day') || x.start.isCertain('weekday') || x.start.isCertain('hour'));
  if (!r) return null;
  const hasTime = r.start.isCertain('hour');
  const title = titleFromCommand(main.replace(r.text, ' '));
  if (!hasTime) {
    const d = r.start.date();
    const start = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
    if (start + 86_400_000 < now) return null;
    return { draft: { title, start: new Date(start).toISOString().slice(0, 10), end: new Date(start + 86_400_000).toISOString().slice(0, 10), allDay: true } };
  }
  const start = inReaderZone(r.start.date(), timeZone);
  if (start.getTime() < now - 5 * 60_000) return null;
  const endRaw = r.end ? inReaderZone(r.end.date(), timeZone) : null;
  const end = endRaw && endRaw > start ? endRaw : new Date(start.getTime() + 60 * 60_000);
  return { draft: { title, start: start.toISOString(), end: end.toISOString(), allDay: false } };
}

/** What is left of a command once the asking and the date are taken out: "dentist appointment with Dr Shah". */
export function titleFromCommand(text: string): string {
  let t = ` ${text} `
    .replace(/\b(hey|hi|ok|okay)\b[,!]?/gi, ' ')
    .replace(/\b(aura ?ai|aura ?mail|aura|ai)\b[,:]?/gi, ' ')
    .replace(/\b(can|could|would|will)\s+you\b/gi, ' ')
    .replace(/\b(please|kindly|for me|thanks?|thank you)\b/gi, ' ')
    .replace(/\b(?:to|in|into|on|onto)\s+(?:my|the|our)?\s*(?:calend[ae]r|calandar|calander|diary|agenda|schedule)\b/gi, ' ')
    .replace(/\b(?:add|put|save|create|schedule|book|pop|stick|place|make|set\s*up|enter|log)\b/gi, ' ')
    .replace(/\b(?:this|that|the|an?|new|my)\s+(?:event|entry)\b/gi, ' ')
    .replace(/^\s*(?:an?|the|my)\s+/i, ' ')
    .replace(/\s+(?:at|on|for|from|by)\s*$/i, ' ')
    .replace(/[?!.,;:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  t = t.replace(/^(?:an?|the|my|it|this|that)\s+/i, '').replace(/\s+(?:at|on|for|from|by|and)$/i, '').trim();
  if (!t || /^(?:it|this|that|one|appointment|meeting|event)$/i.test(t)) return 'Appointment';
  return capText(capitalize(t), 120);
}

/* ───────────── Reading an email ───────────── */

/**
 * The appointment an email holds. The detector first (it knows invitations, durations and places); if it finds
 * nothing, any day and time still ahead that the email writes down, because the user has said it is an appointment.
 */
export function eventFromEmail(userId: string, messageId: string, timeZone: string, now = Date.now()): Found | null {
  const row = getMessageRow(userId, messageId);
  if (!row) return null;
  const meta = decodeMeta(userId, row);
  const body = tryDecryptJson<StoredBody | null>(userId, row.body_enc, null);
  const text = body ? bodyText(body) : meta.snippet;
  const base = {
    messageId,
    accountId: row.account_id,
    messageIdHeader: meta.messageId,
    ...(meta.from?.address && !row.is_outgoing ? { organizer: { email: meta.from.address, ...(meta.from.name ? { name: meta.from.name } : {}) } } : {}),
  };
  const found = detectEventDetailed({ subject: meta.subject, text, date: row.date, fromName: meta.from.name || meta.from.address, messageId, timeZone }, now);
  if (found) {
    const startMs = Date.parse(found.draft.start);
    const endMs = Date.parse(found.draft.end);
    // the detector keeps a day's grace for things already over; a calendar entry should not
    if (Number.isFinite(endMs) ? endMs > now : startMs > now) return { draft: found.draft, ...base };
  }

  const subject = normalizeSubject(meta.subject);
  const sentences = [subject, ...splitSentences(stripQuotedAndSignature(text).slice(0, 8000))];
  let dayOnly: { d: Date; sentence: string } | null = null;
  for (const sentence of sentences) {
    let results: chrono.ParsedResult[] = [];
    try {
      results = chrono.parse(sentence, new Date(row.date), { forwardDate: true });
    } catch {
      continue;
    }
    for (const r of results) {
      const hasDay = r.start.isCertain('day') || r.start.isCertain('weekday');
      if (!hasDay) continue;
      if (r.start.isCertain('hour')) {
        const start = inReaderZone(r.start.date(), timeZone);
        if (start.getTime() <= now) continue;
        const endRaw = r.end ? inReaderZone(r.end.date(), timeZone) : null;
        const end = endRaw && endRaw > start ? endRaw : new Date(start.getTime() + 60 * 60_000);
        return { draft: { title: subject || capText(sentence, 60), start: start.toISOString(), end: end.toISOString(), allDay: false, description: capText(sentence, 500), sourceMessageId: messageId }, ...base };
      }
      if (!dayOnly) {
        const d = r.start.date();
        if (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) + 86_400_000 > now) dayOnly = { d, sentence };
      }
    }
  }
  if (dayOnly) {
    const start = Date.UTC(dayOnly.d.getFullYear(), dayOnly.d.getMonth(), dayOnly.d.getDate());
    return {
      draft: { title: subject || capText(dayOnly.sentence, 60), start: new Date(start).toISOString().slice(0, 10), end: new Date(start + 86_400_000).toISOString().slice(0, 10), allDay: true, description: capText(dayOnly.sentence, 500), sourceMessageId: messageId },
      ...base,
    };
  }
  return null;
}

/* ───────────── Storing ───────────── */

/** An entry already made from this email (an invitation, an automatic one, or an earlier command), even if removed. */
function existingForEmail(userId: string, messageId: string, messageIdHeader: string | null | undefined): { id: string; status: string } | null {
  const uid = detectedUidFor(messageIdHeader, messageId);
  return (
    db
      .prepare<[string, string, string], { id: string; status: string }>(
        "SELECT id, status FROM calendar_events WHERE user_id = ? AND (message_id = ? OR uid = ?) ORDER BY CASE status WHEN 'dismissed' THEN 1 ELSE 0 END LIMIT 1",
      )
      .get(userId, messageId, uid) ?? null
  );
}

function pickAccount(userId: string, wanted?: string | null): string {
  const accounts = listAccounts(userId);
  const hit = wanted ? accounts.find((a) => a.id === wanted) : undefined;
  const id = hit?.id ?? accounts[0]?.id;
  if (!id) throw new HttpError(400, 'Add a mailbox first: calendar entries belong to a mailbox');
  return id;
}

function insertEntry(userId: string, found: Found, accountId: string, reminders: number[]): string {
  const { draft } = found;
  const allDay = draft.allDay;
  const start = Date.parse(draft.start);
  let end = Date.parse(draft.end);
  if (!Number.isFinite(end) || end <= start) end = start + (allDay ? 86_400_000 : 60 * 60_000);
  const uid = found.messageId ? detectedUidFor(found.messageIdHeader, found.messageId) : `auramail-detected-ai-${newId()}`;
  const data = {
    summary: draft.title || 'Appointment',
    ...(draft.description ? { description: draft.description } : {}),
    ...(draft.location ? { location: draft.location } : {}),
    ...(found.organizer ? { organizer: found.organizer } : {}),
    attendees: [],
    recurring: false,
    detected: true,
    addedByAi: true,
    ...(reminders.length ? { reminders } : {}),
  };
  const id = newId();
  const now = Date.now();
  db.prepare(
    `INSERT INTO calendar_events (id, user_id, account_id, message_id, uid, sequence, starts_at, ends_at, all_day, status, data_enc, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 'confirmed', ?, ?, ?)
     ON CONFLICT DO NOTHING`,
  ).run(id, userId, accountId, found.messageId ?? null, uid, start, end, allDay ? 1 : 0, encryptJson(userId, data), now, now);
  const row = db.prepare<[string, string, string], { id: string }>('SELECT id FROM calendar_events WHERE user_id = ? AND account_id = ? AND uid = ?').get(userId, accountId, uid);
  if (!row) throw new HttpError(500, 'Couldn’t save the appointment');
  return row.id;
}

/* ───────────── Answering ───────────── */

export function whenText(e: Pick<CalendarEntry, 'start' | 'end' | 'allDay'>, timeZone: string): string {
  if (e.allDay) {
    return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(e.start) + ' (all day)';
  }
  const day = new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(e.start);
  const time = (ms: number) => new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hour12: false }).format(ms);
  return `${day}, ${time(e.start)}–${time(e.end)}`;
}

function remindersLine(entry: CalendarEntry, filled: number[]): string {
  const r = entry.reminders ?? [];
  if (!r.length) return 'No reminders are set. Say “remind me a day before” to add one.';
  const extra = filled.length && filled.length < r.length ? ` (you asked for ${r.length} and gave one time, so I added ${describeReminders(filled)} as well)` : '';
  return `Reminders: **${describeReminders(r)}**${extra}.`;
}

const SYNC_NOTE = 'It shows in AuraMail’s calendar now and reaches your phone and Mac calendars on their next sync.';

/**
 * Carry out a calendar command. `ok: false` means nothing was changed and `answer` says what was missing.
 */
export async function runCalendarCommand(userId: string, input: CalendarCommandInput, now = Date.now()): Promise<CalendarCommandResponse> {
  const text = input.text.trim();
  const tz = readTimeZone(userId);
  const adding = isAddToCalendar(text);
  const rem = parseReminders(text);

  // 1. Only reminders, about an entry made a moment ago ("remind me an hour before too")
  if (!adding && input.entryId) {
    const prior = tryEntry(userId, input.entryId);
    if (prior) {
      if (!rem.asked) return { ok: false, answer: 'Tell me when to remind you, for example “remind me a day before and an hour before”.' };
      const entry = setEntryReminders(userId, prior.id, rem.minutes);
      return { ok: true, entry, ...(entry.messageId ? { messageId: entry.messageId } : {}), answer: `Updated **${entry.title}** (${whenText(entry, tz)}). ${remindersLine(entry, rem.filled)}` };
    }
  }

  // 2. Find the appointment: in the command, then in the email on screen, then in what the search found
  let found = eventFromCommandText(text, tz, now);
  const tried: string[] = [];
  const emails = [...(input.messageId ? [input.messageId] : []), ...(input.candidates ?? [])].filter((id, i, a) => a.indexOf(id) === i).slice(0, 12);
  if (!found) {
    for (const id of emails) {
      tried.push(id);
      found = eventFromEmail(userId, id, tz, now);
      if (found) break;
    }
  }
  if (!found && input.entryId) {
    const prior = tryEntry(userId, input.entryId);
    if (prior) {
      const entry = rem.asked ? setEntryReminders(userId, prior.id, rem.minutes) : prior;
      return { ok: true, entry, answer: `**${entry.title}** is already in your calendar (${whenText(entry, tz)}). ${remindersLine(entry, rem.filled)}` };
    }
  }
  if (!found) {
    const why = tried.length
      ? 'I couldn’t find a date still ahead in that email.'
      : 'I couldn’t tell which appointment you mean.';
    return {
      ok: false,
      answer: `${why} Open the email and ask from its AI assist, or give me the details, for example “add dentist appointment on Friday 12 December at 3pm to my calendar, remind me a day before”.`,
    };
  }

  // 3. Already in the calendar from this email? Change it rather than add a second copy.
  if (found.messageId) {
    const existing = existingForEmail(userId, found.messageId, found.messageIdHeader);
    if (existing) {
      const prior = getCalendarEntryAny(userId, existing.id);
      const reminders = rem.asked ? rem.minutes : (prior?.reminders ?? []);
      const entry = setEntryReminders(userId, existing.id, reminders);
      const lead = existing.status === 'dismissed' ? `Put **${entry.title}** back in your calendar` : `**${entry.title}** was already in your calendar`;
      return { ok: true, entry, messageId: found.messageId, answer: `${lead} (${whenText(entry, tz)}). ${remindersLine(entry, rem.filled)}\n\n${SYNC_NOTE}` };
    }
  }

  const accountId = pickAccount(userId, found.accountId ?? input.accountId);
  const id = insertEntry(userId, found, accountId, rem.asked ? rem.minutes : []);
  const entry = getCalendarEntry(userId, id);
  const where = entry.location ? ` at ${entry.location}` : '';
  return {
    ok: true,
    entry,
    ...(found.messageId ? { messageId: found.messageId } : {}),
    answer: `Added **${entry.title}** to your calendar: ${whenText(entry, tz)}${where}. ${remindersLine(entry, rem.filled)}\n\n${SYNC_NOTE}`,
  };
}

function tryEntry(userId: string, id: string): CalendarEntry | null {
  try {
    return getCalendarEntry(userId, id);
  } catch {
    return null;
  }
}

/** Like getCalendarEntry, but also reads a removed one (its reminders are being restored with it). */
function getCalendarEntryAny(userId: string, id: string): CalendarEntry | null {
  return tryEntry(userId, id);
}
