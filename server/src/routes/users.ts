import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db';
import { HttpError, parse, route } from '../lib/http';
import { createSession, requireAdmin, uid } from '../auth/sessions';
import { checkNewPassword } from '../auth/passwords';
import { createUser, deleteUser, getUserRow, listUsers, updateUser } from '../services/users';

/** OWNER: Agent D (platform). Admin-only user management. */
export const usersRouter = Router();

usersRouter.use(requireAdmin);

const roleSchema = z.enum(['admin', 'user']);

async function assertStrong(password: string) {
  const weak = await checkNewPassword(password);
  if (weak) throw new HttpError(400, weak);
}

/** Active (enabled) admins other than `excludeId`. */
function otherActiveAdmins(excludeId: string): number {
  return (
    db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0 AND id != ?").get(excludeId) as { n: number }
  ).n;
}

usersRouter.get(
  '/',
  route((_req, res) => {
    res.json(listUsers());
  }),
);

usersRouter.post(
  '/',
  route(async (req, res) => {
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(100),
        email: z.email().max(320),
        password: z.string().max(200),
        role: roleSchema.default('user'),
      }),
      req.body,
    );
    await assertStrong(body.password);
    const user = await createUser(body);
    res.status(201).json(user);
  }),
);

usersRouter.patch(
  '/:id',
  route(async (req, res) => {
    const id = String(req.params.id);
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(100).optional(),
        email: z.email().max(320).optional(),
        password: z.string().max(200).optional(),
        role: roleSchema.optional(),
        disabled: z.boolean().optional(),
      }),
      req.body ?? {},
    );
    const row = getUserRow(id);
    if (!row) throw new HttpError(404, 'User not found');
    const self = id === uid(req);
    if (self && body.role === 'user' && row.role === 'admin') throw new HttpError(400, 'You cannot remove your own admin role');
    if (self && body.disabled === true) throw new HttpError(400, 'You cannot disable your own account');

    const losesAdmin = row.role === 'admin' && !row.disabled && (body.role === 'user' || body.disabled === true);
    if (losesAdmin && otherActiveAdmins(id) === 0) {
      throw new HttpError(409, 'At least one active administrator is required');
    }
    if (body.password !== undefined) await assertStrong(body.password);

    const user = await updateUser(id, body);
    // updateUser revokes sessions on password change — keep the acting admin signed in when editing themselves.
    if (self && body.password) createSession(res, id, req);
    res.json(user);
  }),
);

usersRouter.delete(
  '/:id',
  route((req, res) => {
    const id = String(req.params.id);
    if (id === uid(req)) throw new HttpError(400, 'You cannot delete your own account');
    const row = getUserRow(id);
    if (!row) throw new HttpError(404, 'User not found');
    if (row.role === 'admin' && !row.disabled && otherActiveAdmins(id) === 0) {
      throw new HttpError(409, 'At least one active administrator is required');
    }
    deleteUser(id);
    res.json({ ok: true });
  }),
);
