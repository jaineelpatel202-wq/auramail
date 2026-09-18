import { Router } from 'express';
import { z } from 'zod';
import { parse, route } from '../lib/http';
import { currentSessionId, requireAdmin, uid } from '../auth/sessions';
import { countAttempt } from '../auth/throttle';
import {
  clearFcmServiceAccount,
  countDevices,
  getFcmStatus,
  getVapidPublicKey,
  registerDevice,
  removeSubscription,
  saveSubscription,
  sendFcmToUser,
  sendPushToUser,
  setFcmServiceAccount,
  unregisterDevice,
} from '../services/notifications';

/** OWNER: Agent D (platform). Web Push subscriptions + native-app (Firebase Cloud Messaging) devices. */
export const pushRouter = Router();

const subscriptionSchema = z.object({
  endpoint: z.url().max(2048),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({
    p256dh: z.string().min(16).max(256),
    auth: z.string().min(8).max(128),
  }),
});

pushRouter.get(
  '/public-key',
  route((_req, res) => {
    res.json({ publicKey: getVapidPublicKey() });
  }),
);

pushRouter.post(
  '/subscribe',
  route((req, res) => {
    const body = parse(z.object({ subscription: subscriptionSchema }), req.body);
    saveSubscription(uid(req), body.subscription);
    res.json({ ok: true });
  }),
);

pushRouter.post(
  '/unsubscribe',
  route((req, res) => {
    const body = parse(z.object({ endpoint: z.string().min(1).max(2048) }), req.body);
    removeSubscription(uid(req), body.endpoint);
    res.json({ ok: true });
  }),
);

pushRouter.post(
  '/test',
  route(async (req, res) => {
    countAttempt([[`push-test:${uid(req)}`, 10]]);
    const sent = await sendPushToUser(uid(req), {
      title: 'AuraMail',
      body: 'Push notifications are working. New mail will appear like this.',
      tag: 'auramail-test',
      data: { url: '/mail/unified/inbox', event: null, whileOpen: true, chime: false },
    });
    res.json({ ok: sent > 0, sent });
  }),
);

/* ───────────── Native apps (Firebase Cloud Messaging) ───────────── */

pushRouter.get(
  '/fcm/status',
  route((req, res) => {
    const status = getFcmStatus();
    // Only admins learn which Firebase project is configured.
    res.json({ configured: status.configured, devices: countDevices(uid(req)), ...(req.user?.role === 'admin' ? { projectId: status.projectId, source: status.source } : {}) });
  }),
);

pushRouter.post(
  '/fcm/register',
  route((req, res) => {
    const body = parse(z.object({ token: z.string().min(20).max(4096), platform: z.literal('android'), name: z.string().max(100).optional() }), req.body);
    registerDevice(uid(req), currentSessionId(req), body);
    res.json({ ok: true });
  }),
);

pushRouter.post(
  '/fcm/unregister',
  route((req, res) => {
    const body = parse(z.object({ token: z.string().min(1).max(4096) }), req.body);
    res.json({ ok: unregisterDevice(uid(req), body.token) });
  }),
);

pushRouter.post(
  '/fcm/test',
  route(async (req, res) => {
    countAttempt([[`push-test:${uid(req)}`, 10]]);
    const sent = await sendFcmToUser(uid(req), { type: 'test' });
    res.json({ ok: sent > 0, sent });
  }),
);

pushRouter.put(
  '/fcm/config',
  requireAdmin,
  route((req, res) => {
    const body = parse(z.object({ serviceAccountJson: z.string().min(50).max(20_000) }), req.body);
    res.json(setFcmServiceAccount(body.serviceAccountJson));
  }),
);

pushRouter.delete(
  '/fcm/config',
  requireAdmin,
  route((_req, res) => {
    clearFcmServiceAccount();
    res.json({ ok: true });
  }),
);
