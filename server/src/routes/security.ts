import { Router } from 'express';
import { z } from 'zod';
import { parse, route } from '../lib/http';
import { uid } from '../auth/sessions';
import { deleteKey, exportPublicKey, generateKeyPair, importKey, listKeys } from '../services/pgp';

/** OWNER: Agent B — OpenPGP key management. */
export const securityRouter = Router();

securityRouter.get(
  '/keys',
  route((req, res) => {
    res.json(listKeys(uid(req)));
  }),
);

securityRouter.post(
  '/keys/generate',
  route(async (req, res) => {
    const body = parse(
      z.object({
        name: z.string().trim().min(1).max(200),
        email: z.email().max(320),
        accountId: z.string().trim().min(1).max(64).nullish(),
        passphrase: z.string().max(500).nullish(),
      }),
      req.body,
    );
    res.status(201).json(await generateKeyPair(uid(req), body));
  }),
);

securityRouter.post(
  '/keys/import',
  route(async (req, res) => {
    const body = parse(
      z.object({
        armored: z.string().min(40).max(200_000),
        passphrase: z.string().max(500).nullish(),
        accountId: z.string().trim().min(1).max(64).nullish(),
      }),
      req.body,
    );
    res.status(201).json(await importKey(uid(req), body));
  }),
);

securityRouter.get(
  '/keys/:id/public',
  route((req, res) => {
    const key = exportPublicKey(uid(req), String(req.params.id));
    const safe = key.email.replace(/[^a-zA-Z0-9@._-]/g, '_');
    res
      .type('text/plain; charset=utf-8')
      .set('Content-Disposition', `attachment; filename="${safe}-${key.fingerprint.slice(-8)}.asc"`)
      .send(key.armored);
  }),
);

securityRouter.delete(
  '/keys/:id',
  route((req, res) => {
    deleteKey(uid(req), String(req.params.id));
    res.json({ ok: true });
  }),
);
