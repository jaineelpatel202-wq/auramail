import { Router } from 'express';
import { uid } from '../auth/sessions';
import { db } from '../db';
import { HttpError, route } from '../lib/http';
import { ensureMessageBody } from '../services/mail/operations';
import { getThreadDetail } from '../services/store';

/** OWNER: Agent A (mail engine) — whole conversation across every folder. */
export const threadsRouter = Router();

/**
 * Opening a conversation must not wait on the mail server. Only the messages that are shown open are worth fetching
 * here, they are fetched together rather than one after another, and the whole step gives up after a moment — the
 * rest are returned marked `bodyPending`, and the client asks for them (GET /messages/:id) as they are expanded.
 * Before this, opening an old thread could mean ten IMAP round trips in a row before a single byte came back.
 */
const BODIES_ON_OPEN = 2;
const BODY_BUDGET_MS = 2_500;

threadsRouter.get(
  '/:threadId',
  route(async (req, res) => {
    const userId = uid(req);
    const threadId = String(req.params.threadId);
    const missing = db
      .prepare<[string, string, number], { id: string }>(
        'SELECT id FROM messages WHERE user_id = ? AND thread_id = ? AND body_enc IS NULL ORDER BY date DESC LIMIT ?',
      )
      .all(userId, threadId, BODIES_ON_OPEN);
    if (missing.length) {
      const fetches = Promise.allSettled(
        missing.map((m) =>
          ensureMessageBody(userId, m.id).catch((err: Error) => {
            console.warn('[mail] on-demand body fetch failed', err.message);
          }),
        ),
      );
      // Whatever has arrived by the deadline is included; the rest keeps downloading in the background.
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([
        fetches,
        new Promise<void>((resolve) => {
          timer = setTimeout(resolve, BODY_BUDGET_MS);
        }),
      ]);
      clearTimeout(timer);
    }
    const detail = getThreadDetail(userId, threadId);
    if (!detail) throw new HttpError(404, 'Conversation not found');
    res.json(detail);
  }),
);
