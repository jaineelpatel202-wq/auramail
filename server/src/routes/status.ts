import { Router } from 'express';
import { uid } from '../auth/sessions';
import { route } from '../lib/http';
import { requireAccount } from '../services/accounts';
import { checkAccountStatus, getAccountStatuses } from '../services/mail/engine';

/** OWNER: Agent A (mail engine) — live connection/sync status. */
export const statusRouter = Router();

statusRouter.get(
  '/',
  route((req, res) => {
    res.json(getAccountStatuses(uid(req)));
  }),
);

statusRouter.post(
  '/:accountId/check',
  route(async (req, res) => {
    const userId = uid(req);
    const accountId = String(req.params.accountId);
    requireAccount(userId, accountId);
    res.json(await checkAccountStatus(userId, accountId));
  }),
);
