import { Router } from 'express';
import { z } from 'zod';
import type { MailTaskInput, MailTaskPatch, SweepRequest, ThreadStatePatch } from '@shared/types';
import { uid } from '../auth/sessions';
import { asActingSession } from '../lib/actingSession';
import { parse, route } from '../lib/http';
import { publish } from '../realtime/hub';
import { fetchMessageSource } from '../services/mail/operations';
import { decodeMeta, getMessageRow } from '../services/store';
import { HttpError } from '../lib/http';
import { getThreadStates, patchThreadStates } from '../services/organize/threadState';
import { blockSender, ignoreConversation, reportPhishing, sendReadReceipt, sweep, unsubscribe } from '../services/organize/actions';
import { createTask, deleteTask, listTasks, updateTask } from '../services/organize/tasks';
import { translateMessage } from '../services/organize/translate';

/** Outlook-style organising: pin, snooze, ignore, sweep, block, unsubscribe, phishing, receipts, To Do, translate. */
export const organizeRouter = Router();

const id = z.string().trim().min(1).max(64);
const time = z.number().int().positive().max(Date.now() + 5 * 365 * 86_400_000);

organizeRouter.post(
  '/threads/state',
  route((req, res) => {
    const body = parse(
      z.object({
        threadIds: z.array(id).min(1).max(1000),
        pinned: z.boolean().optional(),
        snoozedUntil: time.nullable().optional(),
        ignored: z.boolean().optional(),
        dueAt: time.nullable().optional(),
        reminderAt: time.nullable().optional(),
      }),
      req.body,
    ) as ThreadStatePatch;
    const userId = uid(req);
    patchThreadStates(userId, body);
    publish(userId, { type: 'mail:updated' }, { exceptSession: req.sessionId });
    res.json(Object.fromEntries(getThreadStates(userId, body.threadIds)));
  }),
);

organizeRouter.post(
  '/threads/:threadId/ignore',
  route(async (req, res) => {
    const { ignore } = parse(z.object({ ignore: z.boolean().default(true) }), req.body ?? {});
    const userId = uid(req);
    res.json(await asActingSession(req.sessionId, () => ignoreConversation(userId, String(req.params.threadId), ignore)));
  }),
);

organizeRouter.post(
  '/sweep',
  route(async (req, res) => {
    const body = parse(
      z.object({ messageId: id, action: z.enum(['trash', 'archive', 'move']), folderId: id.optional(), keepLatest: z.boolean().optional(), always: z.boolean().optional() }),
      req.body,
    ) as SweepRequest;
    res.json(await asActingSession(req.sessionId, () => sweep(uid(req), body)));
  }),
);

organizeRouter.post(
  '/block',
  route(async (req, res) => {
    const body = parse(z.object({ messageId: id.optional(), entry: z.string().max(320).optional(), domain: z.boolean().optional() }), req.body);
    res.json(await blockSender(uid(req), body));
  }),
);

organizeRouter.post(
  '/report-phishing',
  route(async (req, res) => {
    const { messageIds } = parse(z.object({ messageIds: z.array(id).min(1).max(50) }), req.body);
    res.json(await reportPhishing(uid(req), messageIds));
  }),
);

organizeRouter.post(
  '/messages/:id/unsubscribe',
  route(async (req, res) => {
    res.json(await unsubscribe(uid(req), String(req.params.id)));
  }),
);

organizeRouter.post(
  '/messages/:id/read-receipt',
  route(async (req, res) => {
    res.json(await sendReadReceipt(uid(req), String(req.params.id)));
  }),
);

organizeRouter.post(
  '/messages/:id/translate',
  route(async (req, res) => {
    const { language } = parse(z.object({ language: z.string().trim().min(2).max(40).regex(/^[\p{L} ()-]+$/u) }), req.body);
    res.json(await translateMessage(uid(req), String(req.params.id), language));
  }),
);

/** The original email, headers and all, as a .eml download. */
organizeRouter.get(
  '/messages/:id/eml',
  route(async (req, res) => {
    const userId = uid(req);
    const messageId = String(req.params.id);
    const row = getMessageRow(userId, messageId);
    if (!row) throw new HttpError(404, 'Message not found');
    const subject = decodeMeta(userId, row).subject || 'email';
    const source = await fetchMessageSource(userId, messageId);
    const name = subject.replace(/[\\/:*?"<>|\r\n\t]+/g, ' ').trim().slice(0, 80) || 'email';
    res.setHeader('Content-Type', 'message/rfc822');
    res.setHeader('Content-Disposition', `attachment; filename="email.eml"; filename*=UTF-8''${encodeURIComponent(name)}.eml`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(source);
  }),
);

/* ───────── To Do ───────── */

const taskInput = z.object({
  title: z.string().trim().min(1).max(500),
  notes: z.string().max(20_000).optional(),
  dueAt: time.nullable().optional(),
  important: z.boolean().optional(),
  messageId: id.nullish(),
  threadId: id.nullish(),
});

organizeRouter.get(
  '/tasks',
  route((req, res) => {
    res.json(listTasks(uid(req)));
  }),
);

organizeRouter.post(
  '/tasks',
  route((req, res) => {
    res.status(201).json(createTask(uid(req), parse(taskInput, req.body) as MailTaskInput));
  }),
);

organizeRouter.patch(
  '/tasks/:id',
  route((req, res) => {
    const patch = parse(taskInput.omit({ messageId: true, threadId: true }).partial().extend({ done: z.boolean().optional() }), req.body) as MailTaskPatch;
    res.json(updateTask(uid(req), String(req.params.id), patch));
  }),
);

organizeRouter.delete(
  '/tasks/:id',
  route((req, res) => {
    deleteTask(uid(req), String(req.params.id));
    res.json({ ok: true });
  }),
);
