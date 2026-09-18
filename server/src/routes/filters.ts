import { Router } from 'express';
import { z } from 'zod';
import type { FilterInput } from '@shared/types';
import { HttpError, parse, route } from '../lib/http';
import { uid } from '../auth/sessions';
import { verifyPassword } from '../auth/passwords';
import { countAttempt } from '../auth/throttle';
import { getUserRow } from '../services/users';
import { announceForwarding } from '../services/rules/divert';
import { clearDiverts, createFilter, deleteFilter, getFilter, listDiverts, listFilters, reorderFilters, runFilter, testFilter, updateFilter } from '../services/rules';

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
  z.object({ type: z.literal('forward'), to: z.email().max(320) }),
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
  /** Required when a filter starts forwarding to an address it didn't forward to before */
  currentPassword: z.string().max(200).optional(),
};

const forwardTargets = (actions: FilterInput['actions'] | undefined) =>
  new Set((actions ?? []).filter((a) => a.type === 'forward').map((a) => (a as { to: string }).to.trim().toLowerCase()));

/**
 * Forwarding mail to a new address is the classic way to keep reading someone's mail after stealing a session, so it
 * needs the account password (brute-force limited) — a session cookie alone is not enough.
 */
async function requirePasswordForNewTargets(userId: string, before: Set<string>, after: Set<string>, password: string | undefined): Promise<string[]> {
  const added = [...after].filter((t) => !before.has(t));
  if (added.length === 0) return added;
  if (!password) throw new HttpError(403, 'Enter your password to forward mail to a new address', { passwordRequired: true });
  countAttempt([[`forward-password:${userId}`, 8]]);
  const row = getUserRow(userId);
  if (!row || !(await verifyPassword(password, row.password_hash))) {
    throw new HttpError(403, 'Incorrect password', { passwordRequired: true });
  }
  return added;
}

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
  route(async (req, res) => {
    const userId = uid(req);
    const { currentPassword, ...input } = parse(createSchema, req.body);
    const added = await requirePasswordForNewTargets(userId, new Set(), forwardTargets(input.actions as FilterInput['actions']), currentPassword);
    const filter = createFilter(userId, input as FilterInput);
    if (added.length) void announceForwarding(userId, filter.name, added);
    res.status(201).json(filter);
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

/** Divert log: every email auto-forwarded by a filter's "forward" action. */
filtersRouter.get(
  '/diverts',
  route((req, res) => {
    const q = parse(z.object({ limit: z.coerce.number().int().min(1).max(500).default(200) }), req.query);
    res.set('Cache-Control', 'private, no-store');
    res.json(listDiverts(uid(req), q.limit));
  }),
);

filtersRouter.delete(
  '/diverts',
  route((req, res) => {
    // Only entries older than 30 days can be removed: the log is an audit trail of where your mail went.
    res.json({ ok: true, removed: clearDiverts(uid(req)) });
  }),
);

filtersRouter.patch(
  '/:id',
  route(async (req, res) => {
    const userId = uid(req);
    const id = String(req.params.id);
    const { currentPassword, ...patch } = parse(patchSchema, req.body);
    const current = getFilter(userId, id);
    const added = patch.actions
      ? await requirePasswordForNewTargets(userId, forwardTargets(current.actions), forwardTargets(patch.actions as FilterInput['actions']), currentPassword)
      : [];
    // Re-enabling a disabled forwarding filter also re-authorises forwarding.
    const reenabled = patch.enabled === true && !current.enabled ? [...forwardTargets(patch.actions as FilterInput['actions'] ?? current.actions)] : [];
    if (reenabled.length && added.length === 0) await requirePasswordForNewTargets(userId, new Set(), new Set(reenabled), currentPassword);
    const filter = updateFilter(userId, id, patch as Partial<FilterInput>);
    const announced = [...new Set([...added, ...reenabled])];
    if (announced.length) void announceForwarding(userId, filter.name, announced);
    res.json(filter);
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
