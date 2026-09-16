import { Router } from 'express';
import { z } from 'zod';
import type { FilterInput } from '@shared/types';
import { parse, route } from '../lib/http';
import { uid } from '../auth/sessions';
import { createFilter, deleteFilter, listFilters, reorderFilters, runFilter, testFilter, updateFilter } from '../services/rules';

/** OWNER: Agent B — automated filters. */
export const filtersRouter = Router();

const id = z.string().trim().min(1).max(64);
const CATEGORIES = ['primary', 'work', 'finance', 'social', 'promotions', 'updates', 'travel', 'personal', 'forums'] as const;

const condition = z.object({
  field: z.enum(['from', 'to', 'cc', 'any_recipient', 'subject', 'body', 'sender_domain', 'has_attachment']),
  operator: z.enum(['contains', 'not_contains', 'equals', 'starts_with', 'ends_with', 'matches_regex', 'is_true', 'is_false']),
  value: z.string().max(1000).default(''),
});

const action = z.discriminatedUnion('type', [
  z.object({ type: z.literal('move'), folderId: id }),
  z.object({ type: z.literal('mark_read') }),
  z.object({ type: z.literal('flag') }),
  z.object({ type: z.literal('categorize'), category: z.enum(CATEGORIES) }),
  z.object({ type: z.literal('mark_spam') }),
  z.object({ type: z.literal('trash') }),
  z.object({ type: z.literal('no_notify') }),
]);

const filterFields = {
  name: z.string().trim().min(1).max(120),
  accountId: id.nullable(),
  matchType: z.enum(['all', 'any']),
  conditions: z.array(condition).min(1, 'Add at least one condition').max(25),
  actions: z.array(action).min(1, 'Add at least one action').max(10),
  enabled: z.boolean().optional(),
  priority: z.number().int().min(0).max(1_000_000).optional(),
  stopProcessing: z.boolean().optional(),
};

const createSchema = z.object({ ...filterFields, accountId: filterFields.accountId.default(null), matchType: filterFields.matchType.default('all') });
const patchSchema = z.object(filterFields).partial();

filtersRouter.get(
  '/',
  route((req, res) => {
    res.json(listFilters(uid(req)));
  }),
);

filtersRouter.post(
  '/',
  route((req, res) => {
    res.status(201).json(createFilter(uid(req), parse(createSchema, req.body) as FilterInput));
  }),
);

filtersRouter.post(
  '/reorder',
  route((req, res) => {
    const body = parse(z.object({ ids: z.array(id).max(1000) }), req.body);
    res.json(reorderFilters(uid(req), body.ids));
  }),
);

filtersRouter.post(
  '/test',
  route((req, res) => {
    const body = parse(
      z.object({
        accountId: id.nullish(),
        matchType: z.enum(['all', 'any']).default('all'),
        conditions: z.array(condition).min(1, 'Add at least one condition').max(25),
      }),
      req.body,
    );
    res.json(testFilter(uid(req), body));
  }),
);

filtersRouter.patch(
  '/:id',
  route((req, res) => {
    res.json(updateFilter(uid(req), String(req.params.id), parse(patchSchema, req.body) as Partial<FilterInput>));
  }),
);

filtersRouter.delete(
  '/:id',
  route((req, res) => {
    deleteFilter(uid(req), String(req.params.id));
    res.json({ ok: true });
  }),
);

filtersRouter.post(
  '/:id/run',
  route(async (req, res) => {
    const body = parse(z.object({ folderId: id.nullish() }), req.body ?? {});
    res.json(await runFilter(uid(req), String(req.params.id), body.folderId ?? null));
  }),
);
