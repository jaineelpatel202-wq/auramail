import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { AlertTriangle, CalendarRange, Mail, Paperclip, RotateCcw, Search, SearchX, UserRound } from 'lucide-react';
import type { MailCategory, SearchResponse, SearchScope } from '@shared/types';
import { Button, EmptyState, SegmentedControl, Select, Spinner } from '@/components/ui';
import { errorMessage, get } from '@/lib/api';
import { useAccounts, useDebounced, useFolders, useLocalStorage, useSettings } from '@/lib/hooks';
import { qk } from '@/lib/queryKeys';
import { CATEGORY_META, cn } from '@/lib/utils';
import { buildFolderTree, flattenTree } from '@/features/mail/folderTree';
import { searchTerms } from '@/features/mail/Highlight';
import { normalizeItem, useMailCommands, targetFromItem, type ListItem } from '@/features/mail/mailApi';
import { CATEGORIES, folderDisplayName, findSpecialFolder } from '@/features/mail/mailRoutes';
import { MessageRow, MessageRowSkeleton, type QuickAction } from '@/features/mail/MessageRow';
import { ResizeHandle } from '@/features/mail/ResizeHandle';
import { ThreadView } from '@/features/mail/ThreadView';
import { isDialogOpen, isTypingTarget, useMediaQuery } from '@/features/mail/useMailUi';
import { OPERATOR_HINTS, hasAnyCriteria, parseSearchParams, saveRecentSearch, toRequestQuery, type SearchFilters } from './searchUtils';

const PAGE = 40;

