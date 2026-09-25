import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { db } from '../src/db';
import { newId } from '../src/lib/ids';
import {
  clearSuspension,
  instanceSummary,
  listAdminUsers,
  recordSuspension,
  signOutEverywhere,
} from '../src/services/admin';
import * as OTPAuth from 'otpauth';
import { markMfaEnforced, recoveryVerify, regenerateRecoveryCodes, totpBegin, totpConfirm } from '../src/auth/mfa';
import { updateUser } from '../src/services/users';
import { publish, sseHandler } from '../src/realtime/hub';
import { addAccount, addMail, makeUser } from './fixtures';

/** A valid code from the authenticator app, for the step happening now. */
const codeFor = (secret: string) =>
  new OTPAuth.TOTP({ issuer: 'AuraMail', algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(secret) }).generate();

const find = (id: string) => {
  const u = listAdminUsers().find((x) => x.id === id);
  assert.ok(u, 'user missing from the admin list');
  return u;
};

/** A session, without going through the HTTP layer. 'pending' is someone stopped at the second-factor prompt. */
function addSession(userId: string, expiresAt = Date.now() + 60_000, level: 'full' | 'pending' = 'full') {
  const id = newId();
  db.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, auth_level) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    userId,
    Date.now(),
    expiresAt,
    Date.now(),
    level,
  );
  return id;
}

test('the panel counts what a user holds, per user', async () => {
  const a = await makeUser('counts-a@example.com');
  const b = await makeUser('counts-b@example.com');
  addAccount(a.userId, 'second@example.com');
  addMail(a, { subject: 'One', from: 'x@example.com', date: Date.now() });
  addMail(a, { subject: 'Two', from: 'x@example.com', date: Date.now() });

  const ua = find(a.userId);
  assert.equal(ua.usage.accounts, 2);
  assert.equal(ua.usage.messages, 2);
  assert.equal(ua.usage.storageBytes, 200); // the fixture stores 100 bytes a message

  // B's mail is not A's. A user with nothing reads as nothing, not as undefined.
  const ub = find(b.userId);
  assert.equal(ub.usage.accounts, 1);
  assert.equal(ub.usage.messages, 0);
  assert.equal(ub.usage.storageBytes, 0);
});

test('only live sessions count, and signing out everywhere ends them', async () => {
  const { userId } = await makeUser('sessions@example.com');
  const live = addSession(userId);
  addSession(userId);
  addSession(userId, Date.now() - 1_000); // expired; not a way in
  addSession(userId, Date.now() + 60_000, 'pending'); // stopped at the 2FA prompt; not signed in either
  assert.equal(find(userId).sessions, 2);

  db.prepare('INSERT INTO push_devices (id, user_id, token_hash, session_id, data_enc, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    newId(),
    userId,
    newId(),
    live,
    'x',
    Date.now(),
  );

  // Everything is cleared, but the number reported is the devices the operator was just shown.
  assert.equal(signOutEverywhere(userId), 2);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(userId).n, 0);
  assert.equal(find(userId).sessions, 0);
  // The phone that was registered from one of those sessions stops receiving pushes with it.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_devices WHERE user_id = ?').get(userId).n, 0);
});

test('signing one person out leaves everybody else signed in', async () => {
  const a = await makeUser('so-a@example.com');
  const b = await makeUser('so-b@example.com');
  addSession(a.userId);
  addSession(b.userId);
  signOutEverywhere(a.userId);
  assert.equal(find(a.userId).sessions, 0);
  assert.equal(find(b.userId).sessions, 1);
});

test('a suspension keeps its reason, its author and its date', async () => {
  const admin = await makeUser('admin@example.com');
  const { userId } = await makeUser('suspended@example.com');
  const before = Date.now();

  await updateUser(userId, { disabled: true });
  recordSuspension(userId, admin.userId, '  Card declined three months running  ');

  const u = find(userId);
  assert.ok(u.disabled);
  assert.equal(u.suspension?.reason, 'Card declined three months running'); // trimmed
  assert.equal(u.suspension?.by, admin.userId);
  assert.ok(u.suspension!.at >= before);

  // Lifting it leaves no trace of the old reason to resurface on a later suspension.
  await updateUser(userId, { disabled: false });
  clearSuspension(userId);
  const back = find(userId);
  assert.equal(back.disabled, false);
  assert.equal(back.suspension, undefined);
  assert.equal(db.prepare('SELECT disabled_reason AS r FROM users WHERE id = ?').get(userId).r, null);
});

test('an empty reason is stored as no reason, not as an empty string', async () => {
  const admin = await makeUser('admin2@example.com');
  const { userId } = await makeUser('noreason@example.com');
  await updateUser(userId, { disabled: true });
  recordSuspension(userId, admin.userId, '   ');
  assert.equal(find(userId).suspension?.reason, null);
});

test('a long reason is truncated rather than rejected', async () => {
  const admin = await makeUser('admin3@example.com');
  const { userId } = await makeUser('longreason@example.com');
  await updateUser(userId, { disabled: true });
  recordSuspension(userId, admin.userId, 'x'.repeat(900));
  assert.equal(find(userId).suspension?.reason?.length, 500);
});

