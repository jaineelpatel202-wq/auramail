import { Router } from 'express';
import { z } from 'zod';
import type { AccountInput, AccountPatch } from '@shared/types';
import { uid } from '../auth/sessions';
import { deleteBlob } from '../crypto/blobs';
import { db } from '../db';
import { HttpError, parse, route } from '../lib/http';
import { publish } from '../realtime/hub';
import { assertMailHostsAllowed, createAccount, deleteAccount, listAccounts, mergeEndpoint, PROVIDER_PRESETS, requireAccount, updateAccount } from '../services/accounts';
import { requestSync, testConnection } from '../services/mail/engine';
import { buildConsentUrl } from '../services/integrations';
import { blobIdFor } from '../services/mail/rows';
import { resetFolderHistory } from '../services/store';

/** OWNER: Agent A (mail engine) — accounts CRUD, provider presets, connection tests, manual sync. */
export const accountsRouter = Router();

const host = z
  .string()
  .trim()
  .min(1, 'Server host is required')
  .max(253)
  .regex(/^[^\s/\\@]+$/, 'Invalid host name');
const port = z.coerce.number().int().min(1).max(65535);

const endpointInput = z.object({
  host,
  port,
  secure: z.boolean(),
  user: z.string().trim().min(1, 'Username is required').max(320),
  password: z.string().max(1000).optional(),
});

const endpointRequired = endpointInput.extend({ password: z.string().min(1, 'Password is required').max(1000) });
const endpointPatch = z.object({
  host: host.optional(),
  port: port.optional(),
  secure: z.boolean().optional(),
  user: z.string().trim().min(1).max(320).optional(),
  password: z.string().max(1000).optional(),
});

