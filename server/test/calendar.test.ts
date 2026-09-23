import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '../src/db';
import { writeBlob } from '../src/crypto/blobs';
import { decryptString } from '../src/crypto/cipher';
import { blobIdFor } from '../src/services/mail/rows';
import { decodeMeta, getMessageRow, type MessageRow, type StoredMeta } from '../src/services/store';
import { encryptJson } from '../src/crypto/cipher';
import { ingestMessageInvites, listCalendar, rsvpToInvite } from '../src/services/calendar/events';
import { createMeeting } from '../src/services/calendar/meetings';
import { addAccount, addMail, makeUser } from './fixtures';

const WINDOW = { from: Date.UTC(2026, 0, 1), to: Date.UTC(2027, 0, 1) };

function invitation(opts: { uid: string; sequence?: number; summary: string; start: string; end: string; organizer: string; attendee: string; method?: string; cancelled?: boolean }) {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `METHOD:${opts.method ?? 'REQUEST'}`,
    'BEGIN:VEVENT',
    `UID:${opts.uid}`,
    `SEQUENCE:${opts.sequence ?? 0}`,
    `SUMMARY:${opts.summary}`,
    'LOCATION:Seminar room A',
    `DTSTART:${opts.start}`,
    `DTEND:${opts.end}`,
    `ORGANIZER;CN=Dr Organiser:mailto:${opts.organizer}`,
    `ATTENDEE;CN=Me;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${opts.attendee}`,
    ...(opts.cancelled ? ['STATUS:CANCELLED'] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
}

/** An email carrying an .ics attachment, stored the way the sync engine stores one. */
function mailWithInvite(ctx: { userId: string; accountId: string; folderId: string }, ics: string, opts: { subject: string; from: string; date: number }) {
  const msg = addMail(ctx, { subject: opts.subject, from: opts.from, date: opts.date });
  const row = getMessageRow(ctx.userId, msg.id)! as MessageRow;
  const meta = decodeMeta(ctx.userId, row);
  const next: StoredMeta = { ...meta, attachments: [{ id: 'att-1', filename: 'invite.ics', contentType: 'text/calendar; method=REQUEST', size: ics.length, inline: false }] };
  db.prepare('UPDATE messages SET meta_enc = ?, has_attachments = 1 WHERE id = ?').run(encryptJson(ctx.userId, next), msg.id);
  writeBlob(ctx.userId, 'att', blobIdFor(msg.id, 'att-1'), Buffer.from(ics, 'utf8'));
  // the sync engine records that the blob exists; without this the reader would go back to IMAP for it
  db.prepare('INSERT INTO attachment_cache (id, user_id, message_id, attachment_id, size, has_blob, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)').run(
    `${msg.id}_att-1`,
    ctx.userId,
    msg.id,
    'att-1',
    ics.length,
    Date.now(),
  );
  return msg.id;
}

test('an invitation arriving by email becomes a calendar entry', async () => {
  const ctx = await makeUser('me@example.com');
  const id = mailWithInvite(
    ctx,
    invitation({ uid: 'inv-1@nhs.net', summary: 'Ward round', start: '20261015T093000Z', end: '20261015T101500Z', organizer: 'boss@nhs.net', attendee: 'me@example.com' }),
    { subject: 'Ward round', from: 'boss@nhs.net', date: Date.UTC(2026, 9, 1) },
  );
  assert.equal(await ingestMessageInvites(ctx.userId, id), 1);

  const [entry] = listCalendar(ctx.userId, WINDOW);
  assert.equal(entry.title, 'Ward round');
  assert.equal(entry.source, 'invite');
  assert.equal(entry.location, 'Seminar room A');
  assert.equal(new Date(entry.start).toISOString(), '2026-10-15T09:30:00.000Z');
  assert.equal(entry.organizer.address, 'boss@nhs.net');
  assert.equal(entry.status, 'confirmed');
  assert.equal(entry.canRsvp, true, 'we were invited, so we can answer');
  assert.equal(entry.messageId, id, 'links back to the email it came from');

  // stored encrypted
  const raw = db.prepare<[string], { data_enc: string }>('SELECT data_enc FROM calendar_events WHERE id = ?').get(entry.id)!.data_enc;
  assert.ok(!raw.includes('Ward round'));
});

test('an update moves the meeting; a cancellation strikes it through; a stale copy is ignored', async () => {
  const ctx = await makeUser('me2@example.com');
  const base = { uid: 'inv-2@nhs.net', summary: 'Standup', organizer: 'boss@nhs.net', attendee: 'me2@example.com' };
  await ingestMessageInvites(
    ctx.userId,
    mailWithInvite(ctx, invitation({ ...base, start: '20261015T090000Z', end: '20261015T091500Z' }), { subject: 'Standup', from: 'boss@nhs.net', date: Date.UTC(2026, 9, 1) }),
  );
  await ingestMessageInvites(
    ctx.userId,
    mailWithInvite(ctx, invitation({ ...base, sequence: 2, summary: 'Standup (moved)', start: '20261015T110000Z', end: '20261015T111500Z' }), { subject: 'Updated', from: 'boss@nhs.net', date: Date.UTC(2026, 9, 2) }),
  );
  let entries = listCalendar(ctx.userId, WINDOW);
  assert.equal(entries.length, 1, 'an update replaces, never duplicates');
  assert.equal(entries[0].title, 'Standup (moved)');
  assert.equal(new Date(entries[0].start).toISOString(), '2026-10-15T11:00:00.000Z');

  // a late-arriving older copy must not drag it back
  await ingestMessageInvites(
    ctx.userId,
    mailWithInvite(ctx, invitation({ ...base, sequence: 1, summary: 'Standup (stale)', start: '20261015T090000Z', end: '20261015T091500Z' }), { subject: 'Stale', from: 'boss@nhs.net', date: Date.UTC(2026, 9, 3) }),
  );
  entries = listCalendar(ctx.userId, WINDOW);
  assert.equal(entries[0].title, 'Standup (moved)');

  await ingestMessageInvites(
    ctx.userId,
    mailWithInvite(ctx, invitation({ ...base, sequence: 3, summary: 'Standup', start: '20261015T110000Z', end: '20261015T111500Z', method: 'CANCEL', cancelled: true }), { subject: 'Cancelled', from: 'boss@nhs.net', date: Date.UTC(2026, 9, 4) }),
  );
  entries = listCalendar(ctx.userId, WINDOW);
  assert.equal(entries[0].status, 'cancelled');
  assert.equal(entries[0].canRsvp, false);
});

test('replying emails the organiser a calendar REPLY and remembers the answer', async () => {
  const ctx = await makeUser('me3@example.com');
  await ingestMessageInvites(
    ctx.userId,
    mailWithInvite(ctx, invitation({ uid: 'inv-3@nhs.net', summary: 'Case review', start: '20261020T140000Z', end: '20261020T150000Z', organizer: 'chair@nhs.net', attendee: 'me3@example.com' }), {
      subject: 'Case review',
      from: 'chair@nhs.net',
      date: Date.UTC(2026, 9, 1),
    }),
  );
  const [entry] = listCalendar(ctx.userId, WINDOW);
  const answered = await rsvpToInvite(ctx.userId, entry.id, 'accepted');
  assert.equal(answered.rsvp, 'accepted');
  assert.equal(listCalendar(ctx.userId, WINDOW)[0].rsvp, 'accepted', 'the answer sticks');

  const out = db.prepare<[string], { payload_enc: string }>('SELECT payload_enc FROM outbox ORDER BY created_at DESC LIMIT 1').get()!;
  const payload = JSON.parse(decryptString(ctx.userId, out.payload_enc)) as { request: { subject: string; to: { address: string }[]; invite?: { ics: string; method: string } } };
  assert.equal(payload.request.to[0].address, 'chair@nhs.net');
  assert.match(payload.request.subject, /^Accepted: Case review$/);
  assert.equal(payload.request.invite?.method, 'REPLY');
  const ics = payload.request.invite!.ics.replace(/\r\n /g, '');
  assert.match(ics, /METHOD:REPLY/);
  assert.match(ics, /UID:inv-3@nhs\.net/);
  assert.match(ics, /ATTENDEE;.*PARTSTAT=ACCEPTED.*:mailto:me3@example\.com/);
});

test('linked mailboxes keep separate calendars, and meetings organised here appear too', async () => {
  const ctx = await makeUser('first@example.com');
  const second = addAccount(ctx.userId, 'second@example.com');
  await ingestMessageInvites(
    ctx.userId,
    mailWithInvite(ctx, invitation({ uid: 'inv-4@nhs.net', summary: 'Only on the first account', start: '20261101T090000Z', end: '20261101T093000Z', organizer: 'x@nhs.net', attendee: 'first@example.com' }), {
      subject: 'Invite',
      from: 'x@nhs.net',
      date: Date.UTC(2026, 9, 1),
    }),
  );
  await createMeeting(ctx.userId, { accountId: ctx.accountId, title: 'Meeting I organised', start: '2026-11-02T09:00:00.000Z', attendees: ['guest@example.com'] });

  const all = listCalendar(ctx.userId, WINDOW);
  assert.deepEqual(all.map((e) => e.title), ['Only on the first account', 'Meeting I organised']);
  assert.deepEqual(all.map((e) => e.source), ['invite', 'meeting']);
  assert.equal(listCalendar(ctx.userId, { ...WINDOW, accountId: second.accountId }).length, 0, 'nothing crosses to the other mailbox');
  assert.equal(listCalendar(ctx.userId, { from: Date.UTC(2027, 0, 1), to: Date.UTC(2027, 1, 1) }).length, 0, 'the window is respected');
});
