import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SendRequest } from '@shared/types';
import { createFilter } from '../src/services/rules';
import { DAILY_LIMIT, divertMessage, isDivertedCopy, listDiverts, setDivertSender } from '../src/services/rules/divert';
import { db } from '../src/db';
import { addMail, makeUser } from './fixtures';

const T0 = Date.UTC(2026, 2, 3);

function captureSends() {
  const sent: { request: SendRequest; opts: unknown }[] = [];
  setDivertSender(async (_userId, request, opts) => {
    sent.push({ request, opts });
    return { outboxId: `ob-${sent.length}` };
  });
  return sent;
}

test('forward actions need a valid address and are capped at five per filter', async () => {
  const ctx = await makeUser();
  const base = { name: 'Divert', accountId: null, matchType: 'all' as const, conditions: [{ field: 'from' as const, operator: 'contains' as const, value: 'acme' }] };
  assert.throws(() => createFilter(ctx.userId, { ...base, actions: [{ type: 'forward', to: 'not-an-address' }] }), /valid email/);
  const six = Array.from({ length: 6 }, (_, i) => ({ type: 'forward' as const, to: `a${i}@example.com` }));
  assert.throws(() => createFilter(ctx.userId, { ...base, actions: six }), /at most 5/);
  const ok = createFilter(ctx.userId, { ...base, actions: [{ type: 'forward', to: 'boss@example.com' }] });
  assert.deepEqual(ok.actions, [{ type: 'forward', to: 'boss@example.com' }]);
});

test('a divert forwards immediately, without marking read, and is logged', async () => {
  const sent = captureSends();
  const ctx = await makeUser();
  const mail = addMail(ctx, { subject: 'Invoice 42', from: 'billing@acme.com', date: T0 });
  await divertMessage(ctx.userId, mail.id, 'boss@example.com', { id: 'f1', name: 'Acme invoices' });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].opts, { immediate: true, markRead: false, diverted: true });
  assert.equal(sent[0].request.to[0].address, 'boss@example.com');
  assert.equal(sent[0].request.accountId, ctx.accountId);
  assert.equal(sent[0].request.subject, 'Fwd: Invoice 42');
  assert.match(sent[0].request.html, /Forwarded message/);
  const log = listDiverts(ctx.userId);
  assert.equal(log.length, 1);
  assert.equal(log[0].status, 'queued');
  assert.equal(log[0].forwardedTo, 'boss@example.com');
  assert.equal(log[0].filterName, 'Acme invoices');
  assert.equal(log[0].subject, 'Invoice 42');
});

test('mail is never diverted back into the mailbox it arrived in', async () => {
  const sent = captureSends();
  const ctx = await makeUser('me@example.com');
  const mail = addMail(ctx, { subject: 'Hello', from: 'x@acme.com', date: T0 });
  await divertMessage(ctx.userId, mail.id, 'ME@example.com', { id: 'f1', name: 'Loop' });
  assert.equal(sent.length, 0);
  assert.equal(listDiverts(ctx.userId)[0].status, 'skipped');
});

test('the daily divert limit stops runaway forwarding', async () => {
  const sent = captureSends();
  const ctx = await makeUser();
  const insert = db.prepare("INSERT INTO diverts (id, user_id, account_id, status, data_enc, created_at) VALUES (?, ?, ?, 'sent', 'x', ?)");
  // a second earlier, so the divert this test makes is unambiguously the newest row (ties made this flaky)
  for (let i = 0; i < DAILY_LIMIT; i++) insert.run(`d${i}-${ctx.userId}`, ctx.userId, ctx.accountId, Date.now() - 1000);
  const mail = addMail(ctx, { subject: 'One too many', from: 'x@acme.com', date: T0 });
  await divertMessage(ctx.userId, mail.id, 'boss@example.com', { id: 'f1', name: 'Busy' });
  assert.equal(sent.length, 0);
  assert.match(listDiverts(ctx.userId, 1)[0].error ?? '', /limit/);
});

test('copies produced by a divert are recognised so they are never diverted again', () => {
  assert.equal(isDivertedCopy({ 'x-auramail-diverted': '1' }), true);
  assert.equal(isDivertedCopy({ 'x-mailer': 'Outlook' }), false);
  assert.equal(isDivertedCopy(undefined), false);
});

test('bounces, auto-replies and bulk mail are never diverted (no ping-pong with a dead or away address)', async () => {
  const { isAutomatedMail } = await import('../src/services/rules/divert');
  assert.match(isAutomatedMail({ 'auto-submitted': 'auto-replied' }, 'boss@example.com') ?? '', /automatic reply/);
  assert.equal(isAutomatedMail({ 'auto-submitted': 'no' }, 'boss@example.com'), null);
  assert.ok(isAutomatedMail({ precedence: 'bulk' }, 'news@example.com'));
  assert.ok(isAutomatedMail({ 'return-path': '< >' }, 'x@example.com'));
  assert.ok(isAutomatedMail({}, 'MAILER-DAEMON@mx.example.com'));
  assert.ok(isAutomatedMail({ 'content-type': 'multipart/report; report-type=delivery-status' }, 'x@example.com'));
  assert.equal(isAutomatedMail({ 'content-type': 'text/html' }, 'friend@example.com'), null);
});

test('recent divert log entries cannot be cleared (audit trail and daily cap survive)', async () => {
  const { clearDiverts, LOG_RETENTION_MS } = await import('../src/services/rules/divert');
  const ctx = await makeUser();
  const insert = db.prepare("INSERT INTO diverts (id, user_id, account_id, status, data_enc, created_at) VALUES (?, ?, ?, 'sent', 'x', ?)");
  insert.run(`recent-${ctx.userId}`, ctx.userId, ctx.accountId, Date.now());
  insert.run(`old-${ctx.userId}`, ctx.userId, ctx.accountId, Date.now() - LOG_RETENTION_MS - 1000);
  assert.equal(clearDiverts(ctx.userId), 1);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM diverts WHERE user_id = ?').get(ctx.userId) as { n: number }).n, 1);
});
