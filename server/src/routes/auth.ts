import { Router, type Request, type Response } from 'express';
import qrcode from 'qrcode';
import { z } from 'zod';
import type { AuthState } from '@shared/types';
import { HttpError, parse, route } from '../lib/http';
import { createSession, currentSessionId, currentSessionIdFor, destroySession, listSessions, promoteSession, requireAuth, requirePending, revokeOtherSessions, revokeSessionById, uid } from '../auth/sessions';
import {
  auditAuth,
  hasFactor,
  listFactors,
  mfaRequired,
  deleteFactor,
  markMfaEnforced,
  passkeyAuthenticationOptions,
  passkeyRegister,
  passkeyRegistrationOptions,
  passkeysAvailable,
  passkeyVerify,
  regenerateRecoveryCodes,
  totpBegin,
  totpConfirm,
  enrolmentPlan,
  recoveryCodesLeft,
  recoveryVerify,
  totpVerify,
} from '../auth/mfa';
import { checkNewPassword, dummyPasswordHash, verifyPassword } from '../auth/passwords';
import { beginLoginAttempt, countAttempt } from '../auth/throttle';

/**
 * Guesses at a second factor, per account, in the throttle's 15-minute window. Six digits is a million values,
 * so this is what turns "eventually" into "never" — and it is counted separately from the password so a correct
 * password cannot reset it.
 */
const MFA_ATTEMPTS = 10;
import { countUsers, createUser, findUserRowByEmail, getUser, getUserRow, rowToUser, touchLogin, updateUser } from '../services/users';

export const authRouter = Router();


authRouter.get(
  '/state',
  route((req, res) => {
    const state: AuthState = { setupRequired: countUsers() === 0, user: req.user ?? null };
    res.json(state);
  }),
);

authRouter.post(
  '/setup',
  route(async (req, res) => {
    if (countUsers() > 0) throw new HttpError(409, 'Setup already completed');
    const body = parse(z.object({ name: z.string().trim().min(1).max(100), email: z.email(), password: z.string().max(200) }), req.body);
    const weak = await checkNewPassword(body.password);
    if (weak) throw new HttpError(400, weak);
    const user = await createUser({ ...body, role: 'admin' }, { onlyIfNoUsers: true });
    createSession(res, user.id, req);
    touchLogin(user.id);
    res.status(201).json({ user });
  }),
);

authRouter.post(
  '/login',
  route(async (req, res) => {
    const body = parse(z.object({ email: z.string().trim().min(1).max(320), password: z.string().min(1).max(200) }), req.body);
    const succeeded = beginLoginAttempt(req.ip ?? 'unknown', body.email);
    const row = findUserRowByEmail(body.email);
    // Always run the password hash (against a dummy when the user doesn't exist) so response time doesn't reveal accounts.
    const ok = await verifyPassword(body.password, row?.password_hash ?? (await dummyPasswordHash()));
    if (!row || !ok) throw new HttpError(401, 'Invalid email or password');
    if (row.disabled) throw new HttpError(403, 'This user has been disabled by an administrator');

    // The password alone is not a successful login, so the attempt budget is NOT cleared here. Clearing it would
    // hand anyone holding a correct password a fresh set of guesses at the second factor on every try.
    const needsMfa = mfaRequired(row.id);
    const enrolled = hasFactor(row.id);
    if (needsMfa || enrolled) {
      createSession(res, row.id, req, enrolled ? 'pending' : 'enrolling');
      auditAuth('login.password', { userId: row.id, ip: req.ip ?? null, detail: enrolled ? 'awaiting second factor' : 'must enrol' });
      res.json({
        mfa: {
          required: true,
          // No factor but the requirement is sticky — an administrator cleared them, so set one up again.
          enrol: !enrolled,
          methods: listFactors(row.id).map((f) => f.kind),
          recoveryCodes: recoveryCodesLeft(row.id),
          passkeysAvailable: passkeysAvailable(),
        },
      });
      return;
    }

    succeeded();
    createSession(res, row.id, req, 'full');
    touchLogin(row.id);
    auditAuth('login.success', { userId: row.id, ip: req.ip ?? null });
    res.json({ user: rowToUser(row) });
  }),
);

/* ───────────────────────── second factor ───────────────────────── */

/** Where the sign-in has got to. Safe to call with a half-finished session; says nothing about who the user is. */
authRouter.get(
  '/2fa/state',
  route((req, res) => {
    if (req.user) {
      res.json({ stage: 'signed-in', factors: listFactors(req.user.id), recoveryCodes: recoveryCodesLeft(req.user.id), required: mfaRequired(req.user.id), passkeysAvailable: passkeysAvailable() });
      return;
    }
    const p = req.pending;
    if (!p) {
      res.json({ stage: 'signed-out' });
      return;
    }
    res.json({
      stage: p.level === 'enrolling' ? 'enrol' : 'verify',
      methods: listFactors(p.user.id).map((f) => f.kind),
      recoveryCodes: recoveryCodesLeft(p.user.id),
      passkeysAvailable: passkeysAvailable(),
    });
  }),
);

