import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '../src/db';
import { ingestDetectedAppointment, dismissDetected, appointmentTimes } from '../src/services/calendar/detected';
import { listCalendar, getInviteForMessage } from '../src/services/calendar/events';
import { buildFeed, createFeed, deleteFeed, feedFor, feedOwner, getFeedInfo } from '../src/services/calendar/feed';
import { updateSettings } from '../src/services/settings';
import { addMail, makeUser } from './fixtures';

const DAY = 86_400_000;

function window() {
  return { from: Date.now() - 30 * DAY, to: Date.now() + 400 * DAY };
}

/** An appointment confirmation a few days ahead, written the way a clinic or a council would. */
function appointmentMail(ctx: { userId: string; accountId: string; folderId: string }, opts: { outgoing?: boolean; when?: Date } = {}) {
  const when = opts.when ?? new Date(Date.now() + 5 * DAY);
  const day = when.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return addMail(ctx, {
    subject: 'Appointment confirmation',
    from: 'reception@clinic.example',
    date: Date.now() - 3_600_000,
    outgoing: opts.outgoing,
    text: `Dear Jaineel,\n\nYour appointment with Dr Shah is confirmed for ${day} at 10:30 at the Birstall Medical Centre. Please arrive 10 minutes early.\n\nKind regards,\nReception`,
  });
}

test('an appointment in an ordinary email is added to the calendar on its own', async () => {
  const ctx = await makeUser('detect1@example.com');
  updateSettings(ctx.userId, { timeZone: 'Europe/London' });
  const msg = appointmentMail(ctx);
  assert.equal(await ingestDetectedAppointment(ctx.userId, msg.id), true);

  const entries = listCalendar(ctx.userId, window());
  assert.equal(entries.length, 1);
  const [e] = entries;
  assert.equal(e.source, 'detected');
  assert.equal(e.allDay, false);
  assert.equal(e.messageId, msg.id);
  assert.equal(e.canRsvp, false, 'nobody sent an invitation, so there is nothing to answer');
  assert.equal(e.organizer.address, 'reception@clinic.example');
  assert.ok(e.end > e.start);

  // the reading pane's Accept/Decline card is only for real invitations
  assert.equal(getInviteForMessage(ctx.userId, msg.id), null);

  // the same email seen again (resync, moved folder) never duplicates
  assert.equal(await ingestDetectedAppointment(ctx.userId, msg.id), false);
  assert.equal(listCalendar(ctx.userId, window()).length, 1);

  // stored encrypted
  const raw = db.prepare<[string], { data_enc: string }>('SELECT data_enc FROM calendar_events WHERE id = ?').get(e.id)!.data_enc;
  assert.ok(!raw.includes('Appointment'));
});

test('removing an auto-added appointment keeps it out for good', async () => {
  const ctx = await makeUser('detect2@example.com');
  const msg = appointmentMail(ctx);
  await ingestDetectedAppointment(ctx.userId, msg.id);
  const [e] = listCalendar(ctx.userId, window());
  dismissDetected(ctx.userId, e.id);
  assert.equal(listCalendar(ctx.userId, window()).length, 0);
  assert.equal(await ingestDetectedAppointment(ctx.userId, msg.id), false, 'the next scan must not bring it back');
  assert.equal(listCalendar(ctx.userId, window()).length, 0);
});

test('sent mail, past appointments and the switched-off setting are left alone', async () => {
  const ctx = await makeUser('detect3@example.com');
  const sent = appointmentMail(ctx, { outgoing: true });
  assert.equal(await ingestDetectedAppointment(ctx.userId, sent.id), false);

  const past = appointmentMail(ctx, { when: new Date(Date.now() - 3 * DAY) });
  assert.equal(await ingestDetectedAppointment(ctx.userId, past.id), false);

  updateSettings(ctx.userId, { calendar: { autoAddAppointments: false } });
  const off = appointmentMail(ctx);
  assert.equal(await ingestDetectedAppointment(ctx.userId, off.id), false);
  assert.equal(listCalendar(ctx.userId, window()).length, 0);
});

test('a council circular with a response deadline is not an appointment, even when it is not Bcc\'d', async () => {
  const ctx = await makeUser('detect5@example.com');
  const when = new Date(Date.now() + 2 * DAY);
  const day = `${String(when.getUTCDate()).padStart(2, '0')}/${String(when.getUTCMonth() + 1).padStart(2, '0')}/${String(when.getUTCFullYear()).slice(2)}`;
  const text = `Dear Provider,\nPlease find attached a package briefing for the above Person.\nThis request is an URGENT request and the deadline for response is 10:00 ${day}.\nThe package is for a Health funded person in need of care.`;
  const bcc = addMail(ctx, { subject: '2063598 LE3 6NL', from: 'asc-brokerage@leicester.gov.uk', to: [], date: Date.now(), text });
  assert.equal(await ingestDetectedAppointment(ctx.userId, bcc.id), false, 'Bcc circular');
  const direct = addMail(ctx, { subject: '2063598 LE3 6NL', from: 'asc-brokerage@leicester.gov.uk', date: Date.now(), text });
  assert.equal(await ingestDetectedAppointment(ctx.userId, direct.id), false, 'a deadline is not an appointment');
});

