/**
 * OWNER: Agent B. Automated filters: storage, evaluation, test & run against stored mail.
 */
import type {
  Address,
  FilterAction,
  FilterCondition,
  FilterInput,
  MailFilter,
  MessageAction,
  MessageSummary,
  SpecialUse,
} from '@shared/types';
import { db, placeholders, tx } from '../../db';
import { encryptJson, tryDecryptJson } from '../../crypto/cipher';
import { newId } from '../../lib/ids';
import { HttpError, badRequest } from '../../lib/http';
import { publish } from '../../realtime/hub';
import { getAccount } from '../accounts';
import { SUMMARY_COLUMNS, decodeMeta, getFolderRow, rowToSummary, type MessageRow, type StoredBody } from '../store';
import { applyMessageAction } from '../mail/operations';
import { bodyText, domainOfAddress } from './text';

interface FilterRow {
  id: string;
  user_id: string;
  account_id: string | null;
  enabled: number;
  priority: number;
  data_enc: string;
  match_count: number;
  last_matched_at: number | null;
  created_at: number;
  updated_at: number;
}

interface FilterData {
  name: string;
  matchType: 'all' | 'any';
  conditions: FilterCondition[];
  actions: FilterAction[];
  stopProcessing: boolean;
}

const EMPTY: FilterData = { name: '(unreadable)', matchType: 'all', conditions: [], actions: [], stopProcessing: false };

