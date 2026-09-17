/**
 * Search query engine over the blind index.
 *   1. parse operators / quoted phrases / free terms into AND-ed OR-groups of index tokens
 *   2. intersect group posting lists (rarest group first)
 *   3. apply scope + SQL filters, order by date desc, collapse duplicate copies (Gmail "All Mail")
 *   4. post-filter quoted phrases by decrypting candidates
 */
import type { MailCategory, SearchQuery, SearchResponse, SpecialUse } from '@shared/types';
import { db, placeholders } from '../../db';
import { searchToken, tryDecryptJson } from '../../crypto/cipher';
import { decodeMeta, getMessageSummaries, listFolders, type StoredBody } from '../store';
import { listAccounts } from '../accounts';
import { bodyText, fold } from '../ai/text';
import { MAX_PREFIX, normTokens, termGroup } from './tokenize';

const CATEGORIES: MailCategory[] = ['primary', 'work', 'finance', 'social', 'promotions', 'updates', 'travel', 'personal', 'forums'];

/** OR-group of index tokens (any may match). */
export type TokenGroup = string[];

export interface ParsedQuery {
  /** Every group must match (AND); within a group any token may match (OR) */
  groups: TokenGroup[];
  /** Messages matching any of these groups are excluded */
  exclude: TokenGroup[];
  /** Folded phrases that must appear verbatim (post-filter) */
  phrases: string[];
  hasAttachment?: boolean;
  unread?: boolean;
  flagged?: boolean;
  answered?: boolean;
  mailbox?: SpecialUse | 'unread' | 'flagged' | 'anywhere';
  folderNames: string[];
  accountTerms: string[];
  after?: number;
  before?: number;
  category?: MailCategory;
  /** true when the query has no constraint at all */
  empty: boolean;
}

const MAILBOX_ALIASES: Record<string, ParsedQuery['mailbox']> = {
  inbox: 'inbox',
  sent: 'sent',
  outbox: 'sent',
  draft: 'drafts',
  drafts: 'drafts',
  trash: 'trash',
  bin: 'trash',
  deleted: 'trash',
  junk: 'junk',
  spam: 'junk',
  archive: 'archive',
  archived: 'archive',
  all: 'anywhere',
  anywhere: 'anywhere',
  everywhere: 'anywhere',
  flagged: 'flagged',
  starred: 'flagged',
  unread: 'unread',
};

function parseDay(value: string, endOfDay = false): number | undefined {
  const m = value.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (!m) return undefined;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return undefined;
  if (endOfDay) d.setDate(d.getDate() + 1);
  return d.getTime();
}

