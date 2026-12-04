import { Router } from 'express';
import { z } from 'zod';
import { uid } from '../auth/sessions';
import { parse, route } from '../lib/http';
import { readBriefing } from '../services/brokerage';

/** Council brokerage briefings: read one, so the web app can draft the offer for a person to check and send. */
export const brokerageRouter = Router();

brokerageRouter.get(
  '/:messageId',
  route(async (req, res) => {
    const { messageId } = parse(z.object({ messageId: z.string().min(1).max(64) }), req.params);
    res.set('Cache-Control', 'private, no-store');
    res.json(await readBriefing(uid(req), messageId));
  }),
);
