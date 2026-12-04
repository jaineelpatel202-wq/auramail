/**
 * The calendar, built from the user's own mail: invitations that arrived as .ics attachments, alongside the meetings
 * they organised in AuraMail. No calendar API is involved, so this works for any mailbox — including NHSmail, where
 * third-party API access needs approval that mail itself does not.
 *
 * Updates and cancellations are matched on the invitation's UID, so a rescheduled meeting moves instead of appearing
 * twice, and a cancelled one is struck through. Everything is stored encrypted and scoped to the account that
 * received it: linked mailboxes never share a calendar entry.
 */
import type { Address, CalendarEntry, CalendarRsvp } from '@shared/types';
import { db } from '../../db';
import { decryptJson, encryptJson } from '../../crypto/cipher';
import { HttpError } from '../../lib/http';
import { newId } from '../../lib/ids';
import { bus } from '../../lib/bus';
import { getAttachmentTextSafe } from '../attachments';
import { requireAccount, listAccounts } from '../accounts';
import { decodeMeta, type MessageRow } from '../store';
import { enqueueSend } from '../outbound';
import { buildIcs } from '../integrations/calendar';
import { escapeHtml } from '../ai/text';
import { listMeetings } from './meetings';
import { looksLikeCalendar, parseIcs, type IcsEvent, type IcsPerson } from './ics';
import { normaliseReminders } from '@shared/calendarCommand';
import { backfillDetected, forgetDetectedBackfill, ingestDetectedAppointment } from './detected';

/** How far back the first scan looks for invitations already sitting in the mailbox. */
const BACKFILL_DAYS = 90;
const BACKFILL_MAX_MESSAGES = 400;
const BACKFILL_INTERVAL_MS = 6 * 3_600_000;

interface StoredInvite {
  summary: string;
  description?: string;
  location?: string;
  organizer?: IcsPerson;
  attendees: IcsPerson[];
  recurring: boolean;
  /** what this mailbox has replied, if anything */
  rsvp?: CalendarRsvp;
  /** the address in this mailbox that was invited */
  me?: string;
  /** found in an ordinary email by the appointment detector (detected.ts), not sent as an invitation */
  detected?: boolean;
  /** added because the user asked the AI assistant to ("add this appointment to my calendar") */
  addedByAi?: boolean;
  /** alerts, in minutes before the start (largest first) — set by the user, e.g. "remind me twice, one day before" */
  reminders?: number[];
}

interface InviteRow {
  id: string;
  account_id: string;
  message_id: string | null;
  uid: string;
  sequence: number;
  starts_at: number;
  ends_at: number;
  all_day: number;
  status: string;
  data_enc: string;
  updated_at: number;
}

/* ───────────── Ingestion ───────────── */

/** Read any calendar attachments on a stored message and fold them into the calendar. */
export async function ingestMessageInvites(userId: string, messageId: string): Promise<number> {
  const row = db
    .prepare<[string, string], Pick<MessageRow, 'id' | 'account_id' | 'date' | 'meta_enc' | 'is_draft' | 'is_spam'>>(
      'SELECT id, account_id, date, meta_enc, is_draft, is_spam FROM messages WHERE id = ? AND user_id = ?',
    )
    .get(messageId, userId);
  if (!row || row.is_draft || row.is_spam) return 0;
  const meta = decodeMeta(userId, row as MessageRow);
  const invites = meta.attachments.filter((a) => looksLikeCalendar(a.filename, a.contentType)).slice(0, 3);
  if (!invites.length) return 0;

  const mine = new Set(mailboxAddresses(userId, row.account_id));
  let stored = 0;
  for (const att of invites) {
    const file = await getAttachmentTextSafe(userId, messageId, att.id);
    if (!file?.text) continue;
    const cal = parseIcs(file.text);
    for (const event of cal.events) {
      if (upsertInvite(userId, row.account_id, messageId, event, cal.method === 'CANCEL', mine)) stored++;
    }
  }
  return stored;
}

/** The addresses this account answers to (used to work out which attendee is the user). */
function mailboxAddresses(userId: string, accountId: string): string[] {
  const account = listAccounts(userId).find((a) => a.id === accountId);
  return account ? [account.email.toLowerCase()] : [];
}

/**
 * Store (or update) one event. A later SEQUENCE replaces an earlier one; an equal SEQUENCE refreshes the details,
 * which is what Outlook sends when only the attendee list changed. Older ones are ignored, so a message that syncs
 * out of order can't resurrect a stale time.
 */
