import { Router } from 'express';
import { z } from 'zod';
import { parse, route } from '../lib/http';
import { uid } from '../auth/sessions';
import { flushUserData } from '../services/platform/flush';

/** OWNER: Agent D (platform). */
export const dataRouter = Router();

dataRouter.post(
  '/flush',
  route((req, res) => {
    const body = parse(
      z.object({
        scope: z.enum(['everything', 'mail', 'ai', 'contacts', 'notifications']),
        confirm: z.literal('FLUSH', { error: 'Type FLUSH to confirm' }),
      }),
      req.body,
    );
    flushUserData(uid(req), body.scope);
    res.json({ ok: true });
  }),
);
