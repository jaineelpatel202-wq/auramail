/**
 * Appointments found in ordinary email, added to the calendar without anyone clicking anything.
 *
 * Invitations that arrive as .ics attachments are already in the calendar (events.ts). Most appointments do not
 * arrive like that, though: "your appointment is confirmed for Tuesday 9 December at 10:30", "can we meet at 2pm
 * Thursday?". This reads every new email with the same detector the reading pane's "Add to calendar" card uses
 * (heuristics, then the local model's yes/no when one is configured; nothing leaves the server) and, when it finds
 * a timed appointment still ahead, files it in the calendar as a `detected` entry.
 *
 * Deliberately conservative:
 *  - only events with a time of day. "Payment due Friday" is a deadline, not an appointment;
 *  - only events that have not happened yet;
 *  - one entry per email, keyed on the email, so syncing it twice or moving it between folders never duplicates;
 *  - removing one from the calendar leaves a tombstone, so it never comes back on the next scan.
 *
 * Everything is stored encrypted, scoped to the mailbox that received the email, like the invitations.
 */
import type { CalendarEventDraft } from '@shared/types';
import { db } from '../../db';
import { encryptJson } from '../../crypto/cipher';
import { newId } from '../../lib/ids';
import { HttpError } from '../../lib/http';
import { getSettings } from '../settings';
import { decodeMeta, type MessageRow } from '../store';
import { extractCalendarEventImpl } from '../ai/event';

/** How far back the first scan looks for appointments already sitting in the mailbox. */
const BACKFILL_DAYS = 45;
const BACKFILL_MAX_MESSAGES = 300;
const BACKFILL_INTERVAL_MS = 6 * 3_600_000;
/** Folders whose mail is never somebody inviting the user. */
const SKIP_FOLDERS = new Set(['sent', 'drafts', 'junk', 'trash']);

export const detectedUid = (messageId: string) => `auramail-detected-${messageId}`;

export function autoAddEnabled(userId: string): boolean {
  return getSettings(userId).calendar?.autoAddAppointments !== false;
}

/** Turn the detector's draft into stored instants. Null when it isn't a timed appointment still ahead of us. */
export function appointmentTimes(draft: CalendarEventDraft, now = Date.now()): { start: number; end: number } | null {
  if (draft.allDay) return null;
  const start = Date.parse(draft.start);
  if (!Number.isFinite(start)) return null;
  let end = Date.parse(draft.end);
  if (!Number.isFinite(end) || end <= start) end = start + 60 * 60_000;
  // Already over (give it the length of the appointment before calling it past)
  if (end < now) return null;
  return { start, end };
}

type Row = Pick<MessageRow, 'id' | 'account_id' | 'folder_id' | 'date' | 'meta_enc' | 'is_draft' | 'is_spam' | 'is_outgoing'>;

/**
 * Look at one stored email and, if it holds an appointment, put it in the calendar. Returns true when an entry was
 * added. Safe to call any number of times for the same email.
 */
