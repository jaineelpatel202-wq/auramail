import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeReminders, looksLikeCalendarCommand, parseReminders } from '../../shared/calendarCommand';
import { runCalendarCommand, titleFromCommand } from '../src/services/calendar/aiCommand';
import { ingestDetectedAppointment } from '../src/services/calendar/detected';
import { listCalendar } from '../src/services/calendar/events';
import { buildFeed } from '../src/services/calendar/feed';
import { ask } from '../src/services/ai/ask';
import { updateSettings } from '../src/services/settings';
import { addMail, makeUser } from './fixtures';

const DAY = 86_400_000;
const window = () => ({ from: Date.now() - 30 * DAY, to: Date.now() + 400 * DAY });

function appointmentMail(ctx: { userId: string; accountId: string; folderId: string }, opts: { subject?: string; text?: string } = {}) {
  const when = new Date(Date.now() + 5 * DAY);
  const day = when.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  return addMail(ctx, {
    subject: opts.subject ?? 'Appointment confirmation',
    from: 'reception@clinic.example',
    date: Date.now() - 3_600_000,
    text: opts.text ?? `Dear Jaineel,\n\nYour appointment with Dr Shah is confirmed for ${day} at 10:30 at the Birstall Medical Centre.\n\nKind regards,\nReception`,
  });
}

test('calendar commands are told apart from questions and reply instructions', () => {
  for (const s of [
    'add this appointment to my calendar',
    'Can you add this to my calender for me',
    'put the meeting in my diary',
    'remind me twice, one day before',
    'those appointment needs to be reminded twice - one dat before',
    'set two alerts for it',
  ]) assert.ok(looksLikeCalendarCommand(s), s);
  for (const s of ['When did Priya last email me?', 'Politely decline', 'Say I will be there on Friday', 'Summarise what the council said about the calendar']) {
    assert.equal(looksLikeCalendarCommand(s), false, s);
  }
});

test('reminders: "twice, one day before" is a day before and an hour before', () => {
  assert.deepEqual(parseReminders('remind me twice, one day before').minutes, [1440, 60]);
  assert.deepEqual(parseReminders('those appointment needs to be reminded twice - one dat before').minutes, [1440, 60]);
  assert.deepEqual(parseReminders('remind me 1 day and 2 hours before').minutes, [1440, 120]);
  assert.deepEqual(parseReminders('remind me the day before and half an hour before').minutes, [1440, 30]);
  assert.deepEqual(parseReminders('remind me').minutes, [1440]);
  assert.deepEqual(parseReminders('add this appointment to my calendar').minutes, []);
  assert.equal(parseReminders('add this appointment to my calendar').asked, false);
  // an appointment's length is not a reminder
  assert.deepEqual(parseReminders('add a 2 hour meeting on Friday at 3pm').minutes, []);
  assert.equal(describeReminders([1440, 60]), '1 day before and 1 hour before');
});

test('titles come from what is left of the command', () => {
  assert.equal(titleFromCommand('add dentist appointment with Dr Shah  to my calendar please'), 'Dentist appointment with Dr Shah');
  assert.equal(titleFromCommand('add this appointment to my calendar'), 'Appointment');
});

test('"add this appointment to my calendar" from an email adds it once, with the alerts asked for', async () => {
  const ctx = await makeUser('cmd1@example.com');
  updateSettings(ctx.userId, { timeZone: 'Europe/London', calendar: { autoAddAppointments: false } });
  const msg = appointmentMail(ctx);

  const r = await runCalendarCommand(ctx.userId, { text: 'Add this appointment to my calendar and remind me twice, one day before', messageId: msg.id });
  assert.equal(r.ok, true, r.answer);
  assert.ok(r.entry);
  assert.deepEqual(r.entry.reminders, [1440, 60]);
  assert.equal(r.entry.addedByAi, true);
  assert.equal(r.entry.allDay, false);
  assert.match(r.answer, /1 day before and 1 hour before/);
  assert.equal(listCalendar(ctx.userId, window()).length, 1);

  // asking again changes the same entry instead of adding a second
  const again = await runCalendarCommand(ctx.userId, { text: 'add it to my calendar, remind me 30 minutes before', messageId: msg.id });
  assert.equal(again.ok, true);
  assert.equal(again.entry?.id, r.entry.id);
  assert.deepEqual(again.entry?.reminders, [30]);
  assert.equal(listCalendar(ctx.userId, window()).length, 1);

  // and the automatic scan doesn't add it again either
  updateSettings(ctx.userId, { calendar: { autoAddAppointments: true } });
  assert.equal(await ingestDetectedAppointment(ctx.userId, msg.id), false);
  assert.equal(listCalendar(ctx.userId, window()).length, 1);

  // follow-up "remind me…" changes the entry the last command made
  const more = await runCalendarCommand(ctx.userId, { text: 'remind me a day before and an hour before', entryId: r.entry.id });
  assert.deepEqual(more.entry?.reminders, [1440, 60]);
});

test('an appointment written in the command itself needs no email', async () => {
  const ctx = await makeUser('cmd2@example.com');
  updateSettings(ctx.userId, { timeZone: 'Europe/London' });
  const r = await runCalendarCommand(ctx.userId, { text: 'Add dentist appointment next Friday at 3pm to my calendar, remind me 1 day before' });
  assert.equal(r.ok, true, r.answer);
  assert.equal(r.entry?.title, 'Dentist appointment');
  assert.deepEqual(r.entry?.reminders, [1440]);
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', hour12: false }).format(r.entry!.start);
  assert.equal(hour, '15', '3pm in the reader’s zone');
});

test('nothing to add says so and changes nothing', async () => {
  const ctx = await makeUser('cmd3@example.com');
  const plain = addMail(ctx, { subject: 'Thanks', from: 'a@b.example', date: Date.now() - 60_000, text: 'Thanks for the update, all good.' });
  const r = await runCalendarCommand(ctx.userId, { text: 'add this to my calendar', messageId: plain.id });
  assert.equal(r.ok, false);
  assert.equal(listCalendar(ctx.userId, window()).length, 0);
});

test('the feed carries one alert per reminder', () => {
  const ics = buildFeed([
    { id: 'e1', source: 'detected', accountId: 'a', uid: 'u1', title: 'Dentist', start: Date.UTC(2030, 0, 2, 15), end: Date.UTC(2030, 0, 2, 16), allDay: false, organizer: { name: '', address: '' }, attendees: [], status: 'confirmed', recurring: false, canRsvp: false, reminders: [1440, 60] },
  ]);
  assert.equal(ics.match(/BEGIN:VALARM/g)?.length, 2);
  assert.match(ics, /TRIGGER:-PT1440M/);
  assert.match(ics, /TRIGGER:-PT60M/);
});

test('Ask handles the command too, and a follow-up reminder changes the same entry', async () => {
  const ctx = await makeUser('cmd4@example.com');
  updateSettings(ctx.userId, { timeZone: 'Europe/London', calendar: { autoAddAppointments: false } });
  const msg = appointmentMail(ctx);
  const first = await ask(ctx.userId, { question: 'add this appointment to my calendar', messageId: msg.id });
  assert.ok(first.calendarEntry, first.answer);
  assert.equal(first.references[0]?.messageId, msg.id);
  const second = await ask(ctx.userId, { question: 'remind me twice, one day before', conversationId: first.conversationId });
  assert.equal(second.calendarEntry?.id, first.calendarEntry.id);
  assert.deepEqual(second.calendarEntry?.reminders, [1440, 60]);
  assert.equal(listCalendar(ctx.userId, window()).length, 1);
});
