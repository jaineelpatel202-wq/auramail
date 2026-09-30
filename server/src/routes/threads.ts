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
    /*
     * Start the missing bodies downloading, and answer without waiting for them.
     *
     * This used to hold the response for up to two and a half seconds hoping they would arrive, which was the
     * right trade when the alternative was a blank pane. It is not any more: the client now draws the whole
     * conversation from the list row the moment it is clicked, so the only thing the wait bought was a later
     * first paint. A message whose body has not arrived comes back marked `bodyPending`, which the client
     * already knows how to show and how to ask for.
     *
     * The download still starts here, so the text usually lands before the reader has finished the header, and
     * `ensureMessageBody` makes the client's own request for that same message join this fetch rather than
     * start a second one.
     */
    for (const m of missing) {
      void ensureMessageBody(userId, m.id).catch((err: Error) => {
        console.warn('[mail] on-demand body fetch failed', err.message);
      });
    }
    const detail = getThreadDetail(userId, threadId);
    if (!detail) throw new HttpError(404, 'Conversation not found');
    res.json(detail);
  }),
);
