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
