import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '../src/db';
import { getThreadDetail } from '../src/services/store';
import { addMail, makeUser } from './fixtures';

/**
 * Opening a conversation must not wait on the mail server.
 *
 * It used to hold the response for up to 2.5s hoping a missing body would arrive. That was the right trade when
 * the alternative was a blank pane; it is not now that the client draws the conversation from the list row the
 * moment it is clicked. A body that has not arrived comes back marked `bodyPending`, which the client shows and
 * then asks for.
 */
test('a message with no stored body is returned at once, marked pending', async () => {
  const ctx = await makeUser('pending@example.com');
  const m = addMail(ctx, { subject: 'Huge attachment', from: 'them@example.com', date: 1_000_000 });
  // As sync stores an oversized message: metadata only, no body.
  db.prepare('UPDATE messages SET body_enc = NULL WHERE id = ?').run(m.id);

  const started = process.hrtime.bigint();
  const detail = getThreadDetail(ctx.userId, m.threadId)!;
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;

  assert.ok(detail, 'the conversation is returned');
  assert.equal(detail.messages.length, 1);
  assert.equal(detail.messages[0].bodyPending, true, 'the client is told the text is still coming');
  assert.equal(detail.messages[0].html, null);
  assert.ok(elapsedMs < 100, `building the reply must not wait on anything (took ${elapsedMs.toFixed(0)}ms)`);
});

test('a message that has its body is returned with it, not marked pending', async () => {
  const ctx = await makeUser('stored@example.com');
  const m = addMail(ctx, { subject: 'Ordinary email', from: 'them@example.com', date: 1_000_000, text: 'the actual text' });

  const detail = getThreadDetail(ctx.userId, m.threadId)!;
  assert.equal(detail.messages[0].bodyPending, undefined, 'nothing to wait for');
  assert.equal(detail.messages[0].text, 'the actual text');
});

test('a conversation half of whose bodies are missing still returns every message', async () => {
  const ctx = await makeUser('mixed@example.com');
  const a = addMail(ctx, { subject: 'Thread', from: 'them@example.com', date: 1_000_000, messageId: '<a@x>', text: 'first' });
  const b = addMail(ctx, { subject: 'Re: Thread', from: 'them@example.com', date: 2_000_000, messageId: '<b@x>', inReplyTo: '<a@x>', text: 'second' });
  db.prepare('UPDATE messages SET body_enc = NULL WHERE id = ?').run(b.id);

  const detail = getThreadDetail(ctx.userId, a.threadId)!;
  assert.equal(detail.messages.length, 2, 'both messages come back');
  assert.equal(detail.messages[0].text, 'first', 'the one we have reads immediately');
  assert.equal(detail.messages[1].bodyPending, true, 'the one we do not is marked, not withheld');
});
