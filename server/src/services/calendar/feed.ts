/**
 * A private subscription link for AuraMail's calendar.
 *
 * Apple Calendar (Mac, iPhone, iPad), Outlook, Google Calendar and Samsung Calendar can all "subscribe" to an
 * iCalendar URL and refresh it on their own. Handing them this link puts everything in AuraMail's calendar —
 * invitations, meetings organised here, and appointments found in email — into the device's own calendar app, and
 * keeps it current with nobody clicking anything.
 *
 * Calendar apps can't sign in, so the link itself is the key: 32 random bytes, looked up by hash. Anyone holding it
 * can read the calendar (titles, times, places, who from), never mail. Turning it off or making a new one kills the
 * old link at once.
 */
import crypto from 'node:crypto';
import type { CalendarEntry } from '@shared/types';
import { db } from '../../db';
import { config } from '../../config';
import { decryptString, encryptString } from '../../crypto/cipher';
import { escapeIcsText, foldIcsLine, utcStamp } from '../integrations/calendar';
import { listCalendar } from './events';
import { backfillDetected } from './detected';

const DAY = 86_400_000;
/** What the feed carries: a little history, and the year ahead. */
const PAST_DAYS = 60;
const FUTURE_DAYS = 365;

export interface CalendarFeedInfo {
  enabled: boolean;
  /** https://… link (Outlook, Google Calendar "From URL") */
  url?: string;
  /** webcal://… link (opens Apple Calendar / Outlook directly with a Subscribe prompt) */
  webcalUrl?: string;
  createdAt?: number;
  lastFetchedAt?: number;
}

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

function links(token: string): { url: string; webcalUrl: string } {
  const base = config.publicUrl.replace(/\/+$/, '');
  const url = `${base}/api/calendar/feed/${token}.ics`;
  return { url, webcalUrl: url.replace(/^https?:\/\//i, 'webcal://') };
}

export function getFeedInfo(userId: string): CalendarFeedInfo {
  const row = db
    .prepare<[string], { token_enc: string; created_at: number; last_fetched_at: number | null }>('SELECT token_enc, created_at, last_fetched_at FROM calendar_feeds WHERE user_id = ?')
    .get(userId);
  if (!row) return { enabled: false };
  let token: string;
  try {
    token = decryptString(userId, row.token_enc);
  } catch {
    return { enabled: false };
  }
  return { enabled: true, ...links(token), createdAt: row.created_at, ...(row.last_fetched_at ? { lastFetchedAt: row.last_fetched_at } : {}) };
}

/** Turn the link on, or replace it with a fresh one (the old link stops working immediately). */
export function createFeed(userId: string): CalendarFeedInfo {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare(
    `INSERT INTO calendar_feeds (user_id, token_hash, token_enc, created_at, last_fetched_at) VALUES (?, ?, ?, ?, NULL)
     ON CONFLICT(user_id) DO UPDATE SET token_hash = excluded.token_hash, token_enc = excluded.token_enc, created_at = excluded.created_at, last_fetched_at = NULL`,
  ).run(userId, hashToken(token), encryptString(userId, token), Date.now());
  return getFeedInfo(userId);
}

export function deleteFeed(userId: string): void {
  db.prepare('DELETE FROM calendar_feeds WHERE user_id = ?').run(userId);
}

/** Whose calendar a link opens, or null. Constant-time enough: the lookup is by a hash of the whole token. */
export function feedOwner(token: string): string | null {
  if (!/^[A-Za-z0-9_-]{40,64}$/.test(token)) return null;
  const row = db.prepare<[string], { user_id: string }>('SELECT user_id FROM calendar_feeds WHERE token_hash = ?').get(hashToken(token));
  if (!row) return null;
  db.prepare('UPDATE calendar_feeds SET last_fetched_at = ? WHERE user_id = ?').run(Date.now(), row.user_id);
  return row.user_id;
}

const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');

function feedUid(e: CalendarEntry): string {
  // Two mailboxes can hold the same invitation; the calendar app needs them distinct
  const base = e.uid || e.id;
  return `${base}${base.includes('@') ? '' : '@auramail'}-${e.accountId}`;
}

/** The whole calendar as one iCalendar document a calendar app can subscribe to. */
export function buildFeed(entries: CalendarEntry[], now = new Date()): string {
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AuraMail//AuraMail Calendar Feed//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:AuraMail',
    'X-WR-CALDESC:Appointments and invitations from your email',
    // How often subscribers should come back. Apple honours these; Google decides for itself (roughly daily).
    'REFRESH-INTERVAL;VALUE=DURATION:PT15M',
    'X-PUBLISHED-TTL:PT15M',
  ];
  for (const e of entries) {
    const desc = [e.description, e.source === 'detected' ? 'Added automatically by AuraMail from an email.' : ''].filter(Boolean).join('\n\n');
    lines.push(
      'BEGIN:VEVENT',
      `UID:${feedUid(e)}`,
      `DTSTAMP:${utcStamp(now)}`,
      e.allDay ? `DTSTART;VALUE=DATE:${ymd(e.start)}` : `DTSTART:${utcStamp(new Date(e.start))}`,
      e.allDay ? `DTEND;VALUE=DATE:${ymd(Math.max(e.end, e.start + DAY))}` : `DTEND:${utcStamp(new Date(e.end))}`,
      `SUMMARY:${escapeIcsText(e.title || 'Event')}`,
    );
    if (desc) lines.push(`DESCRIPTION:${escapeIcsText(desc)}`);
    if (e.location) lines.push(`LOCATION:${escapeIcsText(e.location)}`);
    if (e.organizer?.address) lines.push(`ORGANIZER${e.organizer.name ? `;CN="${e.organizer.name.replace(/["\r\n]/g, '')}"` : ''}:mailto:${e.organizer.address}`);
    lines.push(
      `STATUS:${e.status === 'cancelled' ? 'CANCELLED' : e.rsvp === 'tentative' ? 'TENTATIVE' : 'CONFIRMED'}`,
      `TRANSP:${e.rsvp === 'declined' || e.status === 'cancelled' ? 'TRANSPARENT' : 'OPAQUE'}`,
    );
    // One alert per reminder the user asked for. Apple Calendar drops a subscription's alerts unless "Remove
    // alerts" is unticked in the subscription's settings; the sync dialog says so.
    if (e.status !== 'cancelled') {
      for (const minutes of e.reminders ?? []) {
        lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeIcsText(e.title || 'Reminder')}`, `TRIGGER:${minutes === 0 ? 'PT0S' : `-PT${minutes}M`}`, `UID:${feedUid(e)}-alarm-${minutes}`, 'END:VALARM');
      }
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}

export function feedFor(userId: string, now = Date.now()): string {
  // A calendar app polling the link is as good a moment as any to catch up on older mail
  backfillDetected(userId);
  const entries = listCalendar(userId, { from: now - PAST_DAYS * DAY, to: now + FUTURE_DAYS * DAY })
    // Declined invitations don't belong in somebody's day
    .filter((e) => e.rsvp !== 'declined');
  return buildFeed(entries, new Date(now));
}
