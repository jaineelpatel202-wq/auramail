import type { SearchQuery, SearchScope } from '@shared/types';
import { isCategory } from '@/features/mail/mailRoutes';

export const OPERATOR_HINTS: { token: string; insert: string; description: string }[] = [
  { token: 'from:', insert: 'from:', description: 'Sender name or address' },
  { token: 'to:', insert: 'to:', description: 'Recipient' },
  { token: 'subject:', insert: 'subject:', description: 'Words in the subject' },
  { token: 'has:attachment', insert: 'has:attachment ', description: 'Only mail with files' },
  { token: 'is:unread', insert: 'is:unread ', description: 'Unread mail' },
  { token: 'is:flagged', insert: 'is:flagged ', description: 'Flagged mail' },
  { token: 'after:', insert: 'after:', description: 'Date, e.g. after:2026-01-31' },
  { token: 'before:', insert: 'before:', description: 'Date, e.g. before:2026-06-30' },
];

/*
 * Recent searches, per user, and only until they sign out.
 *
 * In a mail client a search box holds names, employers, case numbers, diagnoses. These were kept under one
 * un-namespaced key that nothing cleared on sign-out, so on a shared browser profile the next person to sign in
 * was shown the last six things the previous one went looking for.
 *
 * The key now carries the user id, and sign-out deletes every one of them. localStorage is still the wrong
 * place for anything secret — it is readable by any script on this origin and survives a browser restart — so
 * what goes in is limited to what the person typed, and it is cleared the moment they leave.
 */
const RECENT_PREFIX = 'am.search.recent';
let recentKey = RECENT_PREFIX;

/** Scope the history to whoever is signed in. Called when the session is known. */
export function setSearchHistoryUser(userId: string | null) {
  recentKey = userId ? `${RECENT_PREFIX}.${userId}` : RECENT_PREFIX;
}

/** Remove every user's search history from this browser. Called on sign-out. */
export function clearAllRecentSearches() {
  try {
    for (const k of Object.keys(localStorage)) {
      if (k === RECENT_PREFIX || k.startsWith(`${RECENT_PREFIX}.`)) localStorage.removeItem(k);
    }
  } catch {
    /* storage unavailable */
  }
}

export function loadRecentSearches(): string[] {
  try {
    const raw = localStorage.getItem(recentKey);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

export function saveRecentSearch(q: string) {
  const term = q.trim();
  if (!term) return;
  try {
    const next = [term, ...loadRecentSearches().filter((x) => x !== term)].slice(0, 6);
    localStorage.setItem(recentKey, JSON.stringify(next));
  } catch {
    /* storage unavailable */
  }
}

export function clearRecentSearches() {
  try {
    localStorage.removeItem(recentKey);
  } catch {
    /* ignore */
  }
}

/** Filters used by the search page, all serialised in the URL. */
export type SearchFilters = Omit<SearchQuery, 'limit' | 'cursor'>;

export function parseSearchParams(params: URLSearchParams): SearchFilters {
  const scopeRaw = params.get('scope');
  const scope: SearchScope = scopeRaw === 'account' || scopeRaw === 'folder' ? scopeRaw : 'all';
  const cat = params.get('category');
  return {
    q: params.get('q') ?? '',
    scope,
    accountId: params.get('accountId') || undefined,
    folderId: params.get('folderId') || undefined,
    from: params.get('from') || undefined,
    hasAttachment: params.get('hasAttachment') === '1' || undefined,
    unread: params.get('unread') === '1' || undefined,
    after: params.get('after') || undefined,
    before: params.get('before') || undefined,
    category: isCategory(cat) ? cat : undefined,
  };
}

export function searchUrl(f: Partial<SearchFilters> & { q: string }): string {
  const p = new URLSearchParams();
  p.set('q', f.q);
  if (f.scope && f.scope !== 'all') p.set('scope', f.scope);
  if (f.scope !== 'all' && f.accountId) p.set('accountId', f.accountId);
  if (f.scope === 'folder' && f.folderId) p.set('folderId', f.folderId);
  if (f.from) p.set('from', f.from);
  if (f.hasAttachment) p.set('hasAttachment', '1');
  if (f.unread) p.set('unread', '1');
  if (f.after) p.set('after', f.after);
  if (f.before) p.set('before', f.before);
  if (f.category) p.set('category', f.category);
  return `/search?${p.toString()}`;
}

/** Request query: drops account/folder ids that don't apply to the scope. */
export function toRequestQuery(f: SearchFilters, extra: { limit: number; cursor?: string }) {
  return {
    q: f.q,
    scope: f.scope,
    accountId: f.scope !== 'all' ? f.accountId : undefined,
    folderId: f.scope === 'folder' ? f.folderId : undefined,
    from: f.from,
    hasAttachment: f.hasAttachment,
    unread: f.unread,
    after: f.after,
    before: f.before,
    category: f.category,
    limit: extra.limit,
    cursor: extra.cursor,
  };
}

export function hasAnyCriteria(f: SearchFilters): boolean {
  return !!(f.q.trim() || f.from || f.hasAttachment || f.unread || f.after || f.before || f.category);
}
