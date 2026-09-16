import { Router } from 'express';
import { z } from 'zod';
import { notFound, parse, qBool, route } from '../lib/http';
import { uid } from '../auth/sessions';
import {
  clearNotifications,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../services/notifications';

/** OWNER: Agent D (platform). */
export const notificationsRouter = Router();

notificationsRouter.get(
  '/',
  route((req, res) => {
    const q = parse(z.object({ unreadOnly: qBool.optional() }), req.query);
    res.json(listNotifications(uid(req), q.unreadOnly ?? false));
  }),
);

notificationsRouter.post(
  '/read-all',
  route((req, res) => {
    markAllNotificationsRead(uid(req));
    res.json({ ok: true });
  }),
);

notificationsRouter.post(
  '/:id/read',
  route((req, res) => {
    if (!markNotificationRead(uid(req), String(req.params.id))) throw notFound('Notification not found');
    res.json({ ok: true });
  }),
);

notificationsRouter.delete(
  '/',
  route((req, res) => {
    clearNotifications(uid(req));
    res.json({ ok: true });
  }),
);
