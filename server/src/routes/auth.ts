import { Router } from 'express';
import { z } from 'zod';
import type { AuthState } from '@shared/types';
import { HttpError, parse, route } from '../lib/http';
import { createSession, currentSessionId, destroySession, listSessions, requireAuth, revokeOtherSessions, revokeSessionById, uid } from '../auth/sessions';
import { checkNewPassword, dummyPasswordHash, verifyPassword } from '../auth/passwords';
import { beginLoginAttempt, countAttempt } from '../auth/throttle';
import { countUsers, createUser, findUserRowByEmail, getUserRow, rowToUser, touchLogin, updateUser } from '../services/users';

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
    succeeded();
    createSession(res, row.id, req);
    touchLogin(row.id);
    res.json({ user: rowToUser(row) });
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
