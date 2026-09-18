import { Router } from 'express';
import { z } from 'zod';
import { parse, route } from '../lib/http';
import { uid } from '../auth/sessions';
import { getVapidPublicKey, removeSubscription, saveSubscription, sendPushToUser } from '../services/notifications';

/** OWNER: Agent D (platform). Web Push subscription management. */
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
    const sent = await sendPushToUser(uid(req), {
      title: 'AuraMail',
      body: 'Push notifications are working. New mail will appear like this.',
      tag: 'auramail-test',
      data: { url: '/mail/unified/inbox', event: null, whileOpen: true, chime: false },
    });
    res.json({ ok: sent > 0, sent });
  }),
);