/** A code from the authenticator app, or a recovery code. */
authRouter.post(
  '/2fa/verify',
  route((req, res) => {
    const { code } = parse(z.object({ code: z.string().trim().min(4).max(32) }), req.body);
    const p = requirePending(req);
    // Six digits is a million guesses; the attempt budget is what makes that a wall rather than a formality.
    countAttempt([[`mfa:${p.user.id}`, MFA_ATTEMPTS]]);
    const viaTotp = totpVerify(p.user.id, code);
    const viaRecovery = !viaTotp && recoveryVerify(p.user.id, code);
    if (!viaTotp && !viaRecovery) {
      auditAuth('mfa.failed', { userId: p.user.id, ip: req.ip ?? null });
      throw new HttpError(401, 'That code is not right');
    }
    promoteSession(req, res, p.user.id);
    touchLogin(p.user.id);
    auditAuth(viaRecovery ? 'mfa.recovery-code' : 'mfa.totp', { userId: p.user.id, ip: req.ip ?? null });
    const user = getUser(p.user.id)!;
    res.json({ user, ...(viaRecovery ? { recoveryCodesLeft: recoveryCodesLeft(p.user.id) } : {}) });
  }),
);

/** Passkey: ask for a challenge, then send the authenticator's answer back. */
authRouter.post(
  '/2fa/passkey/options',
  route(async (req, res) => {
    const p = requirePending(req);
    res.json(await passkeyAuthenticationOptions(p.user.id, p.sessionId));
  }),
);

authRouter.post(
  '/2fa/passkey/verify',
  route(async (req, res) => {
    const p = requirePending(req);
    countAttempt([[`mfa:${p.user.id}`, MFA_ATTEMPTS]]);
    const ok = await passkeyVerify(p.user.id, p.sessionId, req.body as never);
    if (!ok) {
      auditAuth('mfa.failed', { userId: p.user.id, ip: req.ip ?? null, detail: 'passkey' });
      throw new HttpError(401, 'That passkey could not be verified');
    }
    promoteSession(req, res, p.user.id);
    touchLogin(p.user.id);
    auditAuth('mfa.passkey', { userId: p.user.id, ip: req.ip ?? null });
    res.json({ user: getUser(p.user.id)! });
  }),
);

/* ───────────────────────── enrolment ───────────────────────── */

/**
 * Enrolment works from two places: a signed-in session (Settings → Security) and a half-finished login that is
 * required to set a factor up before it can go anywhere. `enroller` resolves whichever it is, and refuses
 * anything else.
 */
function enroller(req: Request): { userId: string; sessionId: string; name: string } {
  if (req.user) {
    const sid = currentSessionIdFor(req);
    if (!sid) throw new HttpError(401, 'Authentication required');
    return { userId: req.user.id, sessionId: sid, name: req.user.email };
  }
  const p = requirePending(req);
  if (p.level !== 'enrolling') throw new HttpError(403, 'Finish signing in first');
  return { userId: p.user.id, sessionId: p.sessionId, name: p.user.email };
}

authRouter.post(
  '/2fa/enrol/passkey/options',
  route(async (req, res) => {
    const e = enroller(req);
    if (!passkeysAvailable()) throw new HttpError(400, 'Passkeys need AuraMail to be served over HTTPS. Use an authenticator app instead.');
    res.json(await passkeyRegistrationOptions(e.userId, e.name, e.sessionId));
  }),
);

authRouter.post(
  '/2fa/enrol/passkey',
  route(async (req, res) => {
    const e = enroller(req);
    const { name, response } = parse(z.object({ name: z.string().trim().max(60).default(''), response: z.unknown() }), req.body);
    const factor = await passkeyRegister(e.userId, e.sessionId, response as never, name);
    const first = finishEnrolment(req, res, e.userId);
    auditAuth('mfa.enrolled', { userId: e.userId, ip: req.ip ?? null, detail: 'passkey' });
    res.json({ factor, ...first });
  }),
);

authRouter.post(
  '/2fa/enrol/totp/start',
  route((req, res) => {
    const e = enroller(req);
    const { secret, uri } = totpBegin(e.userId, e.name);
    // The QR is rendered here so the web, Mac and Android clients don't each need a QR library.
    void qrcode.toDataURL(uri, { margin: 1, width: 240 }).then(
      (qr) => res.json({ secret, uri, qr }),
      () => res.json({ secret, uri }),
    );
  }),
);

authRouter.post(
  '/2fa/enrol/totp',
  route((req, res) => {
    const e = enroller(req);
    const { secret, code, name } = parse(
      z.object({ secret: z.string().trim().min(16).max(64), code: z.string().trim().min(6).max(8), name: z.string().trim().max(60).default('') }),
      req.body,
    );
    countAttempt([[`mfa-enrol:${e.userId}`, MFA_ATTEMPTS]]);
    const factor = totpConfirm(e.userId, secret, code, name);
    const first = finishEnrolment(req, res, e.userId);
    auditAuth('mfa.enrolled', { userId: e.userId, ip: req.ip ?? null, detail: 'totp' });
    res.json({ factor, ...first });
  }),
);

