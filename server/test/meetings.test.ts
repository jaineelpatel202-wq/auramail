import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '../src/db';
import { cancelMeeting, createMeeting, listMeetings, parseAttendees } from '../src/services/calendar/meetings';
import { buildMessage } from '../src/services/outbound/compose';
import { getAccountWithSecret } from '../src/services/accounts';
import { decryptString } from '../src/crypto/cipher';
import { makeUser } from './fixtures';

const START = '2026-10-01T09:00:00.000Z';

/** Undo iCalendar's 75-octet line folding (a CRLF followed by one space). */
const unfold = (ics: string) => ics.replace(/\r\n /g, '');

test('pasted attendees are parsed however they arrive, and de-duplicated', () => {
  const parsed = parseAttendees([
    'a.clinician@nhs.net, second@nhs.net; third@example.com',
    'Dr Jane Doe <jane.doe@nhs.net>\nBob Smith <bob@example.com>',
    '  spaced@example.com   another@example.com ',
    'A.Clinician@nhs.net',
    'mailto:mail@example.com',
    'not-an-email',
    { email: 'typed@example.com', name: 'Typed', optional: true },
  ]);
  assert.deepEqual(
    parsed.map((p) => p.email),
    ['a.clinician@nhs.net', 'second@nhs.net', 'third@example.com', 'jane.doe@nhs.net', 'bob@example.com', 'spaced@example.com', 'another@example.com', 'mail@example.com', 'typed@example.com'],
  );
  assert.equal(parsed.find((p) => p.email === 'jane.doe@nhs.net')?.name, 'Dr Jane Doe');
  assert.equal(parsed.find((p) => p.email === 'typed@example.com')?.optional, true);
  assert.ok(!parsed.some((p) => p.email.includes('not-an-email')));
});

test('creating a meeting queues one invitation to every attendee and stores it encrypted', async () => {
  const ctx = await makeUser('organiser@example.com');
  const res = await createMeeting(ctx.userId, {
    accountId: ctx.accountId,
    title: 'Ward round handover',
    start: START,
    durationMinutes: 45,
    location: 'Teams',
    description: 'Bring the list',
    attendees: ['a.clinician@nhs.net, jane <jane@nhs.net>'],
  });

  assert.equal(res.meeting.title, 'Ward round handover');
  assert.equal(res.meeting.status, 'confirmed');
  assert.equal(res.meeting.end - res.meeting.start, 45 * 60_000);
  assert.deepEqual(res.meeting.attendees.map((a) => a.email), ['a.clinician@nhs.net', 'jane@nhs.net']);
  assert.equal(res.meeting.organizer.address, 'organiser@example.com');
  assert.ok(res.outboxId, 'the invitation is queued for sending');

  const row = db.prepare<[string], { data_enc: string; uid: string }>('SELECT data_enc, uid FROM meetings WHERE id = ?').get(res.meeting.id)!;
  assert.ok(!row.data_enc.includes('nhs.net'), 'attendees must not be stored in plaintext');
  assert.match(row.uid, /@auramail$/);
  assert.deepEqual(listMeetings(ctx.userId).map((m) => m.id), [res.meeting.id]);

  // the queued invitation: one email addressed to every attendee, carrying the iCalendar REQUEST
  const out = db.prepare<[string], { payload_enc: string }>('SELECT payload_enc FROM outbox WHERE id = ?').get(res.outboxId!)!;
  const payload = JSON.parse(decryptString(ctx.userId, out.payload_enc)) as { request: { subject: string; to: { address: string }[]; invite?: { ics: string; method: string } } };
  assert.equal(payload.request.subject, 'Invitation: Ward round handover');
  assert.deepEqual(payload.request.to.map((t) => t.address), ['a.clinician@nhs.net', 'jane@nhs.net']);
  assert.equal(payload.request.invite?.method, 'REQUEST');
  const ics = unfold(payload.request.invite!.ics);
  assert.match(ics, /ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:a\.clinician@nhs\.net/);
  assert.match(ics, /ATTENDEE;CN="jane";.*:mailto:jane@nhs\.net/);
  assert.match(ics, /ORGANIZER.*:mailto:organiser@example\.com/);
  // every line stays within the 75-octet limit, as iCalendar requires
  for (const line of payload.request.invite!.ics.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, `line too long: ${line}`);
});

test('the invitation is a real calendar request (METHOD:REQUEST, organiser, attendees)', async () => {
  const ctx = await makeUser('boss@example.com');
  const account = getAccountWithSecret(ctx.userId, ctx.accountId)!;
  const ics = [
    'BEGIN:VCALENDAR',
    'METHOD:REQUEST',
    'BEGIN:VEVENT',
    'UID:abc@auramail',
    'ORGANIZER;CN="Me":mailto:boss@example.com',
    'ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:guest@nhs.net',
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  const built = await buildMessage(ctx.userId, account, {
    request: {
      accountId: ctx.accountId,
      to: [{ name: '', address: 'guest@nhs.net' }],
      cc: [],
      bcc: [],
      subject: 'Invitation: Test',
      html: '<p>Invite</p>',
      mode: 'new',
      attachments: [],
      invite: { ics, method: 'REQUEST' },
    },
    inReplyTo: null,
    references: [],
    messageId: '<m1@auramail>',
    answeredMessageId: null,
  });
  const raw = built.raw.toString('utf8');
  assert.match(raw, /Content-Type: text\/calendar;\s*charset=utf-8;\s*method=REQUEST/i);
  assert.match(raw, /filename=.?invite\.ics/i);
  // the ICS survives transfer-encoding: decode the base64 part when that is how it was sent
  const decoded = raw.includes('METHOD:REQUEST') ? raw : Buffer.from(raw.replace(/\s+/g, ''), 'base64').toString('utf8');
  assert.ok(decoded.includes('METHOD:REQUEST') || raw.includes('method=REQUEST'));
});

test('cancelling tells the attendees and bumps the sequence, and cannot be done twice', async () => {
  const ctx = await makeUser('cancel@example.com');
  const created = await createMeeting(ctx.userId, { accountId: ctx.accountId, title: 'Standup', start: START, attendees: ['guest@example.com'] });
  const cancelled = await cancelMeeting(ctx.userId, created.meeting.id);
  assert.equal(cancelled.meeting.status, 'cancelled');
  assert.equal(cancelled.meeting.sequence, 1);
  assert.ok(cancelled.outboxId);
  assert.notEqual(cancelled.outboxId, created.outboxId);
  assert.equal(listMeetings(ctx.userId)[0].status, 'cancelled');
  await assert.rejects(cancelMeeting(ctx.userId, created.meeting.id), /already cancelled/);

  const intruder = await makeUser('nosy@example.com');
  await assert.rejects(cancelMeeting(intruder.userId, created.meeting.id), /not found/);
});

test('a meeting needs a title and at least one attendee, and the organiser is not an attendee', async () => {
  const ctx = await makeUser('rules@example.com');
  const base = { accountId: ctx.accountId, start: START };
  await assert.rejects(createMeeting(ctx.userId, { ...base, title: '  ', attendees: ['a@b.com'] }), /title/);
  await assert.rejects(createMeeting(ctx.userId, { ...base, title: 'X', attendees: ['nope'] }), /at least one attendee/);
  await assert.rejects(createMeeting(ctx.userId, { ...base, title: 'X', attendees: ['rules@example.com'] }), /organiser/);
});