export function SearchPage() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => parseSearchParams(params), [params]);
  const { data: accounts } = useAccounts();
  const { data: folders } = useFolders();
  const { data: settings } = useSettings();
  const commands = useMailCommands();
  const compact = useMediaQuery('(max-width: 900px)');

  const threadId = params.get('thread');
  const messageId = params.get('message');

  const patch = useCallback(
    (p: Record<string, string | null | undefined>, opts: { keepSelection?: boolean } = {}) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(p)) {
            if (v === null || v === undefined || v === '') next.delete(k);
            else next.set(k, v);
          }
          if (!opts.keepSelection) {
            next.delete('thread');
            next.delete('message');
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  /* query text is edited locally and pushed to the URL (debounced) */
  const [text, setText] = useState(filters.q);
  const debouncedText = useDebounced(text, 300);
  const lastPushed = useRef(filters.q);
  useEffect(() => {
    if (filters.q !== lastPushed.current) {
      lastPushed.current = filters.q;
      setText(filters.q);
    }
  }, [filters.q]);
  useEffect(() => {
    if (debouncedText === lastPushed.current) return;
    lastPushed.current = debouncedText;
    patch({ q: debouncedText || null });
  }, [debouncedText, patch]);

  const active = hasAnyCriteria(filters);
  const results = useInfiniteQuery({
    queryKey: qk.search({ ...toRequestQuery(filters, { limit: PAGE }), view: 'page' }),
    queryFn: ({ pageParam, signal }) => get<SearchResponse>('/search', toRequestQuery(filters, { limit: PAGE, cursor: pageParam ?? undefined }), signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled: active,
  });

  const items = useMemo(() => {
    const seen = new Set<string>();
    const out: ListItem[] = [];
    for (const page of results.data?.pages ?? []) {
      for (const m of page.items) {
        if (seen.has(m.id)) continue;
        seen.add(m.id);
        out.push(normalizeItem(m));
      }
    }
    return out;
  }, [results.data]);
  const first = results.data?.pages[0];
  const terms = useMemo(() => searchTerms(filters.q), [filters.q]);
  const accountsById = useMemo(() => new Map((accounts ?? []).map((a) => [a.id, a])), [accounts]);
  const openItem = items.find((i) => i.messageId === messageId);

  const open = useCallback(
    (item: ListItem | null) => {
      patch(item ? { thread: item.threadId, message: item.messageId } : { thread: null, message: null }, { keepSelection: true });
      if (item) requestAnimationFrame(() => document.querySelector(`[data-row-key="${CSS.escape(item.key)}"]`)?.scrollIntoView({ block: 'nearest' }));
    },
    [patch],
  );

  const onOpen = useCallback((item: ListItem, _e: MouseEvent) => open(item), [open]);
  const noop = useCallback(() => {}, []);

  const onQuickAction = useCallback(
    (item: ListItem, action: QuickAction) => {
      const t = targetFromItem(item);
      if (action === 'archive' || action === 'trash') {
        const trashFolder = findSpecialFolder(folders, item.latest.accountId, 'trash');
        if (openItem?.key === item.key) open(null);
        void commands.remove([t], action === 'trash' && trashFolder?.id === item.latest.folderId ? 'delete' : action);
      } else if (action === 'toggleRead') void commands.markRead([t], item.unreadCount > 0);
      else void commands.setFlag([t], !item.flagged);
    },
    [commands, folders, open, openItem],
  );

  // j/k navigation through results
  const kb = useRef({ items, messageId });
  kb.current = { items, messageId };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target) || isDialogOpen()) return;
      const { items: list, messageId: current } = kb.current;
      const idx = current ? list.findIndex((i) => i.messageId === current) : -1;
      if (e.key === 'j' || e.key === 'ArrowDown') {
        const next = list[idx + 1];
        if (next) {
          e.preventDefault();
          open(next);
        }
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        const prev = idx > 0 ? list[idx - 1] : undefined;
        if (prev) {
          e.preventDefault();
          open(prev);
        }
      } else if (e.key === 'Escape' && current) open(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  // infinite scroll
  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = results;
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !scrollRef.current || !hasNextPage) return;
    const io = new IntersectionObserver((entries) => entries.some((x) => x.isIntersecting) && !isFetchingNextPage && void fetchNextPage(), {
      root: scrollRef.current,
      rootMargin: '500px 0px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, items.length]);

  const [storedWidth, setStoredWidth] = useLocalStorage('am.search.listWidth', 440);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const listWidth = Math.min(600, Math.max(340, dragWidth ?? storedWidth));
  const showList = !compact || !threadId;
  const showReading = !compact || !!threadId;

  return (
    <MotionConfig reducedMotion={settings?.appearance.reduceMotion ? 'always' : 'user'}>
      <div className="flex min-h-0 flex-1 flex-col pane-gap">
        <FilterBar filters={filters} text={text} onText={setText} patch={patch} />

        <div className="flex min-h-0 flex-1 pane-gap">
          {showList && (
            <div className={compact ? 'flex min-h-0 min-w-0 flex-1' : 'relative flex min-h-0 shrink-0'} style={compact ? undefined : { width: listWidth }}>
              <section className="glass flex min-h-0 w-full flex-col overflow-hidden rounded-[var(--radius-xl)]" aria-label="Search results">
                <div className="flex h-12 shrink-0 items-center gap-2 px-5 hairline-b">
                  <span className="text-sm font-semibold text-fg">Results</span>
                  {active && first && (
                    <span className="text-xs text-fg-3 tabular-nums">
                      {first.total.toLocaleString()} match{first.total === 1 ? '' : 'es'} · {first.tookMs} ms
                    </span>
                  )}
                  {results.isFetching && !results.isFetchingNextPage && <Spinner size={14} className="ml-auto" />}
                </div>
                <div ref={scrollRef} className="scroll-area min-h-0 flex-1 py-2">
                  {!active ? (
                    <SearchIntro onInsert={(t) => setText((cur) => (cur && !cur.endsWith(' ') ? `${cur} ${t}` : cur + t))} />
                  ) : results.isLoading ? (
                    Array.from({ length: 7 }).map((_, i) => <MessageRowSkeleton key={i} />)
                  ) : results.isError ? (
                    <EmptyState
                      className="h-full"
                      icon={<AlertTriangle />}
                      title="Search failed"
                      description={errorMessage(results.error)}
                      action={<Button onClick={() => void results.refetch()}>Try again</Button>}
                    />
                  ) : items.length === 0 ? (
                    <EmptyState
                      className="h-full"
                      icon={<SearchX />}
                      title="No results"
                      description="Try different words, widen the scope to all accounts, or remove some filters."
                      action={
                        <Button size="sm" icon={<RotateCcw className="size-3.5" />} onClick={() => patch({ scope: null, accountId: null, folderId: null, from: null, hasAttachment: null, unread: null, after: null, before: null, category: null })}>
                          Reset filters
                        </Button>
                      }
                    />
                  ) : (
                    <>
                      <AnimatePresence initial={false}>
                        {items.map((item) => (
                          <motion.div key={item.key} layout="position" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} className="mb-0.5">
                            <MessageRow
                              item={item}
                              selected={item.messageId === messageId}
                              checked={false}
                              selectionMode={false}
                              selectable={false}
                              account={accountsById.get(item.latest.accountId)}
                              showAccount={(accounts?.length ?? 0) > 1}
                              recipientMode={item.latest.isOutgoing}
                              showCategory
                              showFollowUp={settings?.reading.showFollowUpTags ?? true}
                              highlight={terms}
                              layoutScope="search"
                              onOpen={onOpen}
                              onCheck={onOpen}
                              onQuickAction={onQuickAction}
                            />
                          </motion.div>
                        ))}
                      </AnimatePresence>
                      <div ref={sentinelRef} className="h-px" />
                      {results.isFetchingNextPage && (
                        <div className="flex items-center justify-center gap-2 py-4 text-xs text-fg-3">
                          <Spinner size={14} /> Loading more…
                        </div>
                      )}
                    </>
                  )}
                </div>
              </section>
              {!compact && (
                <ResizeHandle
                  width={listWidth}
                  min={340}
                  max={600}
                  defaultWidth={440}
                  label="Resize results"
                  onResize={setDragWidth}
                  onCommit={(w) => {
                    setDragWidth(null);
                    setStoredWidth(w);
                  }}
                />
              )}
            </div>
          )}

          {showReading && (
            <section className="glass relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-[var(--radius-xl)]" data-reading-pane aria-label="Reading pane">
              {threadId ? (
                <ThreadView
                  key={`${threadId}:${messageId ?? ''}`}
                  threadId={threadId}
                  focusMessageId={messageId}
                  scopeFolderId={openItem?.latest.folderId}
                  listItem={openItem}
                  onClose={() => open(null)}
                  onBack={compact ? () => open(null) : undefined}
                  onBeforeRemove={noop}
                />
              ) : (
                <div className="flex h-full flex-col items-center justify-center gap-3 px-8 text-center">
                  <div className="flex size-14 items-center justify-center rounded-2xl bg-accent-soft text-accent-text">
                    <Mail className="size-7" />
                  </div>
                  <p className="text-[0.9375rem] font-semibold text-fg">{active ? 'Select a result to read it' : 'Search every account at once'}</p>
                  <p className="max-w-sm text-sm text-fg-2">Results open here with the full conversation, including your replies from Sent.</p>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </MotionConfig>
  );
}

function FilterBar({
  filters,
  text,
  onText,
  patch,
}: {
  filters: SearchFilters;
  text: string;
  onText: (v: string) => void;
  patch: (p: Record<string, string | null | undefined>) => void;
}) {
  const { data: accounts } = useAccounts();
  const { data: folders } = useFolders();
  const [from, setFrom] = useState(filters.from ?? '');
  const debouncedFrom = useDebounced(from, 350);
  const lastFrom = useRef(filters.from ?? '');
  useEffect(() => {
    const f = filters.from ?? '';
    if (f !== lastFrom.current) {
      lastFrom.current = f;
      setFrom(f);
    }
  }, [filters.from]);
  useEffect(() => {
    if (debouncedFrom === lastFrom.current) return;
    lastFrom.current = debouncedFrom;
    patch({ from: debouncedFrom || null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedFrom]);

  const accountId = filters.accountId ?? accounts?.[0]?.id;
  const folderRows = useMemo(() => (accountId ? flattenTree(buildFolderTree((folders ?? []).filter((f) => f.accountId === accountId))) : []), [folders, accountId]);

  const setScope = (scope: SearchScope) => {
    if (scope === 'all') return patch({ scope: null });
    const acc = filters.accountId ?? accounts?.[0]?.id;
    if (scope === 'account') return patch({ scope, accountId: acc ?? null });
    const inbox = acc ? findSpecialFolder(folders, acc, 'inbox') : undefined;
    return patch({ scope, accountId: acc ?? null, folderId: filters.folderId ?? inbox?.id ?? null });
  };

  const filtered = !!(filters.from || filters.hasAttachment || filters.unread || filters.after || filters.before || filters.category || filters.scope !== 'all');

  return (
    <div className="glass flex shrink-0 flex-col gap-3 rounded-[var(--radius-xl)] px-5 py-4">
      <div className="flex items-center gap-3">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-[18px] -translate-y-1/2 text-fg-3" />
          <input
            value={text}
            autoFocus={!text}
            onChange={(e) => onText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              saveRecentSearch(text);
              patch({ q: text || null });
            }}
            placeholder="Search subjects, people, words in emails and attachments…"
            aria-label="Search query"
            className="h-11 w-full rounded-[14px] border border-input-border bg-input pr-4 pl-11 text-[0.9375rem] text-fg transition-[border,box-shadow] focus:border-accent focus:ring-[3px] focus:ring-accent-soft focus:outline-none"
          />
        </div>
        {filtered && (
          <Button
            variant="ghost"
            size="sm"
            icon={<RotateCcw className="size-3.5" />}
            onClick={() => {
              patch({ scope: null, accountId: null, folderId: null, from: null, hasAttachment: null, unread: null, after: null, before: null, category: null });
            }}
          >
            Reset
          </Button>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl<SearchScope>
          size="sm"
          value={filters.scope}
          onChange={setScope}
          options={[
            { value: 'all', label: 'All accounts' },
            { value: 'account', label: 'Account' },
            { value: 'folder', label: 'Folder' },
          ]}
        />
        {filters.scope !== 'all' && (
          <Select
            aria-label="Account"
            className="h-8 w-auto max-w-[220px] text-[0.8125rem]"
            value={accountId ?? ''}
            onChange={(e) => {
              const inbox = findSpecialFolder(folders, e.target.value, 'inbox');
              patch({ accountId: e.target.value, folderId: filters.scope === 'folder' ? (inbox?.id ?? null) : null });
            }}
          >
            {(accounts ?? []).map((a) => (
              <option key={a.id} value={a.id}>
                {a.email}
              </option>
            ))}
          </Select>
        )}
        {filters.scope === 'folder' && (
          <Select aria-label="Folder" className="h-8 w-auto max-w-[220px] text-[0.8125rem]" value={filters.folderId ?? ''} onChange={(e) => patch({ folderId: e.target.value })}>
            {folderRows.map(({ folder, depth }) => (
              <option key={folder.id} value={folder.id} disabled={!folder.selectable}>
                {`${' '.repeat(depth)}${folderDisplayName(folder)}`}
              </option>
            ))}
          </Select>
        )}

        <span className="mx-1 h-5 w-px bg-separator" aria-hidden />

        <label className="relative">
          <UserRound className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-3" />
          <input
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            placeholder="From"
            aria-label="From"
            className="h-8 w-40 rounded-[10px] border border-input-border bg-input pr-2.5 pl-8 text-[0.8125rem] text-fg focus:border-accent focus:outline-none"
          />
        </label>
        <ToggleChip active={!!filters.hasAttachment} onClick={() => patch({ hasAttachment: filters.hasAttachment ? null : '1' })} icon={<Paperclip />}>
          Attachments
        </ToggleChip>
        <ToggleChip active={!!filters.unread} onClick={() => patch({ unread: filters.unread ? null : '1' })} icon={<Mail />}>
          Unread
        </ToggleChip>
        <label className="flex h-8 items-center gap-1.5 rounded-[10px] border border-input-border bg-input px-2.5 text-[0.8125rem] text-fg-2">
          <CalendarRange className="size-3.5 text-fg-3" />
          <input type="date" aria-label="After date" value={filters.after ?? ''} max={filters.before} onChange={(e) => patch({ after: e.target.value || null })} className="bg-transparent text-fg outline-none [color-scheme:light] dark:[color-scheme:dark]" />
          <span className="text-fg-3">–</span>
          <input type="date" aria-label="Before date" value={filters.before ?? ''} min={filters.after} onChange={(e) => patch({ before: e.target.value || null })} className="bg-transparent text-fg outline-none [color-scheme:light] dark:[color-scheme:dark]" />
        </label>
        <Select aria-label="Category" className="h-8 w-auto text-[0.8125rem]" value={filters.category ?? ''} onChange={(e) => patch({ category: (e.target.value as MailCategory) || null })}>
          <option value="">Any category</option>
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_META[c].label}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}

function ToggleChip({ active, onClick, icon, children }: { active: boolean; onClick: () => void; icon: ReactNode; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-[10px] border px-3 text-[0.8125rem] font-medium transition-colors [&_svg]:size-3.5',
        active ? 'border-accent bg-accent-soft text-accent-text' : 'border-input-border bg-input text-fg-2 hover:text-fg',
      )}
    >
      {icon}
      {children}
    </button>
  );
}

function SearchIntro({ onInsert }: { onInsert: (token: string) => void }) {
  return (
    <div className="flex flex-col gap-4 px-5 py-6">
      <div>
        <p className="text-[0.9375rem] font-semibold text-fg">Find anything in your past correspondence</p>
        <p className="mt-1 text-sm leading-relaxed text-fg-2">Search runs across every linked account by default. Narrow it to one account or folder with the scope switch, or use operators:</p>
      </div>
      <div className="flex flex-col gap-1">
        {OPERATOR_HINTS.map((h) => (
          <button key={h.token} type="button" onClick={() => onInsert(h.insert)} className="flex items-center gap-3 rounded-xl px-2.5 py-2 text-left hover:bg-fill-hover">
            <code className="w-32 shrink-0 font-mono text-xs font-medium text-fg">{h.token}</code>
            <span className="text-[0.8125rem] text-fg-2">{h.description}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
