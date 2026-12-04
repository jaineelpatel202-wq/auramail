import { Router } from 'express';
import { z } from 'zod';
import type { MessageActionRequest, MessageListQuery } from '@shared/types';
import { uid } from '../auth/sessions';
import { asActingSession } from '../lib/actingSession';
import { HttpError, parse, qBool, route } from '../lib/http';
import { listMessageSummaries, listThreadSummaries } from '../services/mail/listing';
import { applyMessageAction, ensureMessageBody } from '../services/mail/operations';
import { getMessageDetail, getMessageRow } from '../services/store';

/** OWNER: Agent A (mail engine) — message lists (threaded/flat), detail, bulk actions. */
export const messagesRouter = Router();

const CATEGORY = z.enum(['primary', 'work', 'finance', 'social', 'promotions', 'updates', 'travel', 'personal', 'forums']);
const MAILBOX = z.enum(['inbox', 'sent', 'drafts', 'flagged', 'unread', 'junk', 'archive', 'trash', 'all', 'snoozed']);

const listQuery = z.object({
  view: z.enum(['unified', 'account', 'folder', 'label']).default('unified'),
  mailbox: MAILBOX.optional(),
  accountId: z.string().min(1).max(64).optional(),
  folderId: z.string().min(1).max(64).optional(),
  labelId: z.string().min(1).max(64).optional(),
  category: CATEGORY.optional(),
  unreadOnly: qBool.optional(),
  focus: z.enum(['focused', 'other']).optional(),
  threaded: qBool.optional(),
  cursor: z.string().max(500).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const actionBody = z
  .object({
    messageIds: z.array(z.string().min(1).max(64)).max(10_000).optional(),
    threadIds: z.array(z.string().min(1).max(64)).max(5_000).optional(),
    scopeFolderId: z.string().min(1).max(64).optional(),
    action: z.enum(['read', 'unread', 'flag', 'unflag', 'archive', 'trash', 'delete', 'spam', 'not_spam', 'move', 'categorize', 'label', 'unlabel']),
    folderId: z.string().min(1).max(64).optional(),
    category: CATEGORY.optional(),
    labelId: z.string().min(1).max(64).optional(),
  })
  .refine((b) => (b.messageIds?.length ?? 0) + (b.threadIds?.length ?? 0) > 0, { message: 'messageIds or threadIds is required' });

messagesRouter.get(
  '/',
  route((req, res) => {
    const userId = uid(req);
    const q = parse(listQuery, req.query) as MessageListQuery;
    if (q.threaded === false) res.json(listMessageSummaries(userId, q));
    else res.json(listThreadSummaries(userId, q));
  }),
);

messagesRouter.post(
  '/actions',
  route(async (req, res) => {
    const body = parse(actionBody, req.body) as MessageActionRequest;
    // Marked as this tab's own doing, so the live event does not come straight back and make it reload
    // everything it has already updated.
    res.json(await asActingSession(req.sessionId, () => applyMessageAction(uid(req), body)));
  }),
);

messagesRouter.get(
  '/:id',
  route(async (req, res) => {
    const userId = uid(req);
    const id = String(req.params.id);
    const row = getMessageRow(userId, id);
    if (!row) throw new HttpError(404, 'Message not found');
    // Reading never changes flags. Bodies of oversized messages are fetched on demand (BODY.PEEK).
    if (!row.body_enc) {
      try {
        await ensureMessageBody(userId, id);
      } catch (err) {
        console.warn('[mail] on-demand body fetch failed', (err as Error).message);
      }
    }
    const detail = getMessageDetail(userId, id);
    if (!detail) throw new HttpError(404, 'Message not found');
    res.json(detail);
  }),
);
