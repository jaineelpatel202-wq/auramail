import { Router } from 'express';
import { z } from 'zod';
import { HttpError, parse, qBool, route } from '../lib/http';
import { uid } from '../auth/sessions';
import { getAccount } from '../services/accounts';
import { getFolderRow } from '../services/store';
import { searchMessages } from '../services/search';

/** OWNER: Agent C — global search over the blind index. */
export const searchRouter = Router();

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
const emptyToUndefined = (v: unknown) => (v === '' ? undefined : v);

const querySchema = z.object({
  q: z.string().max(1000).default(''),
  scope: z.preprocess(emptyToUndefined, z.enum(['all', 'account', 'folder']).default('all')),
  accountId: z.preprocess(emptyToUndefined, z.string().max(64).optional()),
  folderId: z.preprocess(emptyToUndefined, z.string().max(64).optional()),
  from: z.preprocess(emptyToUndefined, z.string().max(320).optional()),
  hasAttachment: z.preprocess(emptyToUndefined, qBool.optional()),
  unread: z.preprocess(emptyToUndefined, qBool.optional()),
  after: z.preprocess(emptyToUndefined, day.optional()),
  before: z.preprocess(emptyToUndefined, day.optional()),
  category: z.preprocess(emptyToUndefined, z.enum(['primary', 'work', 'finance', 'social', 'promotions', 'updates', 'travel', 'personal', 'forums']).optional()),
  limit: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(200).default(50)),
  cursor: z.preprocess(emptyToUndefined, z.string().max(200).optional()),
});

searchRouter.get(
  '/',
  route(async (req, res) => {
    const userId = uid(req);
    const query = parse(querySchema, req.query);
    if (query.scope === 'account') {
      if (!query.accountId) throw new HttpError(400, 'accountId is required for scope=account');
      if (!getAccount(userId, query.accountId)) throw new HttpError(404, 'Account not found');
    }
    if (query.scope === 'folder') {
      if (!query.folderId) throw new HttpError(400, 'folderId is required for scope=folder');
      if (!getFolderRow(userId, query.folderId)) throw new HttpError(404, 'Folder not found');
    }
    res.set('Cache-Control', 'private, no-store');
    res.json(searchMessages(userId, query));
  }),
);