test('the panel shows how well protected an account is', async () => {
  const { userId } = await makeUser('protected@example.com');
  assert.deepEqual(find(userId).mfa, { factors: 0, required: false, recoveryCodes: 0 });

  // What a real enrolment leaves behind: a factor, the requirement, and a sheet of recovery codes.
  const { secret } = totpBegin(userId, 'protected@example.com');
  totpConfirm(userId, secret, codeFor(secret), 'Phone');
  markMfaEnforced(userId);
  const codes = regenerateRecoveryCodes(userId);

  const mfa = find(userId).mfa;
  assert.equal(mfa.factors, 1);
  assert.equal(mfa.required, true);
  assert.equal(mfa.recoveryCodes, codes.length);

  // Spending one shows up in the panel, so an operator can see someone running out before they lock themselves out.
  assert.ok(recoveryVerify(userId, codes[0]));
  assert.equal(find(userId).mfa.recoveryCodes, codes.length - 1);
});

test('instance totals agree with the per-user rows', async () => {
  const before = instanceSummary();
  const { userId, accountId, folderId } = await makeUser('totals@example.com');
  addMail({ userId, accountId, folderId }, { subject: 'Hello', from: 'x@example.com', date: Date.now() });

  const after = instanceSummary();
  assert.equal(after.users, before.users + 1);
  assert.equal(after.messages, before.messages + 1);
  assert.equal(after.storageBytes, before.storageBytes + 100);

  const rows = listAdminUsers();
  assert.equal(after.users, rows.length);
  assert.equal(
    after.messages,
    rows.reduce((n, u) => n + u.usage.messages, 0),
  );
  assert.equal(
    after.disabled,
    rows.filter((u) => u.disabled).length,
  );
});

test('the admin list carries no mail and no credentials', async () => {
  const ctx = await makeUser('private@example.com');
  addMail(ctx, { subject: 'Quarterly numbers, confidential', from: 'cfo@example.com', date: Date.now(), text: 'Revenue was 4.1m' });

  const serialised = JSON.stringify(listAdminUsers());
  for (const secret of ['Quarterly numbers', 'Revenue was 4.1m', 'cfo@example.com']) {
    assert.ok(!serialised.includes(secret), `the admin list leaked: ${secret}`);
  }
  // Nor anything that would let an operator sign in as someone.
  for (const field of ['password', 'passwordHash', 'password_hash', 'dek', 'wrapped']) {
    assert.ok(!serialised.includes(field), `the admin list leaked a ${field} field`);
  }
});

test('the admin service never reads an encrypted column', () => {
  // The privacy promise in this file's header is a property of what it SELECTs. If a future query reaches for a
  // *_enc column, the promise is broken quietly and nothing else would catch it.
  const source = readFileSync(new URL('../src/services/admin.ts', import.meta.url), 'utf8');
  const sql = source.match(/'(SELECT|UPDATE|DELETE)[^']*'/g) ?? [];
  assert.ok(sql.length > 0, 'expected to find SQL to check');
  for (const stmt of sql) {
    assert.ok(!/_enc\b/.test(stmt), `admin.ts reads an encrypted column: ${stmt}`);
  }
});

/** Just enough of an Express req/res pair for the SSE hub to hold on to. */
function openStream(userId: string) {
  const written: string[] = [];
  let onClose = () => {};
  const res = {
    set: () => {},
    flushHeaders: () => {},
    write: (chunk: string) => written.push(chunk),
    end: () => {
      onClose();
    },
  };
  const req = { user: { id: userId }, on: (ev: string, fn: () => void) => { if (ev === 'close') onClose = fn; } };
  sseHandler(req as never, res as never);
  return { written, live: () => written.some((w) => w.includes('mail:new')) };
}

test('signing someone out cuts their live mail feed, not just their session row', async () => {
  const { userId } = await makeUser('stream@example.com');
  addSession(userId);
  const stream = openStream(userId);

  // Before: an open tab is fed every new message.
  publish(userId, { type: 'mail:new', messages: [] } as never);
  assert.ok(stream.live(), 'the stream should be receiving mail to begin with');

  signOutEverywhere(userId);

  // After: nothing more reaches it. An /api/events connection authenticates once, at connect time, so
  // deleting the session row on its own would leave sender, subject and snippet flowing to a device the
  // operator believes they have just cut off.
  const before = stream.written.length;
  publish(userId, { type: 'mail:new', messages: [] } as never);
  assert.equal(stream.written.length, before, 'a signed-out device is still being sent mail');
});

test('signing someone out also drops their push subscriptions', async () => {
  const { userId } = await makeUser('push@example.com');
  addSession(userId);
  db.prepare('INSERT INTO push_subscriptions (id, user_id, endpoint_hash, data_enc, created_at) VALUES (?, ?, ?, ?, ?)').run(
    newId(),
    userId,
    newId(),
    'x',
    Date.now(),
  );

  signOutEverywhere(userId);
  // A subscription is registered against the user, not the session, so the browser would otherwise keep
  // popping notifications carrying the subject line of every new message.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?').get(userId).n, 0);
});
