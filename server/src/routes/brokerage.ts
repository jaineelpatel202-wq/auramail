import { Router } from 'express';
import { z } from 'zod';
import { buildOfferHtml } from '@shared/brokerage';
import { uid } from '../auth/sessions';
import { HttpError, parse, route } from '../lib/http';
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

/**
 * The offer for a briefing, as HTML for the composer, built with the same template the web app uses. For the phone
 * app, which has no copy of shared/brokerage.ts. Nothing is sent: the person checks and sends it themselves.
 */
brokerageRouter.post(
  '/:messageId/offer',
  route(async (req, res) => {
    const { messageId } = parse(z.object({ messageId: z.string().min(1).max(64) }), req.params);
    const body = parse(
      z.object({
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
        startVisit: z.string().trim().max(60).nullable().default(null),
        afterAssessment: z.boolean().default(false),
        skipCalls: z.array(z.number().int().min(1).max(20)).max(20).optional(),
      }),
      req.body ?? {},
    );
    const data = await readBriefing(uid(req), messageId);
    if (!data.isBriefing || !data.briefing) throw new HttpError(404, 'This email is not a brokerage briefing');
    res.set('Cache-Control', 'private, no-store');
    res.json({ html: buildOfferHtml(data.briefing, { company: data.company ?? '', ...body }) });
  }),
);
