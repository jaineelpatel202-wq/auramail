import { Router } from 'express';
import { z } from 'zod';
import { parse, qBool, qInt, route } from '../lib/http';
import { uid } from '../auth/sessions';
import { autocompleteContacts, createContact, deleteContact, listContacts, updateContact } from '../services/contacts';

/** OWNER: Agent B — contact book. */
export const contactsRouter = Router();

const listQuery = z.object({
  q: z.string().max(200).optional(),
  domain: z.string().max(253).optional(),
  tld: z.string().max(64).optional(),
  accountId: z.string().max(64).optional(),
  favorite: qBool.optional(),
  sort: z.enum(['recent', 'name', 'frequency']).optional(),
  limit: qInt(1000, 1, 5000),
  offset: qInt(0, 0),
});

contactsRouter.get(
  '/',
  route((req, res) => {
    const q = parse(listQuery, req.query);
    res.json(listContacts(uid(req), { ...q, q: q.q || undefined, domain: q.domain || undefined, tld: q.tld || undefined, accountId: q.accountId || undefined }));
  }),
);

contactsRouter.get(
  '/autocomplete',
  route((req, res) => {
    const q = parse(z.object({ q: z.string().max(200).default(''), limit: qInt(8, 1, 20) }), req.query);
    res.json(autocompleteContacts(uid(req), q.q, q.limit));
  }),
);

contactsRouter.post(
  '/',
  route((req, res) => {
    const body = parse(
      z.object({ email: z.string().trim().min(3).max(320), name: z.string().max(200).optional(), notes: z.string().max(10_000).optional() }),
      req.body,
    );
    res.status(201).json(createContact(uid(req), body));
  }),
);

contactsRouter.patch(
  '/:id',
  route((req, res) => {
    const body = parse(
      z.object({ name: z.string().max(200).optional(), notes: z.string().max(10_000).optional(), isFavorite: z.boolean().optional() }),
      req.body,
    );
    res.json(updateContact(uid(req), String(req.params.id), body));
  }),
);

contactsRouter.delete(
  '/:id',
  route((req, res) => {
    deleteContact(uid(req), String(req.params.id));
    res.json({ ok: true });
  }),
);
