import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listThreadSummaries, threadListingPlan } from '../src/services/mail/listing';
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