function toFilter(userId: string, row: FilterRow, data?: FilterData): MailFilter {
  const d = data ?? tryDecryptJson<FilterData>(userId, row.data_enc, EMPTY);
  return {
    id: row.id,
    name: d.name,
    accountId: row.account_id,
    enabled: !!row.enabled,
    priority: row.priority,
    matchType: d.matchType,
    conditions: d.conditions,
    actions: d.actions,
    stopProcessing: d.stopProcessing,
    matchCount: row.match_count,
    lastMatchedAt: row.last_matched_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/* ───────────────────────── Evaluation ───────────────────────── */

export interface MatchTarget {
  from: Address;
  to: Address[];
  cc: Address[];
  bcc: Address[];
  subject: string;
  /** Lazily computed plain-text body */
  body: () => string;
  hasAttachment: boolean;
}

const regexCache = new Map<string, RegExp | null>();

/** Compile a user regex defensively: length-limited, no nested quantifiers/backreferences, case-insensitive. */
export function compileSafeRegex(pattern: string): RegExp | null {
  if (regexCache.has(pattern)) return regexCache.get(pattern)!;
  let re: RegExp | null = null;
  if (pattern.length <= 200 && !/\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)\s*[+*{]/.test(pattern) && !/\\[1-9]|\\k</.test(pattern)) {
    try {
      re = new RegExp(pattern, 'iu');
    } catch {
      try {
        re = new RegExp(pattern, 'i');
      } catch {
        re = null;
      }
    }
  }
  if (regexCache.size > 500) regexCache.clear();
  regexCache.set(pattern, re);
  return re;
}

export function regexProblem(pattern: string): string | null {
  if (pattern.length > 200) return 'Regular expression is too long (max 200 characters)';
  try {
    new RegExp(pattern, 'i');
  } catch (err) {
    return `Invalid regular expression: ${(err as Error).message}`;
  }
  if (!compileSafeRegex(pattern)) return 'Regular expression is too complex (nested quantifiers / backreferences are not allowed)';
  return null;
}

const ADDRESS_FIELDS = new Set(['from', 'to', 'cc', 'any_recipient', 'sender_domain']);
const MAX_REGEX_INPUT = 20_000;

function evalText(op: FilterCondition['operator'], values: string[], rawValue: string, candidates: string[], combined: string): boolean {
  switch (op) {
    case 'contains':
      return values.some((v) => combined.includes(v));
    case 'not_contains':
      return !values.some((v) => combined.includes(v));
    case 'equals':
      return values.some((v) => candidates.includes(v));
    case 'starts_with':
      return values.some((v) => candidates.some((c) => c.startsWith(v)));
    case 'ends_with':
      return values.some((v) => candidates.some((c) => c.endsWith(v)));
    case 'matches_regex': {
      const re = compileSafeRegex(rawValue);
      if (!re) return false;
      return [combined, ...candidates].some((s) => re.test(s.length > MAX_REGEX_INPUT ? s.slice(0, MAX_REGEX_INPUT) : s));
    }
    default:
      return false;
  }
}

function addressCandidates(a: Address): { candidates: string[]; combined: string } {
  const name = (a.name ?? '').trim().toLowerCase();
  const address = (a.address ?? '').trim().toLowerCase();
  const combined = name ? `${name} <${address}>` : address;
  return { candidates: [address, name, combined].filter(Boolean), combined };
}

export function evaluateCondition(cond: FilterCondition, target: MatchTarget): boolean {
  const rawValue = cond.value ?? '';
  if (cond.field === 'has_attachment') {
    if (cond.operator === 'is_true') return target.hasAttachment;
    if (cond.operator === 'is_false') return !target.hasAttachment;
    return false;
  }
  if (cond.operator === 'is_true' || cond.operator === 'is_false') return false;
  const normalized = rawValue.trim().toLowerCase();
  // Address-like fields accept several values separated by commas/semicolons/newlines ("any of")
  const values = (ADDRESS_FIELDS.has(cond.field) ? normalized.split(/[,;\n]+/) : [normalized])
    .map((v) => (cond.field === 'sender_domain' ? v.trim().replace(/^@/, '') : v.trim()))
    .filter(Boolean);
  if (values.length === 0 && cond.operator !== 'matches_regex') return false;

  switch (cond.field) {
    case 'from': {
      const { candidates, combined } = addressCandidates(target.from);
      return evalText(cond.operator, values, rawValue, candidates, combined);
    }
    case 'to':
    case 'cc':
    case 'any_recipient': {
      const list = cond.field === 'to' ? target.to : cond.field === 'cc' ? target.cc : [...target.to, ...target.cc, ...target.bcc];
      if (cond.operator === 'not_contains') {
        return list.every((a) => evalText('not_contains', values, rawValue, [], addressCandidates(a).combined));
      }
      return list.some((a) => {
        const { candidates, combined } = addressCandidates(a);
        return evalText(cond.operator, values, rawValue, candidates, combined);
      });
    }
    case 'sender_domain': {
      const domain = domainOfAddress(target.from.address ?? '');
      return evalText(cond.operator, values, rawValue, [domain], domain);
    }
    case 'subject': {
      const s = target.subject.toLowerCase();
      return evalText(cond.operator, values, rawValue, [s.trim()], s);
    }
    case 'body': {
      const b = target.body().toLowerCase();
      return evalText(cond.operator, values, rawValue, [b.trim()], b);
    }
    default:
      return false;
  }
}

export function evaluateFilter(f: Pick<MailFilter, 'matchType' | 'conditions'>, target: MatchTarget): boolean {
  if (f.conditions.length === 0) return false;
  return f.matchType === 'any' ? f.conditions.some((c) => evaluateCondition(c, target)) : f.conditions.every((c) => evaluateCondition(c, target));
}

/* ───────────────────────── Validation ───────────────────────── */

function validate(userId: string, input: Pick<FilterInput, 'accountId' | 'conditions' | 'actions'>) {
  if (input.accountId && !getAccount(userId, input.accountId)) throw new HttpError(404, 'Account not found');
  for (const c of input.conditions) {
    const boolOp = c.operator === 'is_true' || c.operator === 'is_false';
    if (c.field === 'has_attachment' && !boolOp) throw badRequest('"Has attachment" conditions must use is_true / is_false');
    if (c.field !== 'has_attachment' && boolOp) throw badRequest(`Operator ${c.operator} only applies to "has attachment"`);
    if (!boolOp && !c.value.trim()) throw badRequest('Condition values cannot be empty');
    if (c.operator === 'matches_regex') {
      const problem = regexProblem(c.value);
      if (problem) throw badRequest(problem);
    }
  }
  const forwards = input.actions.filter((a) => a.type === 'forward');
  if (forwards.length > 5) throw badRequest('A filter can divert to at most 5 addresses');
  for (const a of forwards) {
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(a.to.trim())) throw badRequest(`"${a.to}" is not a valid email address`);
  }
  for (const a of input.actions) {
    if (a.type !== 'move') continue;
    const folder = getFolderRow(userId, a.folderId);
    if (!folder) throw badRequest('The destination folder does not exist');
    if (!folder.selectable) throw badRequest('The destination folder cannot hold messages');
    if (input.accountId && folder.account_id !== input.accountId) {
      throw badRequest('The destination folder belongs to a different account than this filter');
    }
  }
}

/* ───────────────────────── CRUD ───────────────────────── */

const cache = new Map<string, MailFilter[]>();
export const invalidateFilterCache = (userId: string) => cache.delete(userId);

function rows(userId: string): FilterRow[] {
  return db.prepare<[string], FilterRow>('SELECT * FROM filters WHERE user_id = ? ORDER BY priority, created_at').all(userId);
}

export function listFilters(userId: string): MailFilter[] {
  return rows(userId).map((r) => toFilter(userId, r));
}

/** Enabled filters in priority order (cached; invalidated on every write). */
export function activeFilters(userId: string): MailFilter[] {
  let list = cache.get(userId);
  if (!list) {
    list = listFilters(userId).filter((f) => f.enabled);
    cache.set(userId, list);
  }
  return list;
}

function getRow(userId: string, id: string) {
  return db.prepare<[string, string], FilterRow>('SELECT * FROM filters WHERE id = ? AND user_id = ?').get(id, userId);
}

export function getFilter(userId: string, id: string): MailFilter {
  const row = getRow(userId, id);
  if (!row) throw new HttpError(404, 'Filter not found');
  return toFilter(userId, row);
}

export function createFilter(userId: string, input: FilterInput): MailFilter {
  validate(userId, input);
  const id = newId();
  const ts = Date.now();
  const priority =
    input.priority ?? (db.prepare('SELECT COALESCE(MAX(priority), -1) + 1 AS p FROM filters WHERE user_id = ?').get(userId) as { p: number }).p;
  const data: FilterData = {
    name: input.name.trim(),
    matchType: input.matchType,
    conditions: input.conditions,
    actions: input.actions,
    stopProcessing: input.stopProcessing ?? false,
  };
  db.prepare(
    `INSERT INTO filters (id, user_id, account_id, enabled, priority, data_enc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, userId, input.accountId ?? null, input.enabled === false ? 0 : 1, priority, encryptJson(userId, data), ts, ts);
  invalidateFilterCache(userId);
  return getFilter(userId, id);
}

export function updateFilter(userId: string, id: string, patch: Partial<FilterInput>): MailFilter {
  const current = getFilter(userId, id);
  const next = {
    name: patch.name?.trim() || current.name,
    accountId: patch.accountId === undefined ? current.accountId : patch.accountId,
    matchType: patch.matchType ?? current.matchType,
    conditions: patch.conditions ?? current.conditions,
    actions: patch.actions ?? current.actions,
    stopProcessing: patch.stopProcessing ?? current.stopProcessing,
    enabled: patch.enabled ?? current.enabled,
    priority: patch.priority ?? current.priority,
  };
  validate(userId, next);
  const data: FilterData = {
    name: next.name,
    matchType: next.matchType,
    conditions: next.conditions,
    actions: next.actions,
    stopProcessing: next.stopProcessing,
  };
  db.prepare('UPDATE filters SET account_id = ?, enabled = ?, priority = ?, data_enc = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
    next.accountId,
    next.enabled ? 1 : 0,
    next.priority,
    encryptJson(userId, data),
    Date.now(),
    id,
    userId,
  );
  invalidateFilterCache(userId);
  return getFilter(userId, id);
}

export function deleteFilter(userId: string, id: string) {
  const r = db.prepare('DELETE FROM filters WHERE id = ? AND user_id = ?').run(id, userId);
  if (r.changes === 0) throw new HttpError(404, 'Filter not found');
  invalidateFilterCache(userId);
}

export function reorderFilters(userId: string, ids: string[]): MailFilter[] {
  const existing = rows(userId);
  const known = new Set(existing.map((r) => r.id));
  const unknown = ids.filter((id) => !known.has(id));
  if (unknown.length) throw new HttpError(404, 'One or more filters were not found');
  const ordered = [...new Set(ids), ...existing.map((r) => r.id).filter((id) => !ids.includes(id))];
  const stmt = db.prepare('UPDATE filters SET priority = ? WHERE id = ? AND user_id = ?');
  tx(() => ordered.forEach((id, i) => stmt.run(i, id, userId)));
  invalidateFilterCache(userId);
  return listFilters(userId);
}

export function recordMatches(ids: string[], count = 1, at = Date.now()) {
  if (ids.length === 0 || count <= 0) return;
  db.prepare(`UPDATE filters SET match_count = match_count + ?, last_matched_at = ? WHERE id IN (${placeholders(ids.length)})`).run(count, at, ...ids);
}

/* ───────────────────────── Test & run against stored mail ───────────────────────── */

type ScanRow = MessageRow & { special_use: SpecialUse | null };

function scanMessages(
  userId: string,
  opts: { accountId?: string | null; folderId?: string | null; limit: number; needBody: boolean },
): ScanRow[] {
  const cols = opts.needBody ? 'm.*' : SUMMARY_COLUMNS.split(',').map((c) => `m.${c.trim()}`).join(', ');
  const where = ['m.user_id = ?'];
  const params: (string | number)[] = [userId];
  if (opts.accountId) {
    where.push('m.account_id = ?');
    params.push(opts.accountId);
  }
  if (opts.folderId) {
    where.push('m.folder_id = ?');
    params.push(opts.folderId);
  } else {
    // Never resurrect deleted/junk mail, and leave the user's own outgoing mail alone.
    where.push("(f.special_use IS NULL OR f.special_use NOT IN ('trash', 'junk', 'sent', 'drafts'))", 'm.is_outgoing = 0');
  }
  params.push(opts.limit);
  return db
    .prepare<(string | number)[], ScanRow>(
      `SELECT ${cols}, f.special_use FROM messages m JOIN folders f ON f.id = m.folder_id
       WHERE ${where.join(' AND ')} ORDER BY m.date DESC LIMIT ?`,
    )
    .all(...params);
}

function targetFromRow(userId: string, row: ScanRow): { target: MatchTarget; summary: () => MessageSummary } {
  const meta = decodeMeta(userId, row);
  let body: string | null = null;
  return {
    target: {
      from: meta.from,
      to: meta.to,
      cc: meta.cc,
      bcc: meta.bcc,
      subject: meta.subject,
      hasAttachment: !!row.has_attachments,
      body: () => {
        if (body === null) {
          const b = tryDecryptJson<StoredBody>(userId, row.body_enc, { html: null, text: null });
          body = bodyText(b.text, b.html) || meta.snippet;
        }
        return body;
      },
    },
    summary: () => rowToSummary(userId, row, meta),
  };
}

export function testFilter(
  userId: string,
  input: { accountId?: string | null; matchType: 'all' | 'any'; conditions: FilterCondition[] },
): { matched: number; sample: MessageSummary[] } {
  validate(userId, { accountId: input.accountId ?? null, conditions: input.conditions, actions: [] });
  const needBody = input.conditions.some((c) => c.field === 'body');
  const list = scanMessages(userId, { accountId: input.accountId, limit: 500, needBody });
  let matched = 0;
  const sample: MessageSummary[] = [];
  for (const row of list) {
    const { target, summary } = targetFromRow(userId, row);
    if (evaluateFilter(input, target)) {
      matched++;
      if (sample.length < 25) sample.push(summary());
    }
  }
  return { matched, sample };
}

const TERMINAL: FilterAction['type'][] = ['mark_spam', 'trash', 'move'];

export async function runFilter(userId: string, id: string, folderId?: string | null): Promise<{ matched: number; affected: number }> {
  const filter = getFilter(userId, id);
  if (folderId) {
    const folder = getFolderRow(userId, folderId);
    if (!folder) throw new HttpError(404, 'Folder not found');
    if (filter.accountId && folder.account_id !== filter.accountId) throw badRequest('That folder belongs to a different account than this filter');
  }
  const needBody = filter.conditions.some((c) => c.field === 'body');
  const list = scanMessages(userId, { accountId: filter.accountId, folderId, limit: 10_000, needBody });
  const matches: { id: string; accountId: string; folderId: string }[] = [];
  for (const row of list) {
    if (evaluateFilter(filter, targetFromRow(userId, row).target)) matches.push({ id: row.id, accountId: row.account_id, folderId: row.folder_id });
  }
  if (matches.length === 0) return { matched: 0, affected: 0 };

  let affected = 0;
  const apply = async (action: MessageAction, ids: string[], extra: { folderId?: string } = {}) => {
    let n = 0;
    for (let i = 0; i < ids.length; i += 500) {
      try {
        const r = await applyMessageAction(userId, { messageIds: ids.slice(i, i + 500), action, ...extra });
        n += r.affected;
      } catch (err) {
        throw new HttpError(502, `Could not apply "${action}": ${(err as Error).message}`);
      }
    }
    affected = Math.max(affected, n);
  };

  const ids = matches.map((m) => m.id);
  for (const action of filter.actions) {
    if (action.type === 'categorize') {
      let n = 0;
      const stmt = (chunk: string[]) =>
        db.prepare(`UPDATE messages SET category = ? WHERE user_id = ? AND id IN (${placeholders(chunk.length)})`).run(action.category, userId, ...chunk);
      for (let i = 0; i < ids.length; i += 500) n += stmt(ids.slice(i, i + 500)).changes;
      affected = Math.max(affected, n);
      const byAccount = new Map<string, Set<string>>();
      for (const m of matches) (byAccount.get(m.accountId) ?? byAccount.set(m.accountId, new Set()).get(m.accountId)!).add(m.folderId);
      for (const [accountId, folders] of byAccount) publish(userId, { type: 'mail:updated', accountId, folderIds: [...folders] });
    } else if (action.type === 'mark_read') {
      await apply('read', ids);
    } else if (action.type === 'flag') {
      await apply('flag', ids);
    }
  }
  const terminal = filter.actions.find((a) => TERMINAL.includes(a.type));
  if (terminal?.type === 'mark_spam') await apply('spam', ids);
  else if (terminal?.type === 'trash') await apply('trash', ids);
  else if (terminal?.type === 'move') {
    const folder = getFolderRow(userId, terminal.folderId);
    if (!folder) throw badRequest('The destination folder no longer exists');
    const movable = matches.filter((m) => m.accountId === folder.account_id && m.folderId !== folder.id).map((m) => m.id);
    if (movable.length) await apply('move', movable, { folderId: folder.id });
  }
  recordMatches([filter.id], matches.length);
  invalidateFilterCache(userId);
  return { matched: matches.length, affected };
}