/**
 * Enrolment finished: make the requirement stick, hand over recovery codes if they have none, and — when this
 * was a forced enrolment mid-login — finish signing the person in.
 *
 * These are two separate questions and they used to be one flag. The old code asked "is this their first ever
 * factor?", and did nothing at all if it was not. But `mfa_enforced` is deliberately never cleared — not even
 * by an administrator's rescue — so after a rescue the answer was always "no". Someone who had lost their
 * phone would be made to enrol at the next sign-in, set up a new authenticator, have it accepted and stored…
 * and then not be signed in, because the session was never promoted. The next attempt did the same thing.
 * The rescue for a lockout locked them out permanently.
 */
function finishEnrolment(req: Request, res: Response, userId: string): { recoveryCodes?: string[]; user?: unknown } {
  markMfaEnforced(userId);
  const plan = enrolmentPlan(userId, !!req.user);
  const codes = plan.issueCodes ? { recoveryCodes: regenerateRecoveryCodes(userId) } : {};
  if (plan.signIn) {
    promoteSession(req, res, userId);
    touchLogin(userId);
    return { ...codes, user: getUser(userId)! };
  }
  return codes;
}

authRouter.get(
  '/2fa/factors',
  requireAuth,
  route((req, res) => {
    res.json({ factors: listFactors(uid(req)), recoveryCodes: recoveryCodesLeft(uid(req)), required: mfaRequired(uid(req)), passkeysAvailable: passkeysAvailable() });
  }),
);

/** Removing a factor needs the password, so a borrowed screen cannot strip someone's protection. */
authRouter.post(
  '/2fa/factors/:id/remove',
  requireAuth,
  route(async (req, res) => {
    const { password } = parse(z.object({ password: z.string().min(1).max(200) }), req.body);
    const userId = uid(req);
    countAttempt([[`mfa-remove:${userId}`, MFA_ATTEMPTS]]);
    const row = getUserRow(userId);
    if (!row || !(await verifyPassword(password, row.password_hash))) throw new HttpError(401, 'That password is not right');
    deleteFactor(userId, String(req.params.id));
    auditAuth('mfa.removed', { userId, actorId: userId, ip: req.ip ?? null });
    // The requirement stays on deliberately: the next sign-in asks for a new factor rather than silently
    // dropping back to a password alone.
    res.json({ factors: listFactors(userId), required: mfaRequired(userId) });
  }),
);

authRouter.post(
  '/2fa/recovery-codes',
  requireAuth,
  route(async (req, res) => {
    const { password } = parse(z.object({ password: z.string().min(1).max(200) }), req.body);
    const userId = uid(req);
    countAttempt([[`mfa-recovery:${userId}`, MFA_ATTEMPTS]]);
    const row = getUserRow(userId);
    if (!row || !(await verifyPassword(password, row.password_hash))) throw new HttpError(401, 'That password is not right');
    const codes = regenerateRecoveryCodes(userId);
    auditAuth('mfa.recovery-regenerated', { userId, actorId: userId, ip: req.ip ?? null });
    res.json({ codes });
  }),
);

authRouter.post(
  '/logout',
  route((req, res) => {
    destroySession(req, res);
    res.json({ ok: true });
  }),
);

authRouter.get(
  '/me',
  requireAuth,
  route((req, res) => {
    res.json({ user: req.user });
  }),
);

authRouter.patch(
  '/profile',
  requireAuth,
  route(async (req, res) => {
    const body = parse(z.object({ name: z.string().trim().min(1).max(100) }), req.body);
    res.json({ user: await updateUser(uid(req), { name: body.name }) });
  }),
);

authRouter.post(
  '/change-password',
  requireAuth,
  route(async (req, res) => {
    const body = parse(z.object({ currentPassword: z.string(), newPassword: z.string().max(200) }), req.body);
    const row = getUserRow(uid(req))!;
    countAttempt([[`password-change:${row.id}`, 8]]);
    if (!(await verifyPassword(body.currentPassword, row.password_hash))) throw new HttpError(400, 'Current password is incorrect');
    const weak = await checkNewPassword(body.newPassword);
    if (weak) throw new HttpError(400, weak);
    await updateUser(row.id, { password: body.newPassword });
    createSession(res, row.id, req);
    res.json({ ok: true });
  }),
);

/* ───────────── Signed-in devices ───────────── */

authRouter.get(
  '/sessions',
  requireAuth,
  route((req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json(listSessions(uid(req), currentSessionId(req)));
  }),
);

authRouter.delete(
  '/sessions/:id',
  requireAuth,
  route((req, res) => {
    const id = String(req.params.id);
    if (currentSessionId(req)?.startsWith(id)) throw new HttpError(400, 'Use Sign out to end this session');
    if (!revokeSessionById(uid(req), id)) throw new HttpError(404, 'Session not found');
    res.json({ ok: true });
  }),
);

authRouter.post(
  '/sessions/revoke-others',
  requireAuth,
  route((req, res) => {
    res.json({ ok: true, revoked: revokeOtherSessions(uid(req), currentSessionId(req)) });
  }),
);
