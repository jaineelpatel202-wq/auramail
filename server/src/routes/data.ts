import { Router } from 'express';
import { z } from 'zod';
import { parse, route } from '../lib/http';
import { uid } from '../auth/sessions';
import { countAttempt } from '../auth/throttle';
import { flushUserData } from '../services/platform/flush';
import { writeExport } from '../services/platform/export';

/** OWNER: Agent D (platform). */
export const dataRouter = Router();

dataRouter.post(
  '/flush',
  route((req, res) => {
    const body = parse(
      z.object({
        scope: z.enum(['everything', 'mail', 'ai', 'contacts', 'notifications']),
        confirm: z.literal('FLUSH', { error: 'Type FLUSH to confirm' }),
      }),
      req.body,
    );
    flushUserData(uid(req), body.scope);
    res.json({ ok: true });
  }),
);

/**
 * Everything we hold on you, as a zip of formats other software already reads.
 *
 * It streams, so a large mailbox does not have to fit in memory. Once the first byte is out the status code is
 * already sent, and a failure part-way can only be signalled by cutting the connection — which is what a client
 * sees as a broken download, and is better than handing someone a truncated archive that looks complete.
 */
dataRouter.get(
  '/export',
  route(async (req, res) => {
    const userId = uid(req);
    // Building one reads the whole mailbox; a handful an hour is plenty and stops it being a way to load the box.
    countAttempt([[`export:${userId}`, 3]]);
    const at = new Date();
    const stamp = at.toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="auramail-export-${stamp}.zip"`);
    res.setHeader('Cache-Control', 'no-store');
    try {
      const summary = await writeExport(userId, res, at);
      console.log(`[export] ${userId}: ${summary.messages} messages, ${summary.folders} folders, ${summary.contacts} contacts, ${summary.events} events`);
      res.end();
    } catch (err) {
      console.error('[export] failed part-way', err);
      res.destroy(); // the headers are long gone; a severed download is the only honest signal left
    }
  }),
);
