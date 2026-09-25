import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectEvent } from '../src/services/ai/event';

const SENT = Date.UTC(2026, 9, 1, 9, 0);
const detect = (subject: string, text: string, automated = false) => detectEvent({ subject, text, date: SENT, automated }, SENT);

test('real appointments are offered', () => {
  const cases: [string, string][] = [
    ['Appointment confirmation', 'Your appointment with Dr Shah is confirmed for Tuesday 13 October at 10:30am at the Northgate clinic.'],
    ['Catch up?', 'Hi — are you free for a coffee on Thursday at 3pm? I can come to your office.'],
    ['MDT meeting', "You're invited to the MDT meeting on Friday 9 October, 14:00–15:00, on Teams."],
    ['Interview', 'We would like to invite you to an interview on 20 October at 11am.'],
    ['Re: rota', "Let's meet Monday at 08:30 to go through the rota."],
  ];
  for (const [subject, body] of cases) {
    const e = detect(subject, body);
    assert.ok(e, `should be offered: ${subject} — ${body}`);
    assert.ok(Date.parse(e!.start) >= SENT - 86_400_000, 'and it is in the future');
  }
});

test('emails that merely contain a date are left alone', () => {
  const cases: [string, string][] = [
    ['Your October statement', 'Your statement for 1 October is ready to view. Payment is due on 28 October.'],
    ['Flash sale ends Friday', 'Our autumn sale ends Friday at midnight — 30% off everything!'],
    ['Order dispatched', 'Your order was dispatched on 29 September and should arrive on 3 October.'],
    ['Re: audit data', 'Thanks — I finished the analysis yesterday and sent it on Monday.'],
    ['Newsletter', 'In this issue: what happened at the conference on 12 September, and our plans for November.'],
    ['Password reset', 'You requested a password reset on 1 October at 09:00. If this was not you, ignore this email.'],
    ['Reply needed', 'Could you reply by Friday with your comments on the draft?'],
  ];
  for (const [subject, body] of cases) {
    assert.equal(detect(subject, body), null, `should stay silent: ${subject} — ${body}`);
  }
});

test('bulk senders need an explicit invitation and a precise time', () => {
  // a newsletter mentioning a webinar date: not enough on its own
  assert.equal(detect('Weekly roundup', 'Our webinar is on Thursday. Read more on the blog.', true), null);
  // the same content addressed to the reader with a time and an invitation is allowed through
  assert.ok(detect('Webinar invitation', "You're invited to our webinar on Thursday 15 October at 2pm.", true));
});

test('an appointment that has already happened is not offered', () => {
  const e = detectEvent({ subject: 'Appointment', text: 'Your appointment with Dr Shah is confirmed for 10:30am.', date: Date.UTC(2026, 8, 1, 9, 0) }, Date.UTC(2026, 9, 20));
  assert.equal(e, null);
});

/* ───────────────────────── The reader's time zone ───────────────────────── */

/**
 * A time in an email is a wall-clock time in somebody's day, not an instant. Read in the server's zone instead
 * of the reader's, an 11:00 appointment landed in the calendar at 12:00 for anyone in British Summer Time on a
 * host keeping UTC — off by exactly the offset, every time, for every appointment.
 */
const shownIn = (tz: string, iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

const APPOINTMENT = 'Your appointment is confirmed for Friday 2 October from 11:00 to 11:30.';
const RECEIVED = Date.parse('2026-09-28T09:00:00Z');

test('11:00 in the email is 11:00 for the reader, not the server', () => {
  const e = detectEvent({ subject: 'Appointment confirmed', text: APPOINTMENT, date: RECEIVED, timeZone: 'Europe/London' }, RECEIVED);
  assert.ok(e && !e.allDay);
  // Asserted as an absolute instant, not as "what this machine shows": 2 October is British Summer Time, so
  // 11:00 in London is 10:00 UTC. A test written against the local clock passes on a London laptop whether the
  // code is right or wrong, which is exactly how this shipped.
  assert.equal(e.start, '2026-10-02T10:00:00.000Z');
  assert.equal(e.end, '2026-10-02T10:30:00.000Z');
  assert.equal(shownIn('Europe/London', e.start), '11:00');
});

test('the same email read in another zone means another instant', () => {
  // 11:00 in New York is 15:00 UTC (EDT) and so 16:00 in London — the conversion is real, not a no-op.
  const e = detectEvent({ subject: 'Appointment confirmed', text: APPOINTMENT, date: RECEIVED, timeZone: 'America/New_York' }, RECEIVED);
  assert.ok(e);
  assert.equal(e.start, '2026-10-02T15:00:00.000Z');
  assert.equal(shownIn('America/New_York', e.start), '11:00');
  assert.equal(shownIn('Europe/London', e.start), '16:00');
});

test('a time outside summer time is not shifted the other way', () => {
  // 8 December is GMT, so London and UTC agree; a fix that always subtracts an hour would break here.
  const winter = Date.parse('2026-12-01T09:00:00Z');
  const e = detectEvent(
    { subject: 'Appointment confirmed', text: 'Your appointment is confirmed for Tuesday 8 December at 11:00.', date: winter, timeZone: 'Europe/London' },
    winter,
  );
  assert.ok(e);
  // December is GMT: London and UTC agree, so a fix that always subtracts an hour would fail here.
  assert.equal(e.start, '2026-12-08T11:00:00.000Z');
  assert.equal(shownIn('Europe/London', e.start), '11:00');
});

test('the duration in the email survives the conversion', () => {
  const e = detectEvent({ subject: 'Catch-up', text: 'Can we meet on Friday 2 October from 11:00 to 11:30?', date: RECEIVED, timeZone: 'Europe/London' }, RECEIVED);
  assert.ok(e);
  assert.equal(new Date(e.end).getTime() - new Date(e.start).getTime(), 30 * 60_000);
});

test('an all-day event keeps the date it was written on, in any zone', () => {
  // A midday default re-read thirteen hours away would slide onto the previous day.
  for (const tz of ['Europe/London', 'Pacific/Auckland', 'America/Los_Angeles']) {
    const e = detectEvent(
      { subject: 'Team offsite', text: 'Our meeting is scheduled for Friday 2 October.', date: RECEIVED, timeZone: tz },
      RECEIVED,
    );
    assert.ok(e, `no event for ${tz}`);
    if (e.allDay) assert.equal(e.start, '2026-10-02', `wrong day in ${tz}`);
    else assert.equal(shownIn(tz, e.start).slice(0, 2).length, 2);
  }
});

test('a nonsense zone falls back rather than throwing', () => {
  const e = detectEvent({ subject: 'Appointment confirmed', text: APPOINTMENT, date: RECEIVED, timeZone: 'Not/AZone' }, RECEIVED);
  assert.ok(e, 'a bad zone must not lose the appointment entirely');
});
