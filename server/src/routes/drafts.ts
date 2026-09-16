import { Router } from 'express';
import { z } from 'zod';
import type { SendRequest } from '@shared/types';
import { HttpError, parse, route } from '../lib/http';
import { uid } from '../auth/sessions';
import { createDraft, deleteDraft, getDraft, listDrafts, updateDraft } from '../services/outbound';

/** OWNER: Agent B — local drafts. */
export const draftsRouter = Router();

const id = z.string().trim().min(1).max(64);
const address = z.object({ name: z.string().max(300).default(''), address: z.string().max(320) });

/** Drafts may be incomplete — validate shapes, not completeness. */
const draftRequest = z
  .object({
    accountId: id.optional(),
    to: z.array(address).max(500).optional(),
    cc: z.array(address).max(500).optional(),
    bcc: z.array(address).max(500).optional(),
    subject: z.string().max(2000).optional(),
    html: z.string().max(25_000_000).optional(),
    text: z.string().max(10_000_000).optional(),
    mode: z.enum(['new', 'reply', 'replyAll', 'forward']).optional(),
    relatedMessageId: id.nullish(),
    attachments: z
      .array(
        z.discriminatedUnion('kind', [
          z.object({ kind: z.literal('upload'), uploadId: id }),
          z.object({ kind: z.literal('forward'), messageId: id, attachmentId: z.string().min(1).max(200) }),
        ]),
      )
      .max(100)
      .optional(),
    encrypt: z.boolean().optional(),
    sign: z.boolean().optional(),
    draftId: id.nullish(),
  })
  .strip();

const draftBody = z.object({ accountId: id.nullish(), request: draftRequest.default({}) });

draftsRouter.get(
  '/',
  route((req, res) => {
    res.json(listDrafts(uid(req)));
  }),
);

draftsRouter.get(
  '/:id',
  route((req, res) => {
    const draft = getDraft(uid(req), String(req.params.id));
    if (!draft) throw new HttpError(404, 'Draft not found');
    res.json(draft);
  }),
);

draftsRouter.post(
  '/',
  route((req, res) => {
    const body = parse(draftBody, req.body);
    const accountId = body.accountId ?? body.request.accountId ?? null;
    res.status(201).json(createDraft(uid(req), accountId, body.request as Partial<SendRequest>));
  }),
);

draftsRouter.put(
  '/:id',
  route((req, res) => {
    const body = parse(draftBody, req.body);
    const accountId = body.accountId ?? body.request.accountId ?? null;
    res.json(updateDraft(uid(req), String(req.params.id), accountId, body.request as Partial<SendRequest>));
  }),
);

draftsRouter.delete(
  '/:id',
  route((req, res) => {
    if (!deleteDraft(uid(req), String(req.params.id))) throw new HttpError(404, 'Draft not found');
    res.json({ ok: true });
  }),
);
