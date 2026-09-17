import { Router } from 'express';
import { z } from 'zod';
import { uid } from '../auth/sessions';
import { parse, route } from '../lib/http';
import { createLabel, deleteLabel, LABEL_COLORS, listLabels, updateLabel } from '../services/labels';

/** Custom labels (AuraMail-only). Applying/removing labels goes through POST /api/messages/actions. */
export const labelsRouter = Router();

const color = z.enum(LABEL_COLORS as [string, ...string[]]);
const name = z.string().max(200);
const labelId = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);

labelsRouter.get(
  '/',
  route((req, res) => {
    res.json(listLabels(uid(req)));
  }),
);

labelsRouter.post(
  '/',
  route((req, res) => {
    const body = parse(z.object({ name, color }), req.body);
    res.status(201).json(createLabel(uid(req), body as Parameters<typeof createLabel>[1]));
  }),
);

labelsRouter.patch(
  '/:id',
  route((req, res) => {
    const id = parse(labelId, req.params.id);
    const body = parse(z.object({ name: name.optional(), color: color.optional(), sortOrder: z.number().int().min(0).max(100_000).optional() }), req.body);
    res.json(updateLabel(uid(req), id, body as Parameters<typeof updateLabel>[2]));
  }),
);

labelsRouter.delete(
  '/:id',
  route((req, res) => {
    deleteLabel(uid(req), parse(labelId, req.params.id));
    res.json({ ok: true });
  }),
);
