import { Router } from 'express';
import { z } from 'zod';
import type { AuthState } from '@shared/types';
import { HttpError, parse, route } from '../lib/http';
import { createSession, destroySession, requireAuth, uid } from '../auth/sessions';
import { validatePasswordStrength, verifyPassword } from '../auth/passwords';
import { countUsers, createUser, findUserRowByEmail, getUserRow, rowToUser, touchLogin, updateUser } from '../services/users';

export const authRouter = Router();

const attempts = new Map<string, { count: number; until: number }>();
function throttle(key: string) {
  const entry = attempts.get(key);
  if (entry && entry.until > Date.now() && entry.count >= 8) {
    throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  }
}
function recordFailure(key: string) {
  const entry = attempts.get(key);
  if (!entry || entry.until < Date.now()) attempts.set(key, { count: 1, until: Date.now() + 10 * 60_000 });
  else entry.count++;
}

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
    const weak = validatePasswordStrength(body.password);
    if (weak) throw new HttpError(400, weak);
    const user = await createUser({ ...body, role: 'admin' });
    createSession(res, user.id);
    touchLogin(user.id);
    res.status(201).json({ user });
  }),
);

authRouter.post(
  '/login',
  route(async (req, res) => {
    const body = parse(z.object({ email: z.string().trim().min(1).max(320), password: z.string().min(1).max(200) }), req.body);
    const key = `${req.ip}:${body.email.toLowerCase()}`;
    throttle(key);
    const row = findUserRowByEmail(body.email);
    const ok = row ? await verifyPassword(body.password, row.password_hash) : false;
    if (!row || !ok) {
      recordFailure(key);
      throw new HttpError(401, 'Invalid email or password');
    }
    if (row.disabled) throw new HttpError(403, 'This user has been disabled by an administrator');
    attempts.delete(key);
    createSession(res, row.id);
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
    if (!(await verifyPassword(body.currentPassword, row.password_hash))) throw new HttpError(400, 'Current password is incorrect');
    const weak = validatePasswordStrength(body.newPassword);
    if (weak) throw new HttpError(400, weak);
    await updateUser(row.id, { password: body.newPassword });
    createSession(res, row.id);
    res.json({ ok: true });
  }),
);
