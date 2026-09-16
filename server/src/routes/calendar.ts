import { Router } from 'express';
import { z } from 'zod';
import { parse, route } from '../lib/http';
import { uid } from '../auth/sessions';
import { buildIcs, createCalendarEvent, icsFilename } from '../services/integrations';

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
