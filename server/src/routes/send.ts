import { Router } from 'express';
import { z } from 'zod';
import type { SendRequest } from '@shared/types';
import { parse, route } from '../lib/http';
import { uid } from '../auth/sessions';
import { cancelSend, enqueueSend, listOutbox, retrySend, sendNow } from '../services/outbound';

/** OWNER: Agent B — sending with undo (see docs/ARCHITECTURE.md §5). */
export const sendRouter = Router();

const id = z.string().trim().min(1).max(64);
const address = z.object({
  name: z.string().max(300).default(''),
  address: z.email().max(320),
});
const attachmentRef = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('upload'), uploadId: id }),
  z.object({ kind: z.literal('forward'), messageId: id, attachmentId: z.string().min(1).max(200) }),
]);

export const sendRequestSchema = z
  .object({
    accountId: id,
    to: z.array(address).max(500).default([]),
    cc: z.array(address).max(500).default([]),
    bcc: z.array(address).max(500).default([]),
    subject: z.string().max(2000).default(''),
    html: z.string().max(25_000_000).default(''),
    text: z.string().max(10_000_000).optional(),
    mode: z.enum(['new', 'reply', 'replyAll', 'forward']).default('new'),
    relatedMessageId: id.nullish(),
    attachments: z.array(attachmentRef).max(100).default([]),
    encrypt: z.boolean().optional(),
    sign: z.boolean().optional(),
    draftId: id.nullish(),
    replacesMessageId: id.nullish(),
    // Schedule send: up to a year ahead
    sendAt: z.number().int().positive().max(Date.now() + 400 * 86_400_000).nullish(),
    importance: z.enum(['high', 'normal', 'low']).optional(),
    readReceipt: z.boolean().optional(),
  })
  .refine((r) => r.to.length + r.cc.length + r.bcc.length > 0, { message: 'Add at least one recipient', path: ['to'] });

sendRouter.post(
  '/',
  route(async (req, res) => {
    const body = parse(sendRequestSchema, req.body) as SendRequest;
    res.status(202).json(await enqueueSend(uid(req), body));
  }),
);

sendRouter.get(
  '/outbox',
  route((req, res) => {
    res.json(listOutbox(uid(req)));
  }),
);

sendRouter.post(
  '/:outboxId/cancel',
  route((req, res) => {
    res.json(cancelSend(uid(req), String(req.params.outboxId)));
  }),
);

sendRouter.post(
  '/:outboxId/retry',
  route((req, res) => {
    res.json(retrySend(uid(req), String(req.params.outboxId)));
  }),
);

sendRouter.post(
  '/:outboxId/send-now',
  route((req, res) => {
    res.json(sendNow(uid(req), String(req.params.outboxId)));
  }),
);