test('copies of the same email (folders, both mailboxes, resyncs) give one entry', async () => {
  const ctx = await makeUser('detect6@example.com');
  const when = new Date(Date.now() + 4 * DAY);
  const day = when.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const copy = () =>
    addMail(ctx, { subject: 'Review meeting', from: 'manager@care.example', date: Date.now(), messageId: '<same-email@care.example>', text: `Can we have the review meeting on ${day} at 14:00 in the office?` });
  const ids = [copy(), copy(), copy()].map((m) => m.id);
  const added = [];
  for (const id of ids) added.push(await ingestDetectedAppointment(ctx.userId, id));
  assert.deepEqual(added, [true, false, false]);
  assert.equal(listCalendar(ctx.userId, window()).length, 1);
});

test('a newsletter with a date in it is not an appointment', async () => {
  const ctx = await makeUser('detect4@example.com');
  const msg = addMail(ctx, {
    subject: 'Our winter sale ends Friday',
    from: 'Deals <no-reply@shop.example>',
    date: Date.now(),
    text: 'Huge savings on everything. The sale ends this Friday. Shop now!',
  });
  assert.equal(await ingestDetectedAppointment(ctx.userId, msg.id), false);
});

test('only timed appointments still ahead are kept', () => {
  const now = Date.UTC(2026, 11, 4, 12);
  assert.equal(appointmentTimes({ title: 'x', start: '2026-12-10', end: '2026-12-11', allDay: true }, now), null);
  assert.equal(appointmentTimes({ title: 'x', start: '2026-12-01T10:00:00Z', end: '2026-12-01T11:00:00Z', allDay: false }, now), null);
  assert.deepEqual(appointmentTimes({ title: 'x', start: '2026-12-10T10:00:00Z', end: '', allDay: false }, now), {
    start: Date.UTC(2026, 11, 10, 10),
    end: Date.UTC(2026, 11, 10, 11),
  });
});

test('the subscription link serves the calendar, and stops the moment it is replaced or turned off', async () => {
  const ctx = await makeUser('feed1@example.com');
  const msg = appointmentMail(ctx);
  await ingestDetectedAppointment(ctx.userId, msg.id);

  assert.equal(getFeedInfo(ctx.userId).enabled, false);
  const info = createFeed(ctx.userId);
  assert.ok(info.enabled && info.url && info.webcalUrl);
  assert.match(info.webcalUrl!, /^webcal:\/\/.+\/api\/calendar\/feed\/[A-Za-z0-9_-]+\.ics$/);
  const token = info.url!.split('/').pop()!.replace(/\.ics$/, '');
  assert.equal(feedOwner(token), ctx.userId);

  const ics = feedFor(ctx.userId).replace(/\r\n /g, '');
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.match(ics, /X-WR-CALNAME:AuraMail/);
  assert.match(ics, /SUMMARY:Appointment confirmation/);
  assert.match(ics, /Added automatically by AuraMail/);
  assert.equal((ics.match(/BEGIN:VEVENT/g) ?? []).length, 1);

  // only a hash is looked up; the token isn't stored in the clear
  const row = db.prepare<[string], { token_hash: string; token_enc: string }>('SELECT token_hash, token_enc FROM calendar_feeds WHERE user_id = ?').get(ctx.userId)!;
  assert.ok(!row.token_hash.includes(token) && !row.token_enc.includes(token));

  const again = createFeed(ctx.userId);
  assert.notEqual(again.url, info.url);
  assert.equal(feedOwner(token), null, 'the old link is dead');

  deleteFeed(ctx.userId);
  assert.equal(feedOwner(again.url!.split('/').pop()!.replace(/\.ics$/, '')), null);
  assert.equal(feedOwner('nonsense'), null);
});

test('feed events are well formed: all-day dates, cancelled status, escaped text', () => {
  const ics = buildFeed(
    [
      {
        id: 'a',
        source: 'invite',
        accountId: 'acc',
        uid: 'x@nhs.net',
        title: 'Review; budget, Q1',
        start: Date.UTC(2026, 11, 10),
        end: Date.UTC(2026, 11, 11),
        allDay: true,
        organizer: { name: 'Boss', address: 'boss@nhs.net' },
        attendees: [],
        status: 'cancelled',
        recurring: false,
        canRsvp: false,
      },
    ],
    new Date(Date.UTC(2026, 11, 4)),
  );
  assert.match(ics, /DTSTART;VALUE=DATE:20261210/);
  assert.match(ics, /DTEND;VALUE=DATE:20261211/);
  assert.match(ics, /STATUS:CANCELLED/);
  assert.match(ics, /SUMMARY:Review\\; budget\\, Q1/);
  assert.match(ics, /UID:x@nhs.net-acc/);
  assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
});
