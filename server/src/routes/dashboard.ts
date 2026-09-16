import { Router } from 'express';
import { z } from 'zod';
import { parse, route } from '../lib/http';
import { uid } from '../auth/sessions';
import { getDashboardOverview } from '../services/platform/dashboard';

/** OWNER: Agent D (platform). */
export const dashboardRouter = Router();

const CATEGORIES = ['primary', 'work', 'finance', 'social', 'promotions', 'updates', 'travel', 'personal', 'forums'] as const;
const emptyToUndefined = (v: unknown) => (v === '' || v === 'all' ? undefined : v);

const overviewQuery = z.object({
  weekStart: z.preprocess(emptyToUndefined, z.string().optional()),
  tzOffset: z.preprocess(emptyToUndefined, z.coerce.number().int().min(-900).max(900).optional()),
  accountId: z.preprocess(emptyToUndefined, z.string().max(64).optional()),
  category: z.preprocess(emptyToUndefined, z.enum(CATEGORIES).optional()),
  sender: z.preprocess(emptyToUndefined, z.string().max(320).optional()),
  domain: z.preprocess(emptyToUndefined, z.string().max(255).optional()),
});

dashboardRouter.get(
  '/overview',
  route((req, res) => {
    const q = parse(overviewQuery, req.query);
    res.json(getDashboardOverview(uid(req), q));
  }),
);