function upsertInvite(userId: string, accountId: string, messageId: string, event: IcsEvent, cancelledMethod: boolean, mine: Set<string>): boolean {
  const cancelled = event.cancelled || cancelledMethod;
  const existing = db
    .prepare<[string, string, string], InviteRow>('SELECT id, account_id, message_id, uid, sequence, starts_at, ends_at, all_day, status, data_enc, updated_at FROM calendar_events WHERE user_id = ? AND account_id = ? AND uid = ?')
    .get(userId, accountId, event.uid);
  if (existing && event.sequence < existing.sequence) return false;

  const previous = existing ? tryData(userId, existing.data_enc) : null;
  const me = event.attendees.find((a) => mine.has(a.email.toLowerCase()));
  const data: StoredInvite = {
    summary: event.summary,
    ...(event.description ? { description: event.description } : {}),
    ...(event.location ? { location: event.location } : {}),
    ...(event.organizer ? { organizer: event.organizer } : {}),
    attendees: event.attendees,
    recurring: event.recurring,
    // keep what we answered unless this update restates it
    ...(me?.status && me.status !== 'needs-action' ? { rsvp: me.status as CalendarRsvp } : previous?.rsvp ? { rsvp: previous.rsvp } : {}),
    ...(me ? { me: me.email } : previous?.me ? { me: previous.me } : {}),
    // reminders are the user's, not the organiser's: an updated invitation keeps them
    ...(previous?.reminders?.length ? { reminders: previous.reminders } : {}),
  };
  const now = Date.now();
  if (existing) {
    db.prepare(
      `UPDATE calendar_events SET message_id = ?, sequence = ?, starts_at = ?, ends_at = ?, all_day = ?, status = ?, data_enc = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(messageId, event.sequence, event.start, event.end, event.allDay ? 1 : 0, cancelled ? 'cancelled' : 'confirmed', encryptJson(userId, data), now, existing.id, userId);
  } else {
    db.prepare(
      `INSERT INTO calendar_events (id, user_id, account_id, message_id, uid, sequence, starts_at, ends_at, all_day, status, data_enc, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(newId(), userId, accountId, messageId, event.uid, event.sequence, event.start, event.end, event.allDay ? 1 : 0, cancelled ? 'cancelled' : 'confirmed', encryptJson(userId, data), now, now);
  }
  return true;
}

function tryData(userId: string, enc: string): StoredInvite | null {
  try {
    return decryptJson<StoredInvite>(userId, enc);
  } catch {
    return null;
  }
}

/* ───────────── Catching up on mail that arrived before the calendar existed ───────────── */

const backfilled = new Map<string, number>();
const running = new Set<string>();

/** Scan recent mail with attachments for invitations. Runs at most every few hours, in the background. */
export function backfillInvites(userId: string, days = BACKFILL_DAYS): void {
  const last = backfilled.get(userId) ?? 0;
  if (running.has(userId) || Date.now() - last < BACKFILL_INTERVAL_MS) return;
  running.add(userId);
  backfilled.set(userId, Date.now());
  const rows = db
    .prepare<[string, number, number], { id: string }>(
      'SELECT id FROM messages WHERE user_id = ? AND has_attachments = 1 AND is_draft = 0 AND is_spam = 0 AND date >= ? ORDER BY date DESC LIMIT ?',
    )
    .all(userId, Date.now() - days * 86_400_000, BACKFILL_MAX_MESSAGES);
  void (async () => {
    let found = 0;
    for (const row of rows) {
      try {
        found += await ingestMessageInvites(userId, row.id);
      } catch (err) {
        console.warn('[calendar] could not read invitation:', (err as Error).message);
      }
    }
    if (found) console.log(`[calendar] found ${found} invitation(s) in existing mail`);
  })()
    .catch((err) => console.warn('[calendar] backfill failed:', (err as Error).message))
    .finally(() => running.delete(userId));
}

/* ───────────── Reading the calendar ───────────── */

function inviteToEntry(userId: string, row: InviteRow): CalendarEntry | null {
  const d = tryData(userId, row.data_enc);
  if (!d) return null;
  return {
    id: row.id,
    source: d.detected ? 'detected' : 'invite',
    accountId: row.account_id,
    uid: row.uid,
    title: d.summary,
    start: row.starts_at,
    end: row.ends_at,
    allDay: !!row.all_day,
    ...(d.location ? { location: d.location } : {}),
    ...(d.description ? { description: d.description } : {}),
    organizer: d.organizer ? { name: d.organizer.name ?? '', address: d.organizer.email } : { name: '', address: '' },
    attendees: d.attendees.map((a) => ({ email: a.email, ...(a.name ? { name: a.name } : {}), ...(a.status ? { status: a.status } : {}) })),
    status: row.status === 'cancelled' ? 'cancelled' : 'confirmed',
    ...(d.rsvp ? { rsvp: d.rsvp } : {}),
    ...(row.message_id ? { messageId: row.message_id } : {}),
    recurring: d.recurring,
    canRsvp: !d.detected && !!d.me && row.status !== 'cancelled',
    ...(d.reminders?.length ? { reminders: normaliseReminders(d.reminders) } : {}),
    ...(d.addedByAi ? { addedByAi: true } : {}),
  };
}

/** Everything in a window: invitations from mail, plus meetings organised here, newest first by start. */
export function listCalendar(userId: string, opts: { from: number; to: number; accountId?: string }): CalendarEntry[] {
  const invites = db
    .prepare<[string, number, number], InviteRow>(
      `SELECT id, account_id, message_id, uid, sequence, starts_at, ends_at, all_day, status, data_enc, updated_at FROM calendar_events WHERE user_id = ? AND starts_at < ? AND ends_at > ? AND status != 'dismissed' ORDER BY starts_at LIMIT 1000`,
    )
    .all(userId, opts.to, opts.from)
    .map((row) => inviteToEntry(userId, row))
    .filter((e): e is CalendarEntry => !!e);

  const meetings = listMeetings(userId, 200)
    .filter((m) => m.start < opts.to && m.end > opts.from)
    .map<CalendarEntry>((m) => ({
      id: m.id,
      source: 'meeting',
      accountId: m.accountId,
      uid: m.uid,
      title: m.title,
      start: m.start,
      end: m.end,
      allDay: m.allDay,
      ...(m.location ? { location: m.location } : {}),
      ...(m.description ? { description: m.description } : {}),
      organizer: m.organizer,
      attendees: m.attendees.map((a) => ({ email: a.email, ...(a.name ? { name: a.name } : {}) })),
      status: m.status,
      recurring: false,
      canRsvp: false,
    }));

  const all = [...invites, ...meetings].filter((e) => !opts.accountId || e.accountId === opts.accountId);
  // An invitation the user also organised here would otherwise appear twice
  const seen = new Set<string>();
  return all
    .filter((e) => {
      const key = `${e.accountId}|${e.uid}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.start - b.start);
}

/**
 * The invitation an email carries, if it carries one.
 *
 * The reading pane needs this to put Accept and Decline beside the message itself. Everything it returns was
 * already parsed when the mail arrived; this only finds it by the email it came from, which `calendar_events`
 * has recorded all along.
 */
export function getInviteForMessage(userId: string, messageId: string): CalendarEntry | null {
  const row = db
    .prepare<[string, string], InviteRow>(
      `SELECT id, account_id, message_id, uid, sequence, starts_at, ends_at, all_day, status, data_enc, updated_at FROM calendar_events WHERE user_id = ? AND message_id = ? AND uid NOT LIKE 'auramail-detected-%' LIMIT 1`,
    )
    .get(userId, messageId);
  return row ? inviteToEntry(userId, row) : null;
}

export function getCalendarEntry(userId: string, id: string): CalendarEntry {
  const row = db
    .prepare<[string, string], InviteRow>('SELECT id, account_id, message_id, uid, sequence, starts_at, ends_at, all_day, status, data_enc, updated_at FROM calendar_events WHERE id = ? AND user_id = ?')
    .get(id, userId);
  const entry = row && row.status !== 'dismissed' ? inviteToEntry(userId, row) : null;
  if (!entry) throw new HttpError(404, 'Event not found');
  return entry;
}

/**
 * Set the alerts on an entry (minutes before the start). Calendar apps that subscribe to the feed get them as VALARMs,
 * and the Android app writes them to the phone's calendar as reminders. Meetings organised here are stored elsewhere
 * and are not covered.
 */
export function setEntryReminders(userId: string, id: string, minutes: number[]): CalendarEntry {
  const row = db
    .prepare<[string, string], InviteRow>('SELECT id, account_id, message_id, uid, sequence, starts_at, ends_at, all_day, status, data_enc, updated_at FROM calendar_events WHERE id = ? AND user_id = ?')
    .get(id, userId);
  const data = row ? tryData(userId, row.data_enc) : null;
  if (!row || !data) throw new HttpError(404, 'Event not found');
  const reminders = normaliseReminders(minutes);
  const next: StoredInvite = { ...data };
  if (reminders.length) next.reminders = reminders;
  else delete next.reminders;
  db.prepare("UPDATE calendar_events SET data_enc = ?, status = CASE WHEN status = 'dismissed' THEN 'confirmed' ELSE status END, updated_at = ? WHERE id = ? AND user_id = ?").run(
    encryptJson(userId, next),
    Date.now(),
    id,
    userId,
  );
  return getCalendarEntry(userId, id);
}

/* ───────────── Replying to an invitation ───────────── */

const PARTSTAT: Record<CalendarRsvp, string> = { accepted: 'ACCEPTED', declined: 'DECLINED', tentative: 'TENTATIVE' };
const VERB: Record<CalendarRsvp, string> = { accepted: 'Accepted', declined: 'Declined', tentative: 'Tentatively accepted' };

/** Answer an invitation: emails the organiser a proper iCalendar REPLY from the mailbox that received it. */
export async function rsvpToInvite(userId: string, id: string, response: CalendarRsvp): Promise<CalendarEntry> {
  const row = db
    .prepare<[string, string], InviteRow>('SELECT id, account_id, message_id, uid, sequence, starts_at, ends_at, all_day, status, data_enc, updated_at FROM calendar_events WHERE id = ? AND user_id = ?')
    .get(id, userId);
  if (!row) throw new HttpError(404, 'Event not found');
  const data = tryData(userId, row.data_enc);
  if (!data) throw new HttpError(404, 'Event not found');
  if (row.status === 'cancelled') throw new HttpError(400, 'That meeting was cancelled');
  if (!data.organizer?.email) throw new HttpError(400, "This invitation doesn't say who organised it, so there is nobody to reply to");
  const account = requireAccount(userId, row.account_id);
  const me: Address = { name: account.displayName || '', address: data.me ?? account.email };

  const ics = buildIcs(
    {
      title: data.summary,
      start: new Date(row.starts_at).toISOString(),
      end: new Date(row.ends_at).toISOString(),
      allDay: !!row.all_day,
      ...(data.location ? { location: data.location } : {}),
    },
    new Date(),
    {
      method: 'REPLY',
      uid: row.uid,
      sequence: row.sequence,
      organizer: { name: data.organizer.name, email: data.organizer.email },
      // A REPLY carries exactly one attendee: the person answering
      attendees: [{ name: me.name || undefined, email: me.address, partstat: PARTSTAT[response] }],
    },
  );

  const verb = VERB[response];
  await enqueueSend(userId, {
    accountId: account.id,
    to: [{ name: data.organizer.name ?? '', address: data.organizer.email }],
    cc: [],
    bcc: [],
    subject: `${verb}: ${data.summary}`,
    html: `<p>${escapeHtml(verb)}: <strong>${escapeHtml(data.summary)}</strong></p><p>${escapeHtml(new Date(row.starts_at).toUTCString())}</p>`,
    text: `${verb}: ${data.summary}\n${new Date(row.starts_at).toUTCString()}`,
    mode: 'new',
    attachments: [],
    invite: { ics, method: 'REPLY' },
  });

  db.prepare('UPDATE calendar_events SET data_enc = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(encryptJson(userId, { ...data, rsvp: response }), Date.now(), id, userId);
  return getCalendarEntry(userId, id);
}

/* ───────────── Wiring ───────────── */

let started = false;

export function startCalendar(): void {
  if (started) return;
  started = true;
  bus.on('message:stored', ({ userId, messageId, isOutgoing }) => {
    if (isOutgoing) return;
    // Invitations first: an email that carries a real one must not also get a guessed entry
    void ingestMessageInvites(userId, messageId)
      .catch((err) => {
        console.warn('[calendar] invitation ingest failed:', (err as Error).message);
        return 0;
      })
      .then(() => ingestDetectedAppointment(userId, messageId))
      .then(() => backfillDetected(userId))
      .catch((err) => console.warn('[calendar] appointment detection failed:', (err as Error).message));
  });
  bus.on('data:flushed', ({ userId, scope }) => {
    if (scope === 'mail' || scope === 'everything') {
      db.prepare('DELETE FROM calendar_events WHERE user_id = ?').run(userId);
      backfilled.delete(userId);
      forgetDetectedBackfill(userId);
    }
  });
}
