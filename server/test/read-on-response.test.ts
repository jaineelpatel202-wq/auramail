import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markReadOnResponse } from '../src/services/mail/operations';
import { getMessageRow } from '../src/services/store';
import { addMail, days, makeUser } from './fixtures';

const T0 = Date.UTC(2026, 2, 3);
const seen = (userId: string, id: string) => getMessageRow(userId, id)?.seen === 1;

test('replying marks the email and earlier unread mail in the conversation read, but not later mail', async () => {
  const ctx = await makeUser();
  const first = addMail(ctx, { subject: 'Quote', from: 'client@acme.com', date: T0, messageId: '<q1@acme.com>' });
  const second = addMail(ctx, { subject: 'Re: Quote', from: 'client@acme.com', date: T0 + days(1), messageId: '<q2@acme.com>', inReplyTo: '<q1@acme.com>' });
  const later = addMail(ctx, { subject: 'Re: Quote', from: 'client@acme.com', date: T0 + days(2), messageId: '<q3@acme.com>', inReplyTo: '<q2@acme.com>' });
  const other = addMail(ctx, { subject: 'Newsletter', from: 'news@shop.com', date: T0 });
  assert.equal(second.threadId, first.threadId);
  assert.equal(later.threadId, first.threadId);

  assert.equal(await markReadOnResponse(ctx.userId, second.id), 2);
  assert.ok(seen(ctx.userId, first.id));
  assert.ok(seen(ctx.userId, second.id));
  assert.ok(!seen(ctx.userId, later.id));
  assert.ok(!seen(ctx.userId, other.id));
});

test('responding to mail that is already read changes nothing', async () => {
  const ctx = await makeUser();
  const mail = addMail(ctx, { subject: 'Hello', from: 'a@b.com', date: T0 });
  assert.equal(await markReadOnResponse(ctx.userId, mail.id), 1);
  assert.equal(await markReadOnResponse(ctx.userId, mail.id), 0);
});

test("another user's email is never touched", async () => {
  const owner = await makeUser();
  const mail = addMail(owner, { subject: 'Private', from: 'a@b.com', date: T0 });
  const intruder = await makeUser();
  assert.equal(await markReadOnResponse(intruder.userId, mail.id), 0);
  assert.ok(!seen(owner.userId, mail.id));
});
