import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as OTPAuth from 'otpauth';
import { db } from '../src/db';
import {
  authLog,
  auditAuth,
  clearFactors,
  enrolmentPlan,
  hasFactor,
  listFactors,
  markMfaEnforced,
  mfaRequired,
  recentMfaReset,
  recoveryCodesLeft,
  recoveryVerify,
  regenerateRecoveryCodes,
  totpBegin,
  totpConfirm,
  totpVerify,
} from '../src/auth/mfa';
import { makeUser } from './fixtures';

/** A valid code from the authenticator app, for the step happening now. */
const codeFor = (secret: string, offsetSteps = 0) =>
  new OTPAuth.TOTP({ issuer: 'AuraMail', algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(secret) }).generate({
    timestamp: Date.now() + offsetSteps * 30_000,
  });

test('an authenticator app is only enrolled once it proves it works', async () => {
  const { userId } = await makeUser('totp@example.com');
  const { secret, uri } = totpBegin(userId, 'totp@example.com');
  assert.match(uri, /^otpauth:\/\/totp\//, 'the QR payload is a standard otpauth URI');
  assert.match(uri, /issuer=AuraMail/);

  // A wrong code enrols nothing — otherwise someone mistypes and locks themselves out at the next sign-in.
  assert.throws(() => totpConfirm(userId, secret, '000000', 'Phone'), /not right/);
  assert.equal(hasFactor(userId), false);

  const factor = totpConfirm(userId, secret, codeFor(secret), 'Phone');
  assert.equal(factor.kind, 'totp');
  assert.equal(factor.label, 'Phone');
  assert.equal(hasFactor(userId), true);
  assert.equal(listFactors(userId).length, 1);

  // The secret is never stored in the clear.
  const raw = db.prepare<[string], { data_enc: string }>('SELECT data_enc FROM user_mfa WHERE user_id = ?').get(userId)!.data_enc;
  assert.ok(!raw.includes(secret), 'the shared secret must not be readable in the database');
});

test('a code works once, and only once', async () => {
  const { userId } = await makeUser('replay@example.com');
  const { secret } = totpBegin(userId, 'replay@example.com');
  // Enrolling spends the current step, so the next one is what a real sign-in would use a moment later.
  totpConfirm(userId, secret, codeFor(secret), 'Phone');
  assert.equal(totpVerify(userId, codeFor(secret)), false, 'the code used to enrol is already spent');

  const code = codeFor(secret, 1);
  assert.equal(totpVerify(userId, code), true);
  // Someone reading it over a shoulder has thirty seconds; spending it twice must not work.
  assert.equal(totpVerify(userId, code), false, 'the same code must not be accepted twice');

  assert.equal(totpVerify(userId, '123456'), false);
  assert.equal(totpVerify(userId, 'abcdef'), false);
  assert.equal(totpVerify(userId, ''), false);
});

test('recovery codes are single use, and replacing them retires the old set', async () => {
  const { userId } = await makeUser('recovery@example.com');
  const codes = regenerateRecoveryCodes(userId);
  assert.equal(codes.length, 10);
  assert.equal(recoveryCodesLeft(userId), 10);
  assert.equal(new Set(codes).size, 10, 'no duplicates');

  // Stored hashed — a stolen database must not yield a way in.
  const stored = db.prepare<[string], { code_hash: string }>('SELECT code_hash FROM mfa_recovery_codes WHERE user_id = ? LIMIT 1').get(userId)!.code_hash;
  assert.ok(!codes.some((c) => stored.includes(c)), 'recovery codes must not be stored in the clear');

  assert.equal(recoveryVerify(userId, codes[0]), true);
  assert.equal(recoveryVerify(userId, codes[0]), false, 'a recovery code is spent when used');
  assert.equal(recoveryCodesLeft(userId), 9);

  // Typed as the user would, without the dash and in lower case.
  assert.equal(recoveryVerify(userId, codes[1].replace('-', '').toLowerCase()), true);
  assert.equal(recoveryVerify(userId, 'NOTA-REALCODE'), false);

  const replaced = regenerateRecoveryCodes(userId);
  assert.equal(recoveryCodesLeft(userId), 10);
  assert.equal(recoveryVerify(userId, codes[2]), false, 'the previous set stops working immediately');
  assert.equal(recoveryVerify(userId, replaced[0]), true);
});

test('clearing someone’s factors does not switch the requirement off', async () => {
  const { userId } = await makeUser('rescue@example.com');
  const { secret } = totpBegin(userId, 'rescue@example.com');
  totpConfirm(userId, secret, codeFor(secret), 'Phone');
  markMfaEnforced(userId);
  assert.equal(mfaRequired(userId), true);

  const cleared = clearFactors(userId);
  assert.equal(cleared, 1);
  assert.equal(hasFactor(userId), false);
  // The point: an administrator rescuing someone must not be able to quietly drop them to a password alone.
  assert.equal(mfaRequired(userId), true, 'the requirement is sticky, so the next sign-in must enrol again');
});

test('an admin who resets factors cannot also set the password straight away', async () => {
  const { userId } = await makeUser('takeover@example.com');
  assert.equal(recentMfaReset(userId), null);

  auditAuth('admin.mfa-reset', { userId, actorId: 'some-admin', detail: '1 removed' });
  const blocked = recentMfaReset(userId);
  assert.ok(blocked, 'the reset is remembered, so the two-step takeover is broken up');
  assert.match(blocked!, /ago/);

  const log = authLog(userId);
  assert.equal(log[0].event, 'admin.mfa-reset');
  assert.equal(log[0].actorId, 'some-admin');
});

test('a user with no factors is not asked for one until they have set one up', async () => {
  const { userId } = await makeUser('fresh@example.com');
  assert.equal(mfaRequired(userId), false);
  assert.equal(hasFactor(userId), false);
  assert.equal(recoveryCodesLeft(userId), 0);
});

/* ───────────── Enrolling after an administrator's rescue ───────────── */

/**
 * The rescue for a lost phone must not become a lockout.
 *
 * `mfa_enforced` is deliberately never cleared — that is the property that stops a rescue quietly downgrading
 * an account to a password alone. The enrolment that follows therefore has to work for somebody who is already
 * marked as requiring two-factor, which is exactly what the old "is this their first ever factor?" test got
 * wrong: it answered no, did nothing, and never signed them in.
 */
test('the enrolment after a rescue signs the person in', async () => {
  const { userId: id } = await makeUser();
  const { secret } = totpBegin(id, 'rescued@example.com');
  totpConfirm(id, secret, codeFor(secret), 'Old phone');
  markMfaEnforced(id);
  regenerateRecoveryCodes(id);

  // An administrator clears everything: the lost-phone rescue.
  clearFactors(id);
  assert.ok(mfaRequired(id), 'the requirement must survive the rescue');
  assert.equal(recoveryCodesLeft(id), 0, 'the rescue takes the old codes with it');

  // She is at the sign-in screen, password accepted, enrolling a replacement.
  const plan = enrolmentPlan(id, false);
  assert.equal(plan.signIn, true, 'she must be signed in, or the rescue is a permanent lockout');
  assert.equal(plan.issueCodes, true, 'she holds no recovery codes and must be given a fresh set');
});

test('enrolling a second factor from Settings neither signs you in again nor voids your codes', async () => {
  const { userId: id } = await makeUser();
  const { secret } = totpBegin(id, 'settings@example.com');
  totpConfirm(id, secret, codeFor(secret), 'Phone');
  markMfaEnforced(id);
  const codes = regenerateRecoveryCodes(id);

  const plan = enrolmentPlan(id, true);
  assert.equal(plan.signIn, false, 'she already has a session');
  assert.equal(plan.issueCodes, false, 'regenerating would silently void the codes she has written down');
  assert.equal(recoveryCodesLeft(id), codes.length);
});

test('a first-ever enrolment signs you in and hands over codes', async () => {
  const { userId: id } = await makeUser();
  const plan = enrolmentPlan(id, false);
  assert.deepEqual(plan, { issueCodes: true, signIn: true });
});
