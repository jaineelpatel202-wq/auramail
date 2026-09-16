import { Router } from 'express';
import { z } from 'zod';
import { parse, route } from '../lib/http';
import { uid } from '../auth/sessions';
import { attachFromCloud, listCloudFiles, saveAttachmentToCloud } from '../services/integrations';

/** OWNER: Agent D (platform). Google Drive / Dropbox / OneDrive file access. */
export const cloudRouter = Router();

const providerSchema = z.enum(['google_drive', 'dropbox', 'onedrive']);

cloudRouter.get(
  '/files',
  route(async (req, res) => {
    const q = parse(z.object({ provider: providerSchema, q: z.string().max(200).optional() }), req.query);
    res.json(await listCloudFiles(uid(req), q.provider, q.q ?? ''));
  }),
);

cloudRouter.post(
  '/save-attachment',
  route(async (req, res) => {
    const body = parse(
      z.object({ provider: providerSchema, messageId: z.string().min(1).max(64), attachmentId: z.string().min(1).max(200) }),
      req.body,
    );
    res.json(await saveAttachmentToCloud(uid(req), body.provider, body.messageId, body.attachmentId));
  }),
);

cloudRouter.post(
  '/attach',
  route(async (req, res) => {
    const body = parse(z.object({ provider: providerSchema, fileId: z.string().min(1).max(1000) }), req.body);
    res.json(await attachFromCloud(uid(req), body.provider, body.fileId));
  }),
);
