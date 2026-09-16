import { Router } from 'express';
import { z } from 'zod';
import { parse, route } from '../lib/http';
import { uid } from '../auth/sessions';
import { createSignature, deleteSignature, listSignatures, updateSignature } from '../services/outbound';

/** OWNER: Agent B — signatures (HTML sanitized server-side). */
export const signaturesRouter = Router();

const base = z.object({
  accountId: z.string().trim().min(1).max(64).nullable(),
  name: z.string().trim().min(1).max(120),
  html: z.string().max(3_000_000),
  isDefaultNew: z.boolean().optional(),
  isDefaultReply: z.boolean().optional(),
});
const createSchema = base.extend({ accountId: base.shape.accountId.default(null) });
const patchSchema = base.partial();

signaturesRouter.get(
  '/',
  route((req, res) => {
    res.json(listSignatures(uid(req)));
  }),
);

signaturesRouter.post(
  '/',
  route((req, res) => {
    res.status(201).json(createSignature(uid(req), parse(createSchema, req.body)));
  }),
);

signaturesRouter.patch(
  '/:id',
  route((req, res) => {
    res.json(updateSignature(uid(req), String(req.params.id), parse(patchSchema, req.body)));
  }),
);

signaturesRouter.delete(
  '/:id',
  route((req, res) => {
    deleteSignature(uid(req), String(req.params.id));
    res.json({ ok: true });
  }),
);
