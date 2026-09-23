import assert from 'node:assert/strict';
import { test } from 'node:test';
import { looksLikeCalendar, parseDuration, parseIcs } from '../src/services/calendar/ics';

const outlookInvite = [
  'BEGIN:VCALENDAR',
  'PRODID:-//Microsoft Corporation//Outlook 16.0 MIMEDIR//EN',
  'VERSION:2.0',
  'METHOD:REQUEST',
  'BEGIN:VTIMEZONE',
  'TZID:GMT Standard Time',
  'BEGIN:STANDARD',
  'DTSTART:16011028T020000',
  'UID:should-be-ignored-inside-vtimezone',
  'END:STANDARD',
  'END:VTIMEZONE',
  'BEGIN:VEVENT',
  'UID:040000008200E00074C5B7101A82E00807D6E2C1',
  'SEQUENCE:2',
  'SUMMARY:Ward round handover\\, level 3',
  'DESCRIPTION:Bring the list\\nand the bleep rota',
  'LOCATION:Seminar room A\; level 3',
  'DTSTART;TZID=Europe/London:20261015T093000',
  'DTEND;TZID=Europe/London:20261015T101500',
  'ORGANIZER;CN="Patel, Dr Jaineel":mailto:jaineel@nhs.net',
  'ATTENDEE;CN=A Clinician;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:a.clinician@nhs.net',
  'ATTENDEE;CN=Optional Person;ROLE=OPT-PARTICIPANT;PARTSTAT=ACCEPTED:mailto:opt@nhs.net',
  'ATTENDEE;PARTSTAT=DECLINED:mailto:busy@nhs.net',
  'BEGIN:VALARM',
  'TRIGGER:-PT15M',
  'END:VALARM',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

test('an Outlook invitation is read: times, people, escaping, and the parts to ignore', () => {
  const cal = parseIcs(outlookInvite);
  assert.equal(cal.method, 'REQUEST');
  assert.equal(cal.events.length, 1, 'VTIMEZONE and VALARM must not produce events');
  const e = cal.events[0];
  assert.equal(e.uid, '040000008200E00074C5B7101A82E00807D6E2C1');
  assert.equal(e.sequence, 2);
  assert.equal(e.summary, 'Ward round handover, level 3');
  assert.equal(e.description, 'Bring the list\nand the bleep rota');
  assert.equal(e.location, 'Seminar room A; level 3');
  // 09:30 London in October is BST (UTC+1)
  assert.equal(new Date(e.start).toISOString(), '2026-10-15T08:30:00.000Z');
  assert.equal(new Date(e.end).toISOString(), '2026-10-15T09:15:00.000Z');
  assert.equal(e.allDay, false);
  assert.equal(e.organizer?.email, 'jaineel@nhs.net');
  assert.equal(e.organizer?.name, 'Patel, Dr Jaineel');
  assert.deepEqual(e.attendees.map((a) => [a.email, a.status, a.optional ?? false]), [
    ['a.clinician@nhs.net', 'needs-action', false],
    ['opt@nhs.net', 'accepted', true],
    ['busy@nhs.net', 'declined', false],
  ]);
  assert.equal(e.cancelled, false);
});

test('winter dates use GMT, not BST', () => {
  const cal = parseIcs(outlookInvite.replace(/20261015/g, '20261215'));
  assert.equal(new Date(cal.events[0].start).toISOString(), '2026-12-15T09:30:00.000Z');
});

test('folded lines, UTC stamps, all-day events, DURATION and cancellations', () => {
  const folded = [
    'BEGIN:VCALENDAR',
    'METHOD:CANCEL',
    'BEGIN:VEVENT',
    'UID:abc@example.com',
    'SUMMARY:A very long subject line that Outlook will fold across two physical li',
    ' nes because it exceeds seventy-five octets',
    'DTSTART:20261101T140000Z',
    'DURATION:PT1H30M',
    'STATUS:CANCELLED',
    'RRULE:FREQ=WEEKLY;BYDAY=TH',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const [e] = parseIcs(folded).events;
  assert.match(e.summary, /^A very long subject line .* seventy-five octets$/);
  assert.equal(new Date(e.start).toISOString(), '2026-11-01T14:00:00.000Z');
  assert.equal(new Date(e.end).toISOString(), '2026-11-01T15:30:00.000Z');
  assert.equal(e.cancelled, true);
  assert.equal(e.recurring, true);

  const allDay = parseIcs(['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:d@x', 'SUMMARY:Study leave', 'DTSTART;VALUE=DATE:20261224', 'DTEND;VALUE=DATE:20261227', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')).events[0];
  assert.equal(allDay.allDay, true);
  assert.equal(new Date(allDay.start).toISOString(), '2026-12-24T00:00:00.000Z');
  assert.equal(new Date(allDay.end).toISOString(), '2026-12-27T00:00:00.000Z');
});

test('hostile or broken input is skipped, never thrown on', () => {
  for (const bad of ['', 'not a calendar', 'BEGIN:VCALENDAR', 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nEND:VEVENT\r\nEND:VCALENDAR']) {
    assert.deepEqual(parseIcs(bad).events, [], `no events from: ${bad.slice(0, 20)}`);
  }
  // an event with no UID or no start is unusable
  assert.equal(parseIcs('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:x\r\nDTSTART:20261101T140000Z\r\nEND:VEVENT\r\nEND:VCALENDAR').events.length, 0);
  assert.equal(parseIcs('BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:u\r\nSUMMARY:x\r\nEND:VEVENT\r\nEND:VCALENDAR').events.length, 0);
  // a bogus timezone falls back instead of throwing, and junk addresses are dropped
  const odd = parseIcs(
    ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:u', 'DTSTART;TZID=Mars/Olympus:20261101T140000', 'ORGANIZER:mailto:not-an-email', 'ATTENDEE:mailto:ok@example.com', 'ATTENDEE:mailto:ok@example.com', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'),
  ).events[0];
  assert.equal(new Date(odd.start).toISOString(), '2026-11-01T14:00:00.000Z');
  assert.equal(odd.organizer, undefined);
  assert.deepEqual(odd.attendees.map((a) => a.email), ['ok@example.com'], 'duplicates collapse');
  // a megabyte of junk is rejected outright
  assert.deepEqual(parseIcs('BEGIN:VCALENDAR' + 'x'.repeat(3_000_000)).events, []);
});

test('quoted parameters containing a colon survive', () => {
  const [e] = parseIcs(['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:u', 'DTSTART:20261101T140000Z', 'ORGANIZER;CN="Team: Cardiology":mailto:team@nhs.net', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n')).events;
  assert.equal(e.organizer?.name, 'Team: Cardiology');
  assert.equal(e.organizer?.email, 'team@nhs.net');
});

test('duration parsing and attachment sniffing', () => {
  assert.equal(parseDuration('PT30M'), 1_800_000);
  assert.equal(parseDuration('P1D'), 86_400_000);
  assert.equal(parseDuration('P1W'), 604_800_000);
  assert.equal(parseDuration('nonsense'), undefined);
  assert.ok(looksLikeCalendar('invite.ics', 'application/octet-stream'));
  assert.ok(looksLikeCalendar('meeting', 'text/calendar; method=REQUEST; charset=utf-8'));
  assert.ok(!looksLikeCalendar('report.pdf', 'application/pdf'));
});
