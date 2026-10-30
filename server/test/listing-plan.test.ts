import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listThreadSummaries, threadListingPlan, threadRowsPlan } from '../src/services/mail/listing';
import { addAccount, addMail, makeUser } from './fixtures';

/**
 * Switching folder must not read every message the person owns.
 *
 * Grouping a folder by conversation had no index that offered the threads in order within one folder, so SQLite
 * walked the whole mailbox in thread order and looked at each row to see whether it was in the folder. The rows
 * are wide — the encrypted meta and body live in them — so on a mailbox of 126,000 messages that was two to three
 * seconds per folder switch on the hosted site, and twice that for all inboxes together. With the covering index
 * and a folder-first walk the rows are never read: 3.2s → 8ms for a 25,000-message inbox on a 150,000-message
 * mailbox, measured on a copy with rows of realistic width.
 */

const INDEX = 'idx_messages_folder_thread';

function planText(userId: string, q: Parameters<typeof threadListingPlan>[1]): string {
  return threadListingPlan(userId, q).join('\n');
}

test('listing one folder reads only the covering index', async () => {
  const ctx = await makeUser('plan-folder@example.com');
  addMail(ctx, { subject: 'A', from: 'a@example.com', date: 1_000_000 });
  const plan = planText(ctx.userId, { view: 'folder', folderId: ctx.folderId, threaded: true });
  assert.match(plan, new RegExp(`COVERING INDEX ${INDEX}`), `expected the rows never to be read, got:\n${plan}`);
});

test('listing all inboxes walks the inbox folders, not the whole mailbox', async () => {
  const ctx = await makeUser('plan-unified@example.com');
  const other = addAccount(ctx.userId, 'second@example.com');
  addMail(ctx, { subject: 'One', from: 'a@example.com', date: 1_000_000 });
  addMail(other, { subject: 'Two', from: 'b@example.com', date: 2_000_000 });
  const plan = planText(ctx.userId, { view: 'unified', mailbox: 'inbox', threaded: true });
  assert.match(plan, new RegExp(`COVERING INDEX ${INDEX}`), `expected the rows never to be read, got:\n${plan}`);
  assert.doesNotMatch(plan, /idx_messages_thread\b/, `expected no walk over every message of the user, got:\n${plan}`);

  // And the walk still finds everything, newest first, across both accounts.
  const page = listThreadSummaries(ctx.userId, { view: 'unified', mailbox: 'inbox', threaded: true });
  assert.deepEqual(
    page.items.map((t) => t.latest.subject),
    ['Two', 'One'],
  );
  assert.equal(page.total, 2);
});

test('a single account inbox lists the same way', async () => {
  const ctx = await makeUser('plan-account@example.com');
  addMail(ctx, { subject: 'Mine', from: 'a@example.com', date: 1_000_000 });
  const plan = planText(ctx.userId, { view: 'account', accountId: ctx.accountId, mailbox: 'inbox', threaded: true });
  assert.match(plan, new RegExp(`COVERING INDEX ${INDEX}`), `got:\n${plan}`);
  const page = listThreadSummaries(ctx.userId, { view: 'account', accountId: ctx.accountId, mailbox: 'inbox', threaded: true });
  assert.equal(page.items.length, 1);
});

/**
 * Finding the conversations is one query; reading their messages is the other, and that one went wrong the
 * opposite way. `ORDER BY m.date` tempted SQLite into `idx_messages_user_date` — every message the person owns,
 * in date order, each row checked against the fifty thread ids, to save sorting two hundred rows. So a page cost
 * what the mailbox cost: 0.90ms at 2,000 messages, 18.18ms at 44,000, twice over. Seeking the thread index is
 * flat at ~0.45ms, and the whole page went 6.32ms → 2.92ms at 2,000 messages and 45.55ms → 11.42ms at 44,000.
 */
test('reading the messages of a page seeks its conversations, never the whole date index', async () => {
  const ctx = await makeUser('plan-rows@example.com');
  const a = addMail(ctx, { subject: 'Rows one', from: 'a@example.com', date: 1_000_000, messageId: '<r1@x>' });
  addMail(ctx, { subject: 'Re: Rows one', from: 'a@example.com', date: 2_000_000, messageId: '<r2@x>', inReplyTo: '<r1@x>' });
  const b = addMail(ctx, { subject: 'Rows two', from: 'b@example.com', date: 3_000_000 });

  for (const q of [
    { view: 'folder' as const, folderId: ctx.folderId, threaded: true },
    { view: 'unified' as const, mailbox: 'inbox' as const, threaded: true },
    { view: 'account' as const, accountId: ctx.accountId, mailbox: 'inbox' as const, threaded: true },
  ]) {
    const plan = threadRowsPlan(ctx.userId, q, [a.threadId, b.threadId]).join('\n');
    assert.match(plan, /INDEX idx_messages_thread \(user_id=\? AND thread_id=\?\)/, `expected a seek per conversation, got:\n${plan}`);
    assert.doesNotMatch(plan, /idx_messages_user_date/, `expected no walk over every message of the user, got:\n${plan}`);
  }

  // …and the page is unchanged by the hint: same conversations, same order, same message counts.
  const page = listThreadSummaries(ctx.userId, { view: 'folder', folderId: ctx.folderId, threaded: true });
  assert.deepEqual(
    page.items.map((t) => [t.latest.subject, t.messageCount]),
    [
      ['Rows two', 1],
      ['Re: Rows one', 2],
    ],
  );
});
