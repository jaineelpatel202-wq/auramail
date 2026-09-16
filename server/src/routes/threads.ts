import { Router } from 'express';
import { uid } from '../auth/sessions';
import { db } from '../db';
import { HttpError, route } from '../lib/http';
import { ensureMessageBody } from '../services/mail/operations';
import { getThreadDetail } from '../services/store';

/** OWNER: Agent A (mail engine) — whole conversation across every folder. */
export const threadsRouter = Router();

threadsRouter.get(
  '/:threadId',
  route(async (req, res) => {
    const userId = uid(req);
    const threadId = String(req.params.threadId);
    const missing = db
      .prepare<[string, string], { id: string }>('SELECT id FROM messages WHERE user_id = ? AND thread_id = ? AND body_enc IS NULL ORDER BY date DESC LIMIT 10')
      .all(userId, threadId);
    for (const m of missing) {
      try {
        await ensureMessageBody(userId, m.id);
      } catch (err) {
        console.warn('[mail] on-demand body fetch failed', (err as Error).message);
      }
    }
    const detail = getThreadDetail(userId, threadId);
    if (!detail) throw new HttpError(404, 'Conversation not found');
    res.json(detail);
  }),
);