export async function ingestDetectedAppointment(userId: string, messageId: string, now = Date.now()): Promise<boolean> {
  if (!autoAddEnabled(userId)) return false;
  const row = db
    .prepare<[string, string], Row>('SELECT id, account_id, folder_id, date, meta_enc, is_draft, is_spam, is_outgoing FROM messages WHERE id = ? AND user_id = ?')
    .get(messageId, userId);
  if (!row || row.is_draft || row.is_spam || row.is_outgoing) return false;
  const folder = db.prepare<[string], { special_use: string | null }>('SELECT special_use FROM folders WHERE id = ?').get(row.folder_id);
  if (folder?.special_use && SKIP_FOLDERS.has(folder.special_use)) return false;

  // An email with a real invitation is already in the calendar with its proper UID; don't add a second copy.
  const already = db
    .prepare<[string, string, string], { n: number }>('SELECT COUNT(*) AS n FROM calendar_events WHERE user_id = ? AND (message_id = ? OR uid = ?)')
    .get(userId, messageId, detectedUid(messageId));
  if (already && already.n > 0) return false;

  const draft = await extractCalendarEventImpl(userId, messageId);
  if (!draft) return false;
  const times = appointmentTimes(draft, now);
  if (!times) return false;

  const meta = decodeMeta(userId, row as MessageRow);
  const data = {
    summary: draft.title || meta.subject || 'Appointment',
    ...(draft.description ? { description: draft.description } : {}),
    ...(draft.location ? { location: draft.location } : {}),
    organizer: { email: meta.from.address, ...(meta.from.name ? { name: meta.from.name } : {}) },
    attendees: [],
    recurring: false,
    detected: true,
  };
  const stamp = Date.now();
  // INSERT OR IGNORE: the unique (user, account, uid) index makes a race between live sync and the backfill harmless
  const res = db
    .prepare(
      `INSERT OR IGNORE INTO calendar_events (id, user_id, account_id, message_id, uid, sequence, starts_at, ends_at, all_day, status, data_enc, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, 0, 'confirmed', ?, ?, ?)`,
    )
    .run(newId(), userId, row.account_id, messageId, detectedUid(messageId), times.start, times.end, encryptJson(userId, data), stamp, stamp);
  return res.changes > 0;
}

/**
 * Take an automatically added appointment out of the calendar. The row stays as a tombstone so the next scan of the
 * same email doesn't put it straight back. Invitations and meetings are not removable this way: those are answered
 * with Decline, or cancelled.
 */
export function dismissDetected(userId: string, id: string): void {
  const row = db.prepare<[string, string], { uid: string }>('SELECT uid FROM calendar_events WHERE id = ? AND user_id = ?').get(id, userId);
  if (!row) throw new HttpError(404, 'Event not found');
  if (!row.uid.startsWith('auramail-detected-')) throw new HttpError(400, 'Only appointments AuraMail added from an email can be removed here');
  db.prepare("UPDATE calendar_events SET status = 'dismissed', updated_at = ? WHERE id = ? AND user_id = ?").run(Date.now(), id, userId);
}

/* ───────────── Catching up on mail that arrived before this was switched on ───────────── */

const backfilled = new Map<string, number>();
const running = new Set<string>();

/** Scan recent incoming mail for appointments. Runs at most every few hours per user, in the background. */
export function backfillDetected(userId: string, days = BACKFILL_DAYS): void {
  if (!autoAddEnabled(userId)) return;
  const last = backfilled.get(userId) ?? 0;
  if (running.has(userId) || Date.now() - last < BACKFILL_INTERVAL_MS) return;
  running.add(userId);
  backfilled.set(userId, Date.now());
  const rows = db
    .prepare<[string, number, number], { id: string }>(
      `SELECT m.id FROM messages m
       WHERE m.user_id = ? AND m.is_draft = 0 AND m.is_spam = 0 AND m.is_outgoing = 0 AND m.date >= ?
         AND NOT EXISTS (SELECT 1 FROM calendar_events c WHERE c.user_id = m.user_id AND c.message_id = m.id)
       ORDER BY m.date DESC LIMIT ?`,
    )
    .all(userId, Date.now() - days * 86_400_000, BACKFILL_MAX_MESSAGES);
  void (async () => {
    let found = 0;
    for (const row of rows) {
      try {
        if (await ingestDetectedAppointment(userId, row.id)) found++;
      } catch (err) {
        console.warn('[calendar] could not read appointment:', (err as Error).message);
      }
    }
    if (found) console.log(`[calendar] added ${found} appointment(s) found in existing mail`);
  })()
    .catch((err) => console.warn('[calendar] appointment backfill failed:', (err as Error).message))
    .finally(() => running.delete(userId));
}

export function forgetDetectedBackfill(userId: string): void {
  backfilled.delete(userId);
}
