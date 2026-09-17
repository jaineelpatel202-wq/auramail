import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '../src/db';
import { mergeConversations, runConversationRegrouping } from '../src/services/mail/grouping';
import { newId } from '../src/lib/ids';
import { addMail, days, makeUser } from './fixtures';

const T0 = Date.UTC(2026, 0, 5);

test('same subject and same sender join one conversation', async () => {
  const ctx = await makeUser();
  const a = addMail(ctx, { subject: 'Weekly report', from: 'boss@acme.com', date: T0 });
  const b = addMail(ctx, { subject: 'weekly   REPORT', from: 'Boss@Acme.com', date: T0 + days(7) });
  assert.equal(b.threadId, a.threadId);
});

test('same subject from a different sender stays separate', async () => {
  const ctx = await makeUser();
  const a = addMail(ctx, { subject: 'Invoice', from: 'billing@one.com', date: T0 });
  const b = addMail(ctx, { subject: 'Invoice', from: 'billing@two.com', date: T0 + days(1) });
  assert.notEqual(b.threadId, a.threadId);
});

test('emails more than 60 days apart stay separate', async () => {
  const ctx = await makeUser();
  const a = addMail(ctx, { subject: 'Quarterly update', from: 'ceo@acme.com', date: T0 });
  const b = addMail(ctx, { subject: 'Quarterly update', from: 'ceo@acme.com', date: T0 + days(61) });
  assert.notEqual(b.threadId, a.threadId);
});

test("only the user's own address in common stays separate", async () => {
  const ctx = await makeUser('me@example.com');
  const a = addMail(ctx, { subject: 'Hello there', from: 'alice@one.com', to: ['me@example.com'], date: T0 });
  const b = addMail(ctx, { subject: 'Hello there', from: 'bob@two.com', to: ['me@example.com'], date: T0 + days(1) });
  assert.notEqual(b.threadId, a.threadId);
});

test('a shared recipient counts as the same person', async () => {
  const ctx = await makeUser('me@example.com');
  const sent = addMail(ctx, { subject: 'Proposal', from: 'me@example.com', to: ['client@acme.com'], date: T0 });
  const answer = addMail(ctx, { subject: 'Proposal', from: 'client@acme.com', to: ['me@example.com'], date: T0 + days(2) });
  assert.equal(answer.threadId, sent.threadId);
});

test('very short subjects never group', async () => {
  const ctx = await makeUser();
  const a = addMail(ctx, { subject: 'Hi', from: 'pal@x.com', date: T0 });
  const b = addMail(ctx, { subject: 'Hi', from: 'pal@x.com', date: T0 + days(1) });
  assert.notEqual(b.threadId, a.threadId);
});

test('replies still group by headers regardless of subject', async () => {
  const ctx = await makeUser();
  const a = addMail(ctx, { subject: 'Kickoff', from: 'pm@acme.com', date: T0, messageId: '<kickoff@acme>' });
  const b = addMail(ctx, { subject: 'Something else entirely', from: 'dev@other.com', date: T0 + days(90), inReplyTo: '<kickoff@acme>' });
  assert.equal(b.threadId, a.threadId);
});

test('bounces and auto-replies never group by subject', async () => {
  const ctx = await makeUser();
  const a = addMail(ctx, { subject: 'Mail delivery failed: returning message to sender', from: 'MAILER-DAEMON@mx.acme.com', to: ['me@example.com'], date: T0 });
  const b = addMail(ctx, { subject: 'Mail delivery failed: returning message to sender', from: 'MAILER-DAEMON@mx.acme.com', to: ['me@example.com'], date: T0 + days(1) });
  assert.notEqual(b.threadId, a.threadId);
  const c = addMail(ctx, { subject: 'Automatic reply: Budget', from: 'colleague@acme.com', date: T0 });
  const d = addMail(ctx, { subject: 'Automatic reply: Budget', from: 'colleague@acme.com', date: T0 + days(1) });
  assert.notEqual(d.threadId, c.threadId);
});

test('an address the user sends from (alias) is not a shared participant', async () => {
  const ctx = await makeUser('me@example.com');
  // The user sends from an alias that is not a linked account.
  addMail(ctx, { subject: 'Seed', from: 'sales@mycompany.com', to: ['someone@x.com'], date: T0 - days(5), outgoing: true });
  const a = addMail(ctx, { subject: 'Your quote', from: 'alice@one.com', to: ['sales@mycompany.com'], date: T0 });
  const b = addMail(ctx, { subject: 'Your quote', from: 'bob@two.com', to: ['sales@mycompany.com'], date: T0 + days(1) });
  assert.notEqual(b.threadId, a.threadId);
});

test('regrouping merges mail stored before the rule existed, once', async () => {
  const ctx = await makeUser();
  const a = addMail(ctx, { subject: 'Order update', from: 'shop@store.com', date: T0 });
  const b = addMail(ctx, { subject: 'Order update', from: 'shop@store.com', date: T0 + days(3) });
  const c = addMail(ctx, { subject: 'Order update', from: 'shop@store.com', date: T0 + days(40) });
  // Simulate pre-upgrade data: separate conversations and no participant rows.
  db.prepare('UPDATE messages SET thread_id = ? WHERE id = ?').run(newId(), b.id);
  db.prepare('UPDATE messages SET thread_id = ? WHERE id = ?').run(newId(), c.id);
  db.prepare('DELETE FROM message_addresses WHERE user_id = ?').run(ctx.userId);

  const merged = await runConversationRegrouping();
  assert.ok(merged >= 2, `expected at least 2 merges, got ${merged}`);
  const threads = db
    .prepare<[string, string, string, string], { thread_id: string }>('SELECT DISTINCT thread_id FROM messages WHERE user_id = ? AND id IN (?, ?, ?)')
    .all(ctx.userId, a.id, b.id, c.id);
  assert.equal(threads.length, 1);
  assert.equal(mergeConversations(ctx.userId), 0);
});
