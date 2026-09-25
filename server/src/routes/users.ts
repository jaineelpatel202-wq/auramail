import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db';
import { HttpError, parse, route } from '../lib/http';
import { createSession, requireAdmin, uid } from '../auth/sessions';
import { checkNewPassword } from '../auth/passwords';
import { auditAuth, authLog, clearFactors, recentMfaReset } from '../auth/mfa';
import { clearSuspension, instanceSummary, listAdminUsers, recordSuspension, signOutEverywhere } from '../services/admin';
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

/** Everyone on the instance, with what they hold and how protected they are. Never any mail content. */
usersRouter.get(
  '/admin',
  route((_req, res) => {
    res.json({ users: listAdminUsers(), summary: instanceSummary() });
  }),
);

/** End every session a user has, without touching their password. */
usersRouter.post(
  '/:id/sign-out',
  route((req, res) => {
    const id = String(req.params.id);
    if (!getUserRow(id)) throw new HttpError(404, 'User not found');
    const ended = signOutEverywhere(id);
    auditAuth('admin.signed-out', { userId: id, actorId: uid(req), ip: req.ip ?? null, detail: `${ended} session(s)` });
    res.json({ ok: true, ended });
  }),
);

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
        /** Why the account is being suspended — recorded so the decision has an author and a reason. */
        reason: z.string().trim().max(500).optional(),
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

    /*
     * Setting someone else's password is an account takeover unless it is watched.
     *
     * Two calls — clear the second factor, then set a password — turned an administrator into that person, with
     * no trace and no notice. The factor reset is now recorded and leaves a cooling-off period during which the
     * password cannot also be changed, so the takeover cannot be completed in one sitting and the owner's own
     * sign-in still asks for a factor they control.
     */
    if (body.password !== undefined && !self) {
      const recent = recentMfaReset(id);
      if (recent) throw new HttpError(409, `This user's sign-in methods were reset ${recent}. Setting their password is blocked until that has been reviewed.`);
      auditAuth('admin.password-set', { userId: id, actorId: uid(req), ip: req.ip ?? null });
    }

    const user = await updateUser(id, body);
    // updateUser revokes sessions on password change — keep the acting admin signed in when editing themselves.
    if (self && body.password) createSession(res, id, req);
    if (body.disabled !== undefined) {
      if (body.disabled) recordSuspension(id, uid(req), body.reason ?? null);
      else clearSuspension(id);
      auditAuth(body.disabled ? 'admin.disabled' : 'admin.enabled', { userId: id, actorId: uid(req), ip: req.ip ?? null, ...(body.reason ? { detail: body.reason } : {}) });
    }
    res.json(user);
  }),
);

/**
 * Clear someone's second factors, for the person who has lost their phone and their recovery codes.
 *
 * It deliberately does NOT switch the requirement off: their next sign-in has to enrol a new factor. And it is
 * written to the audit trail, which blocks an administrator from also setting their password for a while — the
 * two together are a takeover, either one alone is a rescue.
 */
usersRouter.post(
  '/:id/mfa/reset',
  route((req, res) => {
    const id = String(req.params.id);
    const row = getUserRow(id);
    if (!row) throw new HttpError(404, 'User not found');
    const cleared = clearFactors(id);
    auditAuth('admin.mfa-reset', { userId: id, actorId: uid(req), ip: req.ip ?? null, detail: `${cleared} removed` });
    res.json({ ok: true, cleared, note: 'They will be asked to set up a new sign-in method next time they sign in.' });
  }),
);

/** The sign-in events for one user, most recent first — who signed in, from where, and what an admin changed. */
usersRouter.get(
  '/:id/auth-log',
  route((req, res) => {
    res.json(authLog(String(req.params.id)));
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
