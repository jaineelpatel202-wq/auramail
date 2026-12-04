import { Router } from 'express';
import { z } from 'zod';
import { parse, route } from '../lib/http';
import { uid } from '../auth/sessions';
import { countAttempt } from '../auth/throttle';
import { buildIcs, createCalendarEvent, icsFilename } from '../services/integrations';
import { cancelMeeting, createMeeting, getMeeting, listMeetings } from '../services/calendar/meetings';
import { backfillInvites, getCalendarEntry, getInviteForMessage, listCalendar, rsvpToInvite, setEntryReminders } from '../services/calendar/events';
import { backfillDetected, dismissDetected } from '../services/calendar/detected';
import { createFeed, deleteFeed, feedFor, feedOwner, getFeedInfo } from '../services/calendar/feed';

/** OWNER: Agent D (platform). Add events to Google / Outlook calendars, or download an .ics file. */
export const calendarRouter = Router();

const eventSchema = z.object({
  title: z.string().max(1000).default('Event'),
  start: z.string().min(1).max(64),
  end: z.string().max(64).default(''),
  allDay: z.boolean().default(false),
  location: z.string().max(2000).optional(),
  description: z.string().max(20_000).optional(),
  sourceMessageId: z.string().max(64).optional(),
});

calendarRouter.post(
  '/events',
  route(async (req, res) => {
    const body = parse(
      z.object({
        provider: z.enum(['google', 'microsoft', 'link']).default('link'),
        event: eventSchema,
        /** Optional IANA time zone of the browser (e.g. "Europe/Berlin") */
        timeZone: z.string().max(64).optional(),
      }),
      req.body,
    );
    res.json(await createCalendarEvent(uid(req), body.provider, body.event, body.timeZone));
  }),
);

calendarRouter.post(
  '/ics',
  route((req, res) => {
    const body = parse(z.object({ event: eventSchema }), req.body);
    const ics = buildIcs(body.event);
    const filename = icsFilename(body.event);
    res.set({
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Cache-Control': 'no-store',
    });
    res.send(ics);
  }),
);

/* ───────────── Meetings: invite people by email (iCalendar REQUEST) ───────────── */

const attendeeSchema = z.union([
  z.string().max(2000),
  z.object({ email: z.string().max(320), name: z.string().max(200).optional(), optional: z.boolean().optional() }),
]);

calendarRouter.post(
  '/meetings',
  route(async (req, res) => {
    const body = parse(
      z.object({
        accountId: z.string().min(1).max(64),
        title: z.string().min(1).max(500),
        start: z.string().min(1).max(64),
        end: z.string().max(64).optional(),
        durationMinutes: z.number().int().min(5).max(24 * 60).optional(),
        allDay: z.boolean().optional(),
        location: z.string().max(2000).optional(),
        description: z.string().max(20_000).optional(),
        /** typed, pasted ("a@b.com, c@d.com") or picked from contacts */
        attendees: z.array(attendeeSchema).min(1).max(200),
        addToMyCalendar: z.boolean().optional(),
      }),
      req.body,
    );
    const userId = uid(req);
    // One invitation can reach 100 people: cap how many a single account can fire off in a 15-minute window
    countAttempt([[`meetings:${userId}`, 20]]);
    res.json(await createMeeting(userId, body));
  }),
);

calendarRouter.get(
  '/meetings',
  route((req, res) => {
    const { limit } = parse(z.object({ limit: z.coerce.number().int().min(1).max(200).optional() }), req.query);
    res.json(listMeetings(uid(req), limit));
  }),
);

calendarRouter.get(
  '/meetings/:id',
  route((req, res) => {
    res.json(getMeeting(uid(req), String(req.params.id)));
  }),
);

/** Cancel and tell the attendees (their calendars remove it). */
calendarRouter.post(
  '/meetings/:id/cancel',
  route(async (req, res) => {
    res.json(await cancelMeeting(uid(req), String(req.params.id)));
  }),
);

/* ───────────── The calendar: invitations from mail + meetings organised here ───────────── */

const DAY = 86_400_000;

calendarRouter.get(
  '/entries',
  route((req, res) => {
    const q = parse(
      z.object({
        from: z.coerce.number().int().optional(),
        to: z.coerce.number().int().optional(),
        accountId: z.string().min(1).max(64).optional(),
      }),
      req.query,
    );
    const userId = uid(req);
    // Pick up invitations that arrived before the calendar existed (throttled, runs in the background)
    backfillInvites(userId);
    backfillDetected(userId);
    const from = q.from ?? Date.now() - 30 * DAY;
    const to = Math.min(q.to ?? from + 90 * DAY, from + 400 * DAY);
    res.json(listCalendar(userId, { from, to, accountId: q.accountId }));
  }),
);

calendarRouter.get(
  '/entries/:id',
  route((req, res) => {
    res.json(getCalendarEntry(uid(req), String(req.params.id)));
  }),
);

/** The invitation an email carries, for the Accept/Decline card in the reading pane. 204 when it carries none. */
calendarRouter.get(
  '/invite/:messageId',
  route((req, res) => {
    const entry = getInviteForMessage(uid(req), String(req.params.messageId));
    if (!entry) return res.status(204).end();
    res.json(entry);
  }),
);

/** Accept / decline / tentatively accept an invitation — emails the organiser an iCalendar REPLY. */
calendarRouter.post(
  '/entries/:id/rsvp',
  route(async (req, res) => {
    const { response } = parse(z.object({ response: z.enum(['accepted', 'declined', 'tentative']) }), req.body);
    res.json(await rsvpToInvite(uid(req), String(req.params.id), response));
  }),
);

/** Take an appointment AuraMail added from an email out of the calendar (it won't be added again). */
calendarRouter.post(
  '/entries/:id/dismiss',
  route((req, res) => {
    dismissDetected(uid(req), String(req.params.id));
    res.json({ ok: true });
  }),
);

/** Set an entry's alerts, in minutes before the start (an empty list removes them). */
calendarRouter.post(
  '/entries/:id/reminders',
  route((req, res) => {
    const body = parse(z.object({ minutes: z.array(z.number().int().min(0).max(40_320)).max(5) }), req.body);
    res.json(setEntryReminders(uid(req), String(req.params.id), body.minutes));
  }),
);

/* ───────────── Subscription link for the phone's / computer's own calendar app ───────────── */

calendarRouter.get(
  '/feed-link',
  route((req, res) => {
    res.json(getFeedInfo(uid(req)));
  }),
);

/** Turn the link on, or replace it (the old one stops working). */
calendarRouter.post(
  '/feed-link',
  route((req, res) => {
    res.json(createFeed(uid(req)));
  }),
);

calendarRouter.delete(
  '/feed-link',
  route((req, res) => {
    deleteFeed(uid(req));
    res.json({ enabled: false });
  }),
);

/**
 * The subscription itself. Mounted WITHOUT requireAuth (calendar apps can't sign in): the unguessable token in the
 * path is the credential. Unknown tokens get a plain 404 so the link's existence isn't confirmed.
 */
export const calendarFeedRouter = Router();

calendarFeedRouter.get(
  '/:file',
  route((req, res) => {
    const token = String(req.params.file).replace(/\.ics$/i, '');
    const userId = feedOwner(token);
    if (!userId) return res.status(404).type('text/plain').send('Not found');
    res.set({
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="auramail.ics"',
      'Cache-Control': 'private, no-store',
      'X-Robots-Tag': 'noindex',
    });
    res.send(feedFor(userId));
  }),
);
