import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '../src/db';
import { mergeConversations, splitConversationsByAccount } from '../src/services/mail/grouping';
import { getThreadDetail } from '../src/services/store';
import { addAccount, addMail, days, makeUser } from './fixtures';

const T0 = Date.UTC(2026, 1, 2);

async function twoAccounts() {
  const work = await makeUser('me@work.com');
  const home = addAccount(work.userId, 'me@home.com');
  return { work, home };
}

test('same subject and sender in the same account still join one conversation', async () => {
  const { work } = await twoAccounts();
  const a = addMail(work, { subject: 'Weekly rota', from: 'manager@care.com', to: ['me@work.com'], date: T0 });
  const b = addMail(work, { subject: 'Weekly rota', from: 'manager@care.com', to: ['me@work.com'], date: T0 + days(7) });
  assert.equal(b.threadId, a.threadId);
});

test('same subject and sender in two different accounts stay separate', async () => {
  const { work, home } = await twoAccounts();
  const a = addMail(work, { subject: 'Weekly rota', from: 'manager@care.com', to: ['me@work.com'], date: T0 });
  const b = addMail(home, { subject: 'Weekly rota', from: 'manager@care.com', to: ['me@home.com'], date: T0 + days(1) });
  assert.notEqual(b.threadId, a.threadId);
});

test('a "Re:" subject never joins a conversation in another account', async () => {
  const { work, home } = await twoAccounts();
  const a = addMail(work, { subject: 'Staff training', from: 'hr@care.com', date: T0 });
  const b = addMail(home, { subject: 'Re: Staff training', from: 'someone@else.com', date: T0 + days(1) });
  assert.notEqual(b.threadId, a.threadId);
});

test('one email delivered to both accounts becomes two separate conversations', async () => {
  const { work, home } = await twoAccounts();
  const opts = { subject: 'Policy update', from: 'admin@care.com', to: ['me@work.com', 'me@home.com'], date: T0, messageId: '<policy@care.com>' };
  const atWork = addMail(work, opts);
  const atHome = addMail(home, opts);
  assert.notEqual(atHome.threadId, atWork.threadId);

  // A reply that arrives in the home account joins the home copy, not the work one.
  const reply = addMail(home, { subject: 'Re: Policy update', from: 'admin@care.com', to: ['me@home.com'], date: T0 + days(1), inReplyTo: '<policy@care.com>' });
  assert.equal(reply.threadId, atHome.threadId);
  const workThread = getThreadDetail(work.userId, atWork.threadId)!;
  assert.deepEqual(new Set(workThread.messages.map((m) => m.accountId)), new Set([work.accountId]));
});

test('regrouping never merges conversations across accounts', async () => {
  const { work, home } = await twoAccounts();
  const a = addMail(work, { subject: 'Invoice 42', from: 'billing@vendor.com', date: T0 });
  const b = addMail(home, { subject: 'Invoice 42', from: 'billing@vendor.com', date: T0 + days(1) });
  mergeConversations(work.userId);
  const threads = db.prepare<[string, string], { thread_id: string }>('SELECT thread_id FROM messages WHERE id IN (?, ?)').all(a.id, b.id);
  assert.notEqual(threads[0].thread_id, threads[1].thread_id);
});

test('conversations already mixed across accounts are split, one per account', async () => {
  const { work, home } = await twoAccounts();
  const w1 = addMail(work, { subject: 'Rota', from: 'manager@care.com', date: T0 });
  const w2 = addMail(work, { subject: 'Rota', from: 'manager@care.com', date: T0 + days(2) });
  const h1 = addMail(home, { subject: 'Rota', from: 'manager@care.com', date: T0 + days(1) });
  const h2 = addMail(home, { subject: 'Rota', from: 'manager@care.com', date: T0 + days(3) });
  // Simulate the old behaviour: everything in the oldest conversation.
  db.prepare('UPDATE messages SET thread_id = ? WHERE id IN (?, ?, ?)').run(w1.threadId, w2.id, h1.id, h2.id);

  assert.equal(splitConversationsByAccount(work.userId), 1);
  const threadOf = (id: string) => db.prepare<[string], { thread_id: string }>('SELECT thread_id FROM messages WHERE id = ?').get(id)!.thread_id;
  assert.equal(threadOf(w1.id), w1.threadId, 'the oldest account keeps the conversation id');
  assert.equal(threadOf(w2.id), w1.threadId);
  assert.notEqual(threadOf(h1.id), w1.threadId);
  assert.equal(threadOf(h2.id), threadOf(h1.id), 'the other account keeps its emails together');
  assert.equal(splitConversationsByAccount(work.userId), 0, 'idempotent');
});