function addressGroups(field: 'from' | 'to', value: string): TokenGroup[] {
  const v = fold(value).replace(/^<|>$/g, '').trim();
  if (!v) return [];
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return [[`${field}:${v}`]];
  if (/^@?[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(v)) return [[`${field}:${v.replace(/^@/, '')}`]];
  return normTokens(v).map((t) => [`${field}:${t}`]);
}

const freeGroups = (value: string): TokenGroup[] => normTokens(value).map((t) => termGroup(t));

export function parseSearchQuery(q: string, extra: Partial<SearchQuery> = {}): ParsedQuery {
  const parsed: ParsedQuery = { groups: [], exclude: [], phrases: [], folderNames: [], accountTerms: [], empty: true };
  const re = /(-?)([a-zA-Z_]+):("([^"]*)"|(\S+))|(-?)"([^"]*)"?|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q ?? ''))) {
    if (m[2] !== undefined) {
      const negate = m[1] === '-';
      const op = m[2].toLowerCase();
      const value = (m[4] ?? m[5] ?? '').trim();
      if (!value) continue;
      const target = negate ? parsed.exclude : parsed.groups;
      const lower = value.toLowerCase();
      switch (op) {
        case 'from':
        case 'sender':
          target.push(...addressGroups('from', value));
          break;
        case 'to':
        case 'cc':
        case 'bcc':
          target.push(...addressGroups('to', value));
          break;
        case 'subject':
          target.push(...normTokens(value).map((t) => [`subject:${t}`]));
          break;
        case 'att':
        case 'attachment':
        case 'filename':
          target.push(...normTokens(value).map((t) => [`att:${t}`]));
          break;
        case 'has':
          if (/^attach/.test(lower)) parsed.hasAttachment = !negate;
          else target.push([`att:${lower}`]); // has:pdf
          break;
        case 'is':
          if (lower === 'unread') parsed.unread = !negate;
          else if (lower === 'read') parsed.unread = negate;
          else if (lower === 'flagged' || lower === 'starred' || lower === 'important') parsed.flagged = !negate;
          else if (lower === 'unflagged' || lower === 'unstarred') parsed.flagged = negate;
          else if (lower === 'answered' || lower === 'replied') parsed.answered = !negate;
          break;
        case 'in':
        case 'folder':
        case 'label': {
          const alias = MAILBOX_ALIASES[lower];
          if (alias && op === 'in') parsed.mailbox = alias;
          else parsed.folderNames.push(lower);
          break;
        }
        case 'before':
        case 'until': {
          const ts = parseDay(value);
          if (ts !== undefined) parsed.before = ts;
          break;
        }
        case 'after':
        case 'since': {
          const ts = parseDay(value);
          if (ts !== undefined) parsed.after = ts;
          break;
        }
        case 'on': {
          const start = parseDay(value);
          if (start !== undefined) {
            parsed.after = start;
            parsed.before = parseDay(value, true);
          }
          break;
        }
        case 'category':
          if ((CATEGORIES as string[]).includes(lower)) parsed.category = lower as MailCategory;
          break;
        case 'account':
          parsed.accountTerms.push(lower);
          break;
        default:
          target.push(...freeGroups(`${op} ${value}`));
      }
    } else if (m[7] !== undefined) {
      const phrase = m[7].trim();
      if (!phrase) continue;
      const groups = freeGroups(phrase);
      if (m[6] === '-') {
        if (groups.length === 1) parsed.exclude.push(groups[0]);
        continue;
      }
      parsed.groups.push(...groups);
      if (groups.length > 1) parsed.phrases.push(phraseKey(phrase));
    } else if (m[8] !== undefined) {
      const term = m[8];
      if (term.startsWith('-') && term.length > 1) parsed.exclude.push(...freeGroups(term.slice(1)));
      else parsed.groups.push(...freeGroups(term));
    }
  }

  // Structured params from the query string
  if (extra.from) parsed.groups.push(...addressGroups('from', extra.from));
  if (extra.hasAttachment) parsed.hasAttachment = true;
  if (extra.unread) parsed.unread = true;
  if (extra.category) parsed.category = extra.category;
  if (extra.after) parsed.after = parseDay(extra.after) ?? parsed.after;
  if (extra.before) parsed.before = parseDay(extra.before) ?? parsed.before;

  const dedupe = (groups: TokenGroup[]) => {
    const seen = new Set<string>();
    return groups.filter((g) => {
      const k = g.join('|');
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  };
  parsed.groups = dedupe(parsed.groups);
  parsed.exclude = dedupe(parsed.exclude);
  parsed.empty =
    parsed.groups.length === 0 &&
    parsed.phrases.length === 0 &&
    parsed.hasAttachment === undefined &&
    parsed.unread === undefined &&
    parsed.flagged === undefined &&
    parsed.answered === undefined &&
    !parsed.mailbox &&
    parsed.folderNames.length === 0 &&
    parsed.accountTerms.length === 0 &&
    parsed.after === undefined &&
    parsed.before === undefined &&
    !parsed.category;
  return parsed;
}

/** Normalised phrase form used for verbatim matching: folded words joined by single spaces. */
export function phraseKey(s: string): string {
  return fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(' ');
}

/* ───────────── Posting lists ───────────── */

/** Posting-list size, capped (only used to order intersections — no need to count huge lists exactly). */
const COUNT_CAP = 20_000;
export function tokenCount(userId: string, token: string): number {
  return (
    db
      .prepare<[string, Buffer, number], { n: number }>('SELECT COUNT(*) AS n FROM (SELECT 1 FROM search_index WHERE user_id = ? AND token = ? LIMIT ?)')
      .get(userId, searchToken(userId, token), COUNT_CAP)?.n ?? 0
  );
}

export function postingIds(userId: string, token: string): string[] {
  return db.prepare('SELECT message_id FROM search_index WHERE user_id = ? AND token = ?').pluck().all(userId, searchToken(userId, token)) as string[];
}

/** Union of posting lists of a group. */
export function groupIds(userId: string, group: TokenGroup): Set<string> {
  const out = new Set<string>();
  for (const t of group) for (const id of postingIds(userId, t)) out.add(id);
  return out;
}

function filterPosting(userId: string, token: string, ids: string[], into: Set<string>) {
  const tok = searchToken(userId, token);
  for (let i = 0; i < ids.length; i += 900) {
    const chunk = ids.slice(i, i + 900);
    const rows = db
      .prepare(`SELECT message_id FROM search_index WHERE user_id = ? AND token = ? AND message_id IN (${placeholders(chunk.length)})`)
      .pluck()
      .all(userId, tok, ...chunk) as string[];
    for (const id of rows) into.add(id);
  }
}

/** Resolve a group's tokens: drop empty ones; long partial words fall back to their 12-char indexed prefix. */
function resolveGroup(userId: string, group: TokenGroup): { tokens: { token: string; count: number }[]; count: number } {
  const tokens: { token: string; count: number }[] = [];
  for (const token of group) {
    let count = tokenCount(userId, token);
    let use = token;
    if (count === 0) {
      const colon = token.indexOf(':');
      const field = colon > 0 ? token.slice(0, colon) : '';
      const word = field ? token.slice(colon + 1) : token;
      if (field && field !== 'att' && word.length > MAX_PREFIX && !word.includes('@') && !word.includes('.')) {
        use = `${field}:${word.slice(0, MAX_PREFIX)}`;
        count = tokenCount(userId, use);
      }
    }
    if (count > 0) tokens.push({ token: use, count });
  }
  return { tokens, count: tokens.reduce((a, t) => a + t.count, 0) };
}

/** AND-intersection of OR-groups, rarest group first. null = no token constraint. */
export function intersectGroups(userId: string, groups: TokenGroup[]): Set<string> | null {
  if (groups.length === 0) return null;
  const resolved = groups.map((g) => resolveGroup(userId, g)).sort((a, b) => a.count - b.count);
  if (resolved[0].count === 0) return new Set();
  let ids: string[] = [];
  const first = new Set<string>();
  for (const t of resolved[0].tokens) for (const id of postingIds(userId, t.token)) first.add(id);
  ids = [...first];
  for (let i = 1; i < resolved.length && ids.length > 0; i++) {
    const g = resolved[i];
    const next = new Set<string>();
    // Point lookups only pay off when the candidate set is tiny relative to the posting list;
    // otherwise one sequential read of the list is far cheaper than thousands of random B-tree probes.
    if (ids.length <= 300 || g.count > ids.length * 30) {
      for (const t of g.tokens) filterPosting(userId, t.token, ids, next);
      ids = ids.filter((id) => next.has(id));
    } else {
      for (const t of g.tokens) for (const id of postingIds(userId, t.token)) next.add(id);
      ids = ids.filter((id) => next.has(id));
    }
  }
  return new Set(ids);
}

/** AND of single tokens (convenience for callers with field-qualified tokens). */
export function intersectTokens(userId: string, tokens: string[]): Set<string> | null {
  return intersectGroups(userId, tokens.map((t) => [t]));
}

/* ───────────── Execution ───────────── */

export interface SearchRow {
  id: string;
  date: number;
  specialUse: SpecialUse | null;
}

export interface ExecuteOptions {
  scope: SearchQuery['scope'];
  accountId?: string;
  folderId?: string;
  /** Pre-computed candidate ids to AND with the parsed groups */
  restrictTo?: Set<string> | null;
  /** Max rows to phrase-check by decrypting (keeps worst case bounded) */
  phraseCheckLimit?: number;
}

/** Run a parsed query → deduplicated rows ordered by date desc (all matches, not paginated). */
export function executeSearch(userId: string, parsed: ParsedQuery, opts: ExecuteOptions): SearchRow[] {
  let candidates = intersectGroups(userId, parsed.groups);
  if (opts.restrictTo) {
    candidates = candidates ? new Set([...candidates].filter((id) => opts.restrictTo!.has(id))) : new Set(opts.restrictTo);
  }
  if (candidates && candidates.size === 0) return [];
  let excluded: Set<string> | null = null;
  if (parsed.exclude.length) {
    excluded = new Set();
    for (const g of parsed.exclude) for (const id of groupIds(userId, g)) excluded.add(id);
    if (candidates) {
      for (const id of excluded) candidates.delete(id);
      excluded = null;
      if (candidates.size === 0) return [];
    }
  }

  const where: string[] = ['m.user_id = ?'];
  const params: unknown[] = [userId];
  if (opts.scope === 'account' && opts.accountId) {
    where.push('m.account_id = ?');
    params.push(opts.accountId);
  }
  if (opts.scope === 'folder' && opts.folderId) {
    where.push('m.folder_id = ?');
    params.push(opts.folderId);
  }
  const mailbox = parsed.mailbox;
  if (mailbox === 'unread') where.push('m.seen = 0');
  else if (mailbox === 'flagged') where.push('m.flagged = 1');
  else if (mailbox && mailbox !== 'anywhere') {
    where.push('f.special_use = ?');
    params.push(mailbox);
  }
  if (opts.scope !== 'folder' && (!mailbox || mailbox === 'unread' || mailbox === 'flagged') && parsed.folderNames.length === 0) {
    where.push("(f.special_use IS NULL OR f.special_use NOT IN ('junk', 'trash'))");
  }
  if (parsed.folderNames.length) {
    const folders = listFolders(userId).filter((f) =>
      parsed.folderNames.some((n) => f.name.toLowerCase() === n || f.path.toLowerCase() === n || f.path.toLowerCase().endsWith('/' + n)),
    );
    if (folders.length === 0) return [];
    where.push(`m.folder_id IN (${placeholders(folders.length)})`);
    params.push(...folders.map((f) => f.id));
  }
  if (parsed.accountTerms.length) {
    const accounts = listAccounts(userId).filter((a) => parsed.accountTerms.some((t) => a.email.toLowerCase().includes(t) || a.displayName.toLowerCase().includes(t)));
    if (accounts.length === 0) return [];
    where.push(`m.account_id IN (${placeholders(accounts.length)})`);
    params.push(...accounts.map((a) => a.id));
  }
  if (parsed.hasAttachment !== undefined) where.push(`m.has_attachments = ${parsed.hasAttachment ? 1 : 0}`);
  if (parsed.unread !== undefined) where.push(`m.seen = ${parsed.unread ? 0 : 1}`);
  if (parsed.flagged !== undefined) where.push(`m.flagged = ${parsed.flagged ? 1 : 0}`);
  if (parsed.answered !== undefined) where.push(`m.answered = ${parsed.answered ? 1 : 0}`);
  if (parsed.after !== undefined) {
    where.push('m.date >= ?');
    params.push(parsed.after);
  }
  if (parsed.before !== undefined) {
    where.push('m.date < ?');
    params.push(parsed.before);
  }
  if (parsed.category) {
    where.push('m.category = ?');
    params.push(parsed.category);
  }

  type Row = { id: string; date: number; message_id_hash: string | null; special_use: SpecialUse | null };
  const base = `SELECT m.id, m.date, m.message_id_hash, f.special_use FROM messages m JOIN folders f ON f.id = m.folder_id WHERE ${where.join(' AND ')}`;
  let rows: Row[] = [];
  if (candidates && candidates.size <= 5000) {
    const ids = [...candidates];
    for (let i = 0; i < ids.length; i += 900) {
      const chunk = ids.slice(i, i + 900);
      rows.push(...(db.prepare(`${base} AND m.id IN (${placeholders(chunk.length)})`).all(...params, ...chunk) as Row[]));
    }
    rows.sort((a, b) => b.date - a.date);
  } else {
    for (const r of db.prepare(`${base} ORDER BY m.date DESC`).iterate(...params) as IterableIterator<Row>) {
      if (candidates && !candidates.has(r.id)) continue;
      if (excluded?.has(r.id)) continue;
      rows.push(r);
    }
  }

  // Collapse copies of the same Message-ID (e.g. INBOX + [Gmail]/All Mail), preferring real folders
  const out: SearchRow[] = [];
  const byHash = new Map<string, number>();
  for (const r of rows) {
    if (r.message_id_hash) {
      const idx = byHash.get(r.message_id_hash);
      if (idx !== undefined) {
        const existing = out[idx];
        if ((existing.specialUse === 'all' || existing.specialUse === 'trash') && r.special_use !== 'all' && r.special_use !== 'trash') {
          out[idx] = { id: r.id, date: r.date, specialUse: r.special_use };
        }
        continue;
      }
      byHash.set(r.message_id_hash, out.length);
    }
    out.push({ id: r.id, date: r.date, specialUse: r.special_use });
  }

  if (parsed.phrases.length === 0) return out;
  const limit = opts.phraseCheckLimit ?? 2000;
  const checked: SearchRow[] = [];
  const stmt = db.prepare<[string, string], { meta_enc: string; body_enc: string | null }>('SELECT meta_enc, body_enc FROM messages WHERE id = ? AND user_id = ?');
  for (const r of out.slice(0, limit)) {
    const row = stmt.get(r.id, userId);
    if (!row) continue;
    const meta = decodeMeta(userId, row);
    const body = tryDecryptJson<StoredBody>(userId, row.body_enc, { html: null, text: null });
    const hay =
      ' ' +
      phraseKey(
        [meta.subject, meta.from.name, meta.from.address, ...meta.to.map((a) => `${a.name} ${a.address}`), meta.attachments.map((a) => a.filename).join(' '), bodyText(body)].join(' \n '),
      ) +
      ' ';
    if (parsed.phrases.every((p) => hay.includes(' ' + p + ' '))) checked.push(r);
  }
  return checked;
}

function encodeCursor(offset: number) {
  return Buffer.from(JSON.stringify({ o: offset })).toString('base64url');
}

function decodeCursor(cursor?: string): number {
  if (!cursor) return 0;
  try {
    const v = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as { o?: number };
    return Number.isInteger(v.o) && (v.o as number) >= 0 ? (v.o as number) : 0;
  } catch {
    return 0;
  }
}

export function searchMessages(userId: string, query: SearchQuery): SearchResponse {
  const started = performance.now();
  const parsed = parseSearchQuery(query.q ?? '', query);
  const limit = Math.max(1, Math.min(200, query.limit ?? 50));
  if (parsed.empty) return { items: [], total: 0, nextCursor: null, tookMs: Math.round(performance.now() - started) };
  const rows = executeSearch(userId, parsed, { scope: query.scope, accountId: query.accountId, folderId: query.folderId });
  const offset = decodeCursor(query.cursor);
  const page = rows.slice(offset, offset + limit);
  const items = getMessageSummaries(userId, page.map((r) => r.id));
  return {
    items,
    total: rows.length,
    nextCursor: offset + limit < rows.length ? encodeCursor(offset + limit) : null,
    tookMs: Math.round((performance.now() - started) * 10) / 10,
  };
}