const color = z.string().regex(/^#[0-9a-fA-F]{3,8}$/, 'Color must be a hex value');
/** How far back to download, in days. 0 asks for everything the server still has. */
const syncDays = z.number().int().min(0).max(3650);
const saveMode = z.enum(['auto', 'always', 'never']);

const accountInput = z.object({
  email: z.email().max(320),
  displayName: z.string().trim().max(200).default(''),
  color: color.optional(),
  provider: z.string().trim().max(50).optional(),
  syncEnabled: z.boolean().optional(),
  syncDays: syncDays.optional(),
  saveCopyToSent: saveMode.optional(),
  imap: endpointRequired,
  smtp: endpointRequired,
});

const accountPatch = z.object({
  email: z.email().max(320).optional(),
  displayName: z.string().trim().max(200).optional(),
  color: color.optional(),
  provider: z.string().trim().max(50).optional(),
  syncEnabled: z.boolean().optional(),
  syncDays: syncDays.optional(),
  saveCopyToSent: saveMode.optional(),
  sortOrder: z.number().int().min(0).max(10_000).optional(),
  imap: endpointPatch.optional(),
  smtp: endpointPatch.optional(),
});

const testStored = z.object({ accountId: z.string().min(1), imap: endpointPatch.optional(), smtp: endpointPatch.optional() });
const testFresh = z.object({ imap: endpointRequired, smtp: endpointRequired });

accountsRouter.get(
  '/',
  route((req, res) => {
    res.json(listAccounts(uid(req)));
  }),
);

/* ───────────── Sign in with Google / Microsoft (no password) ───────────── */

const oauthProvider = z.enum(['google', 'microsoft']);

/**
 * Start a mailbox sign-in. The client opens the returned URL in a popup; the provider sends the user back to the
 * shared OAuth callback, which links the mailbox (see routes/integrations.ts).
 */
accountsRouter.post(
  '/oauth/start',
  route((req, res) => {
    const { provider } = parse(z.object({ provider: oauthProvider }), req.body);
    res.json({ url: buildConsentUrl(uid(req), provider, 'mailbox') });
  }),
);

/** Sign in again for an existing OAuth mailbox whose token was revoked or expired. */
accountsRouter.post(
  '/:id/reconnect',
  route((req, res) => {
    const userId = uid(req);
    const account = requireAccount(userId, String(req.params.id));
    const provider = account.secret.oauth?.provider;
    if (!provider) throw new HttpError(400, 'This mailbox signs in with a password, not with Google or Microsoft');
    res.json({ url: buildConsentUrl(userId, provider, 'mailbox'), email: account.email });
  }),
);

accountsRouter.get(
  '/presets',
  route((_req, res) => {
    res.json(PROVIDER_PRESETS);
  }),
);

accountsRouter.post(
  '/test',
  route(async (req, res) => {
    const raw = (req.body ?? {}) as { accountId?: unknown };
    const body = raw.accountId !== undefined ? parse(testStored, req.body) : parse(testFresh, req.body);
    if ('accountId' in body) {
      const stored = requireAccount(uid(req), body.accountId).secret;
      res.json(await testConnection({ imap: mergeEndpoint(stored.imap, body.imap, 'IMAP'), smtp: mergeEndpoint(stored.smtp, body.smtp, 'SMTP') }));
      return;
    }
    res.json(await testConnection({ imap: body.imap, smtp: body.smtp }));
  }),
);

accountsRouter.post(
  '/',
  route(async (req, res) => {
    const userId = uid(req);
    const input = parse(accountInput, req.body) as AccountInput;
    await assertMailHostsAllowed(input.imap.host, input.smtp.host);
    const account = createAccount(userId, input);
    publish(userId, { type: 'accounts:updated' });
    res.status(201).json(account);
  }),
);

accountsRouter.patch(
  '/:id',
  route(async (req, res) => {
    const userId = uid(req);
    const patch = parse(accountPatch, req.body) as AccountPatch;
    await assertMailHostsAllowed(patch.imap?.host, patch.smtp?.host);
    const account = updateAccount(userId, String(req.params.id), patch);
    publish(userId, { type: 'accounts:updated' });
    res.json(account);
  }),
);

accountsRouter.delete(
  '/:id',
  route((req, res) => {
    const userId = uid(req);
    const accountId = String(req.params.id);
    requireAccount(userId, accountId);
    // Encrypted attachment/source blobs live on disk; rows cascade with the account.
    const cached = db
      .prepare<[string, string], { message_id: string; attachment_id: string }>(
        `SELECT c.message_id, c.attachment_id FROM attachment_cache c JOIN messages m ON m.id = c.message_id
         WHERE c.user_id = ? AND m.account_id = ? AND c.has_blob = 1`,
      )
      .all(userId, accountId);
    const localOnly = db
      .prepare<[string, string], { id: string }>('SELECT id FROM messages WHERE user_id = ? AND account_id = ? AND uid IS NULL')
      .all(userId, accountId);
    deleteAccount(userId, accountId);
    for (const c of cached) deleteBlob(userId, 'att', blobIdFor(c.message_id, c.attachment_id));
    for (const m of localOnly) deleteBlob(userId, 'src', m.id);
    publish(userId, { type: 'accounts:updated' });
    res.json({ ok: true });
  }),
);

/**
 * Download older mail: widen the sync window (0 = everything the server still has) and start fetching right away.
 * The walk resumes from wherever the last one stopped, so nothing already downloaded is fetched twice.
 */
accountsRouter.post(
  '/:id/history',
  route(async (req, res) => {
    const userId = uid(req);
    const accountId = String(req.params.id);
    requireAccount(userId, accountId);
    const { days } = parse(z.object({ days: syncDays.default(0) }), req.body ?? {});
    const account = updateAccount(userId, accountId, { syncDays: days });
    // updateAccount only resets the walk when the window actually changed; asking again should always restart it.
    resetFolderHistory(userId, accountId);
    await requestSync(userId, accountId);
    publish(userId, { type: 'accounts:updated' });
    res.json(account);
  }),
);

accountsRouter.post(
  '/:id/sync',
  route(async (req, res) => {
    const userId = uid(req);
    const accountId = String(req.params.id);
    requireAccount(userId, accountId);
    await requestSync(userId, accountId);
    res.json({ ok: true });
  }),
);
