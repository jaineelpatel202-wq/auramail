import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { AtSign, ChevronDown, Clock, CornerDownLeft, Folder as FolderIcon, Layers, Search, X } from 'lucide-react';
import type { MessageSummary, SearchResponse, SearchScope } from '@shared/types';
import { Avatar, Kbd, MenuItem, MenuLabel, Popover, Skeleton } from '@/components/ui';
import { errorMessage, get } from '@/lib/api';
import { useAccounts, useDebounced, useFolders } from '@/lib/hooks';
import { qk } from '@/lib/queryKeys';
import { useMailContext } from '@/lib/stores';
import { cn, displayName, formatListDate } from '@/lib/utils';
import { Highlight, searchTerms } from '@/features/mail/Highlight';
import { folderDisplayName, messageHref } from '@/features/mail/mailRoutes';
import { isDialogOpen, isTypingTarget } from '@/features/mail/useMailUi';
import { clearRecentSearches, loadRecentSearches, OPERATOR_HINTS, saveRecentSearch, searchUrl } from './searchUtils';

/** Global search in the top bar: scope picker, instant results, operator hints. ⌘K or / to focus. */
export function GlobalSearchBar() {
  const navigate = useNavigate();
  const location = useLocation();
  const { accountId, folderId, searchScope, setSearchScope } = useMailContext();
  const { data: accounts } = useAccounts();
  const { data: folders } = useFolders();
  const account = accounts?.find((a) => a.id === accountId);
  const folder = folders?.find((f) => f.id === folderId);
  const accountColor = useMemo(() => new Map((accounts ?? []).map((a) => [a.id, a.color])), [accounts]);
  const onSearchPage = location.pathname === '/search';

  const inputRef = useRef<HTMLInputElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [recent, setRecent] = useState<string[]>(() => loadRecentSearches());

  // Mirror the query of the search page.
  useEffect(() => {
    if (!onSearchPage || document.activeElement === inputRef.current) return;
    setQ(new URLSearchParams(location.search).get('q') ?? '');
  }, [onSearchPage, location.search]);

  const scope: SearchScope = (searchScope === 'account' && !accountId) || (searchScope === 'folder' && !folderId) ? 'all' : searchScope;
  const debounced = useDebounced(q.trim(), 180);
  const request = {
    q: debounced,
    scope,
    accountId: scope !== 'all' ? (accountId ?? undefined) : undefined,
    folderId: scope === 'folder' ? (folderId ?? undefined) : undefined,
    limit: 8,
  };
  const enabled = open && debounced.length >= 2;
  const results = useQuery({
    queryKey: qk.search(request),
    queryFn: ({ signal }) => get<SearchResponse>('/search', request, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    retry: false,
  });
  const items = enabled ? (results.data?.items ?? []) : [];
  const terms = useMemo(() => searchTerms(debounced), [debounced]);
  const rowCount = enabled ? items.length + 1 : 0;

  useEffect(() => setActive(-1), [debounced, scope]);

  const focusInput = useCallback(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
    setOpen(true);
  }, []);

  // ⌘K / Ctrl+K anywhere, "/" when not typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        focusInput();
      } else if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !isTypingTarget(e.target) && !isDialogOpen()) {
        e.preventDefault();
        focusInput();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [focusInput]);

  // Close on outside click.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const close = () => {
    setOpen(false);
    inputRef.current?.blur();
  };

  const openResult = (m: MessageSummary) => {
    saveRecentSearch(q);
    setRecent(loadRecentSearches());
    close();
    navigate(messageHref(m));
  };

  const submit = (term = q) => {
    const t = term.trim();
    if (!t) return;
    saveRecentSearch(t);
    setRecent(loadRecentSearches());
    close();
    if (onSearchPage) {
      const p = new URLSearchParams(location.search);
      p.set('q', t);
      p.set('scope', scope);
      if (scope !== 'all' && accountId) p.set('accountId', accountId);
      else p.delete('accountId');
      if (scope === 'folder' && folderId) p.set('folderId', folderId);
      else p.delete('folderId');
      navigate(`/search?${p.toString()}`);
    } else {
      navigate(searchUrl({ q: t, scope, accountId: accountId ?? undefined, folderId: folderId ?? undefined }));
    }
  };

  const insertOperator = (insert: string) => {
    const base = q && !q.endsWith(' ') ? `${q} ` : q;
    setQ(base + insert);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  };

  const scopeLabel = scope === 'account' ? (account?.email ?? 'This account') : scope === 'folder' ? (folder ? folderDisplayName(folder) : 'This folder') : 'All accounts';
  const placeholder = scope === 'account' ? `Search ${account?.email ?? 'this account'}` : scope === 'folder' ? `Search in ${folder ? folderDisplayName(folder) : 'this folder'}` : 'Search mail across all accounts';

  return (
    <div ref={wrapRef} className="relative w-full max-w-[640px]">
      <div
        className={cn(
          'flex h-10 items-center gap-2 rounded-full border pr-1.5 pl-3.5 transition-[background,border-color,box-shadow] duration-150',
          focused ? 'border-accent bg-input shadow-[0_0_0_4px_var(--accent-soft)]' : 'border-transparent bg-fill hover:bg-fill-hover',
        )}
      >
        <Search className={cn('size-4 shrink-0 transition-colors', focused ? 'text-accent-text' : 'text-fg-3')} strokeWidth={2.1} />
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => {
            setFocused(true);
            setOpen(true);
          }}
          onBlur={() => setFocused(false)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              setOpen(true);
              if (rowCount) setActive((a) => (a + 1) % rowCount);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              if (rowCount) setActive((a) => (a <= 0 ? rowCount - 1 : a - 1));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              if (active >= 0 && active < items.length) openResult(items[active]);
              else submit();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              if (open) close();
              else setQ('');
            } else if (e.key === 'Tab') {
              setOpen(false);
            }
          }}
          placeholder={placeholder}
          aria-label="Search mail"
          role="combobox"
          aria-expanded={open}
          aria-controls="global-search-results"
          aria-autocomplete="list"
          spellCheck={false}
          className="h-full min-w-0 flex-1 bg-transparent text-sm text-fg outline-none placeholder:text-fg-3"
        />
        {q && (
          <button
            type="button"
            aria-label="Clear search"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setQ('');
              inputRef.current?.focus();
            }}
            className="flex size-6 shrink-0 items-center justify-center rounded-full text-fg-3 hover:bg-fill-active hover:text-fg"
          >
            <X className="size-3.5" />
          </button>
        )}
        <Popover
          align="end"
          width={260}
          trigger={({ toggle, ref, open: menuOpen }) => (
            <button
              ref={ref}
              type="button"
              onClick={toggle}
              aria-expanded={menuOpen}
              aria-label={`Search scope: ${scopeLabel}`}
              className={cn(
                'inline-flex h-7 max-w-[180px] shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium transition-colors',
                scope === 'all' ? 'text-fg-2 hover:bg-fill-active hover:text-fg' : 'bg-accent-soft text-accent-text',
              )}
            >
              {scope === 'all' ? <Layers className="size-3.5 shrink-0" /> : scope === 'account' ? <AtSign className="size-3.5 shrink-0" /> : <FolderIcon className="size-3.5 shrink-0" />}
              <span className="truncate">{scopeLabel}</span>
              <ChevronDown className="size-3 shrink-0" />
            </button>
          )}
        >
          {(closeMenu) => {
            const pick = (s: SearchScope) => () => {
              setSearchScope(s);
              closeMenu();
              focusInput();
            };
            return (
              <>
                <MenuLabel>Search in</MenuLabel>
                <MenuItem icon={<Layers />} active={scope === 'all'} onClick={pick('all')}>
                  All accounts
                </MenuItem>
                <MenuItem icon={<AtSign />} active={scope === 'account'} disabled={!accountId} onClick={pick('account')}>
                  <span className="flex flex-col">
                    <span>This account</span>
                    <span className="truncate text-xs font-normal text-fg-3">{account?.email ?? 'Open an account to use'}</span>
                  </span>
                </MenuItem>
                <MenuItem icon={<FolderIcon />} active={scope === 'folder'} disabled={!folderId} onClick={pick('folder')}>
                  <span className="flex flex-col">
                    <span>This folder</span>
                    <span className="truncate text-xs font-normal text-fg-3">{folder ? `${folderDisplayName(folder)} · ${account?.email ?? ''}` : 'Open a folder to use'}</span>
                  </span>
                </MenuItem>
              </>
            );
          }}
        </Popover>
        {!focused && !q && (
          <span className="hidden shrink-0 pr-1 sm:inline-flex">
            <Kbd>/</Kbd>
          </span>
        )}
      </div>

      <AnimatePresence>
        {open && (
          <motion.div
            id="global-search-results"
            role="listbox"
            initial={{ opacity: 0, y: -6, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.99 }}
            transition={{ duration: 0.16, ease: [0.2, 0.8, 0.2, 1] }}
            style={{ transformOrigin: 'top center' }}
            className="glass-strong absolute top-[calc(100%+8px)] right-0 left-0 z-50 overflow-hidden rounded-[20px] p-2"
            onMouseDown={(e) => e.preventDefault()}
          >
            {!enabled ? (
              <div className="flex flex-col gap-2 p-1.5">
                {recent.length > 0 && (
                  <div>
                    <div className="flex items-center justify-between px-2 pb-1">
                      <span className="text-[0.6875rem] font-semibold tracking-wide text-fg-3 uppercase">Recent</span>
                      <button
                        type="button"
                        className="text-xs font-medium text-fg-3 hover:text-fg"
                        onClick={() => {
                          clearRecentSearches();
                          setRecent([]);
                        }}
                      >
                        Clear
                      </button>
                    </div>
                    {recent.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => {
                          setQ(r);
                          submit(r);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-1.5 text-left text-sm text-fg hover:bg-fill-hover"
                      >
                        <Clock className="size-3.5 shrink-0 text-fg-3" />
                        <span className="truncate">{r}</span>
                      </button>
                    ))}
                  </div>
                )}
                <div>
                  <div className="px-2 pb-1.5 text-[0.6875rem] font-semibold tracking-wide text-fg-3 uppercase">Narrow your search</div>
                  <div className="grid grid-cols-2 gap-1">
                    {OPERATOR_HINTS.map((h) => (
                      <button
                        key={h.token}
                        type="button"
                        onClick={() => insertOperator(h.insert)}
                        className="flex min-w-0 items-center gap-2 rounded-xl px-2.5 py-1.5 text-left hover:bg-fill-hover"
                      >
                        <code className="shrink-0 rounded-md bg-fill-active px-1.5 py-px font-mono text-xs font-medium text-fg">{h.token}</code>
                        <span className="truncate text-xs text-fg-2">{h.description}</span>
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : results.isLoading ? (
              <div className="flex flex-col gap-1 p-1" aria-busy>
                {[0, 1, 2].map((i) => (
                  <div key={i} className="flex items-center gap-3 px-2 py-2">
                    <Skeleton className="size-[30px] rounded-full" />
                    <div className="flex flex-1 flex-col gap-1.5">
                      <Skeleton className="h-3 w-1/3" />
                      <Skeleton className="h-3 w-2/3" />
                    </div>
                  </div>
                ))}
              </div>
            ) : results.isError ? (
              <p className="px-3 py-4 text-sm text-fg-2">Search failed: {errorMessage(results.error)}</p>
            ) : (
              <div className="flex flex-col">
                {items.length === 0 ? (
                  <div className="px-3 pt-3 pb-2">
                    <p className="text-sm font-medium text-fg">No matches for “{debounced}”</p>
                    <p className="mt-0.5 text-xs text-fg-2">Try fewer words, or operators like from: and has:attachment.</p>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between px-2.5 pt-1 pb-1.5">
                      <span className="text-[0.6875rem] font-semibold tracking-wide text-fg-3 uppercase">Top results</span>
                      <span className="text-[0.6875rem] text-fg-3">{scopeLabel}</span>
                    </div>
                    {items.map((m, i) => (
                      <button
                        key={m.id}
                        type="button"
                        role="option"
                        aria-selected={active === i}
                        onMouseEnter={() => setActive(i)}
                        onClick={() => openResult(m)}
                        className={cn('flex w-full items-start gap-3 rounded-xl px-2.5 py-2 text-left transition-colors', active === i && 'bg-fill-hover')}
                      >
                        <Avatar name={m.isOutgoing ? m.to[0]?.name : m.from.name} email={m.isOutgoing ? m.to[0]?.address : m.from.address} size={30} className="mt-0.5" />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className={cn('truncate text-[0.8125rem] text-fg', m.seen ? 'font-medium' : 'font-semibold')}>
                              <Highlight text={m.isOutgoing ? `To: ${m.to.map((a) => displayName(a)).join(', ')}` : displayName(m.from)} terms={terms} />
                            </span>
                            {(accounts?.length ?? 0) > 1 && <span className="size-1.5 shrink-0 rounded-full" style={{ background: accountColor.get(m.accountId) }} />}
                            <span className="ml-auto shrink-0 text-xs text-fg-3 tabular-nums">{formatListDate(m.date)}</span>
                          </span>
                          <span className="block truncate text-[0.8125rem] text-fg">
                            <Highlight text={m.subject || '(no subject)'} terms={terms} />
                          </span>
                          <span className="block truncate text-xs text-fg-2">
                            <Highlight text={m.snippet} terms={terms} />
                          </span>
                        </span>
                      </button>
                    ))}
                  </>
                )}
                <button
                  type="button"
                  role="option"
                  aria-selected={active === items.length}
                  onMouseEnter={() => setActive(items.length)}
                  onClick={() => submit()}
                  className={cn('mt-1 flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-[0.8125rem] font-medium text-accent-text hairline-t transition-colors', active === items.length && 'bg-fill-hover')}
                >
                  <Search className="size-3.5" />
                  <span className="truncate">See all results for “{debounced}”</span>
                  <span className="ml-auto flex shrink-0 items-center gap-2 text-xs font-normal text-fg-3">
                    {results.data && (
                      <span className="tabular-nums">
                        {results.data.total} · {results.data.tookMs} ms
                      </span>
                    )}
                    <Kbd>
                      <CornerDownLeft className="size-3" />
                    </Kbd>
                  </span>
                </button>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
