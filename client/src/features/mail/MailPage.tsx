import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { Navigate, useLocation, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { motion, MotionConfig } from 'motion/react';
import { AlarmClock, Archive, Ban, EyeOff, Flag, MailOpen, Pin, Printer, ShieldAlert, Trash2 } from 'lucide-react';
import { MenuItem, MenuSeparator } from '@/components/ui';
import { toast } from 'sonner';
import type { Account, Folder, MailCategory, ThreadDetail } from '@shared/types';
import { errorMessage, post } from '@/lib/api';
import { useAccounts, useFolders, useLocalStorage, useSettings } from '@/lib/hooks';
import { qk } from '@/lib/queryKeys';
import { useRealtimeEvent } from '@/lib/realtime';
import { useComposer, useMailContext } from '@/lib/stores';
import { FolderPane } from './FolderPane';
import { useLabels } from './labels';
import { ReadingEmpty, WelcomeEmpty } from './Illustrations';
import { flattenPages, replyTarget, targetFromItem, useMailCommands, useMessageList, type ListItem, type RemoveAction } from './mailApi';
import { RowContextMenu } from './RowContextMenu';
import { CommandBar } from './CommandBar';
import { isCategory, parseMailPath, resolveScope, routeToListQuery, showsCategories, type MailRoute } from './mailRoutes';
import { MessageList, type BulkAction } from './MessageList';
import type { QuickAction } from './MessageRow';
import { ResizeHandle } from './ResizeHandle';
import { ThreadView } from './ThreadView';
import { isDialogOpen, isPopoverOpen, isTypingTarget, useMediaQuery } from './useMailUi';
import { MAIL_DRAG_TYPE, setDraggedMail } from './dragMail';
import { formatWhen, snoozePresets, useOrganizeActions, useThreadState } from '@/features/organize/organizeApi';
import { printThread } from '@/features/organize/printMail';

const LIST_MIN = 320;
const LIST_MAX = 560;
const LIST_DEFAULT = 400;

/** /mail/* — unified inbox, per-account folders, message list and reading pane. */
export function MailPage() {
  const location = useLocation();
  const route = useMemo(() => parseMailPath(location.pathname), [location.pathname]);
  if (!route) return <Navigate to={`/mail/unified/inbox${location.search}`} replace />;
  return <MailWorkspace route={route} />;
}

function MailWorkspace({ route }: { route: MailRoute }) {
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const { data: accounts } = useAccounts();
  const { data: folders, isLoading: foldersLoading } = useFolders();
  const { data: settings, isLoading: settingsLoading } = useSettings();
  const commands = useMailCommands();
  const openComposer = useComposer((s) => s.openComposer);
  const setMailContext = useMailContext((s) => s.setContext);

  const { data: labels } = useLabels();
  const scope = useMemo(() => resolveScope(route, folders, accounts, labels), [route, folders, accounts, labels]);
  const accountsById = useMemo(() => new Map<string, Account>((accounts ?? []).map((a) => [a.id, a])), [accounts]);

  useEffect(() => {
    setMailContext({ accountId: scope.accountId, folderId: scope.folderId, mailbox: scope.mailbox });
  }, [scope.accountId, scope.folderId, scope.mailbox, setMailContext]);
  // Leaving mail: "This account / This folder" search scopes no longer apply.
  useEffect(() => () => setMailContext({ accountId: null, folderId: null, mailbox: null }), [setMailContext]);

  /* ── URL state ── */
  const threadId = params.get('thread');
  const messageParam = params.get('message');
  const categoryParam = params.get('category');
  const category: MailCategory | null = isCategory(categoryParam) && showsCategories(scope.kind) ? categoryParam : null;
  const unreadOnly = params.get('unread') === '1';
  const threaded = settings?.reading.conversationView ?? true;
  // Outlook's Focused / Other tabs, on inboxes, when turned on in Settings → Reading.
  const focusEnabled = !!settings?.reading.focusedInbox && scope.kind === 'inbox';
  const focus: 'focused' | 'other' | undefined = focusEnabled ? (params.get('focus') === 'other' ? 'other' : 'focused') : undefined;

  const updateParams = useCallback(
    (patch: Record<string, string | null>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (v === null) next.delete(k);
            else next.set(k, v);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  /* ── list ── */
  const listQuery = useMemo(() => routeToListQuery(route, { category, unreadOnly, threaded, focus }), [route, category, unreadOnly, threaded, focus]);
  const list = useMessageList(listQuery, !settingsLoading);
  const items = useMemo(() => flattenPages(list.data), [list.data]);
  const openKey = threaded ? threadId : (messageParam ?? null);
  const openItem = useMemo(() => (openKey ? items.find((i) => i.key === openKey || (!i.threaded && i.threadId === threadId && !messageParam)) : undefined), [items, openKey, threadId, messageParam]);

  /* ── layout ── */
  const [folderCollapsedPref, setFolderCollapsedPref] = useLocalStorage('am.mail.folderPaneCollapsed', false);
  const narrow = useMediaQuery('(max-width: 1180px)');
  const compact = useMediaQuery('(max-width: 900px)');
  const [storedWidth, setStoredWidth] = useLocalStorage('am.mail.listWidth', LIST_DEFAULT);
  const [dragWidth, setDragWidth] = useState<number | null>(null);
  const listWidth = Math.min(LIST_MAX, Math.max(LIST_MIN, dragWidth ?? storedWidth));

  /* ── selection ── */
  const [checked, setChecked] = useState<Set<string>>(() => new Set());
  const anchorRef = useRef<string | null>(null);
  const routeSig = `${JSON.stringify(route)}|${category}|${unreadOnly}|${focus}`;
  useEffect(() => {
    setChecked(new Set());
    anchorRef.current = null;
  }, [routeSig]);

  const open = useCallback(
    (item: ListItem | undefined | null) => {
      if (!item) {
        updateParams({ thread: null, message: null });
        return;
      }
      updateParams({ thread: item.threadId, message: item.threaded ? null : item.messageId });
      requestAnimationFrame(() => document.querySelector(`[data-row-key="${CSS.escape(item.key)}"]`)?.scrollIntoView({ block: 'nearest' }));
    },
    [updateParams],
  );

  const rangeKeys = useCallback(
    (fromKey: string | null, toKey: string) => {
      const a = fromKey ? items.findIndex((i) => i.key === fromKey) : -1;
      const b = items.findIndex((i) => i.key === toKey);
      if (a < 0 || b < 0) return [toKey];
      const [lo, hi] = a < b ? [a, b] : [b, a];
      return items.slice(lo, hi + 1).map((i) => i.key);
    },
    [items],
  );

  const onCheck = useCallback(
    (item: ListItem, e: MouseEvent) => {
      setChecked((prev) => {
        const next = new Set(prev);
        if (e.shiftKey && (anchorRef.current || openKey)) {
          rangeKeys(anchorRef.current ?? openKey, item.key).forEach((k) => next.add(k));
        } else if (next.has(item.key)) next.delete(item.key);
        else next.add(item.key);
        return next;
      });
      anchorRef.current = item.key;
    },
    [rangeKeys, openKey],
  );

  const onOpenRow = useCallback(
    (item: ListItem, e: MouseEvent) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || checked.size > 0) {
        onCheck(item, e);
        return;
      }
      anchorRef.current = item.key;
      open(item);
    },
    [checked.size, onCheck, open],
  );

  const onCheckAll = useCallback((all: boolean) => setChecked(all ? new Set(items.map((i) => i.key)) : new Set()), [items]);

  /* ── actions ── */
  const neighbourOf = useCallback(
    (removed: Set<string>) => {
      if (!openKey || !removed.has(openKey)) return undefined;
      const idx = items.findIndex((i) => i.key === openKey);
      if (idx < 0) return null;
      return items.slice(idx + 1).find((i) => !removed.has(i.key)) ?? [...items.slice(0, idx)].reverse().find((i) => !removed.has(i.key)) ?? null;
    },
    [items, openKey],
  );

  const removeItems = useCallback(
    async (targets: ListItem[], action: RemoveAction) => {
      if (!targets.length) return;
      const actionTargets = targets.map(targetFromItem);
      if (action === 'delete' && !(await commands.confirmDelete(actionTargets))) return;
      // Move on at once — the list already hides the mail while the server catches up.
      const keys = new Set(targets.map((t) => t.key));
      const next = neighbourOf(keys);
      if (next !== undefined) open(next);
      setChecked((prev) => new Set([...prev].filter((k) => !keys.has(k))));
      await commands.remove(actionTargets, action, { confirmed: true });
    },
    [commands, neighbourOf, open],
  );

  const toggleRead = useCallback((targets: ListItem[]) => {
    if (!targets.length) return;
    const anyUnread = targets.some((t) => t.unreadCount > 0);
    void commands.markRead(targets.map(targetFromItem), anyUnread);
  }, [commands]);

  const toggleFlag = useCallback((targets: ListItem[]) => {
    if (!targets.length) return;
    const anyFlagged = targets.some((t) => t.flagged);
    void commands.setFlag(targets.map(targetFromItem), !anyFlagged);
  }, [commands]);

  const deleteAction: RemoveAction = scope.kind === 'trash' ? 'delete' : 'trash';

  /*
   * Right-click on a conversation.
   *
   * The same actions the Mac app has always offered, in the same order. When the row is part of the current
   * selection the menu acts on the whole selection, as Outlook and Finder both do; when it is not, right-clicking
   * selects that one row first, so the menu never acts on something the pointer is not on.
   */
  const [contextMenu, setContextMenu] = useState<{ item: ListItem; x: number; y: number } | null>(null);
  const onRowContextMenu = useCallback(
    (item: ListItem, at: { x: number; y: number }) => {
      setChecked((prev) => (prev.has(item.key) ? prev : new Set<string>()));
      setContextMenu({ item, ...at });
    },
    [setChecked],
  );

  const threadState = useThreadState();
  const organize = useOrganizeActions();
  const togglePin = useCallback(
    (targets: ListItem[]) => {
      if (!targets.length) return;
      const pinned = targets.every((t) => t.state?.pinned);
      void threadState({ threadIds: targets.map((t) => t.threadId), pinned: !pinned }, pinned ? 'Unpinned' : 'Pinned to the top');
    },
    [threadState],
  );

  const onQuickAction = useCallback(
    (item: ListItem, action: QuickAction) => {
      if (action === 'archive') void removeItems([item], 'archive');
      else if (action === 'trash') void removeItems([item], deleteAction);
      else if (action === 'toggleRead') toggleRead([item]);
      else if (action === 'togglePin') togglePin([item]);
      else toggleFlag([item]);
    },
    [removeItems, deleteAction, toggleRead, toggleFlag, togglePin],
  );

  /* ── drag to a folder ── */
  const onRowDragStart = useCallback(
    (item: ListItem, e: React.DragEvent) => {
      const dragged = checked.has(item.key) ? items.filter((i) => checked.has(i.key)) : [item];
      setDraggedMail(dragged.map(targetFromItem));
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(MAIL_DRAG_TYPE, String(dragged.length));
      e.dataTransfer.setData('text/plain', dragged.length > 1 ? `${dragged.length} conversations` : item.latest.subject || '(no subject)');
    },
    [checked, items],
  );
  const onRowDragEnd = useCallback(() => setTimeout(() => setDraggedMail(null), 0), []);

  const checkedItems = useMemo(() => items.filter((i) => checked.has(i.key)), [items, checked]);

  /* What the command bar acts on: the ticked conversations, or the open one. */
  const barTargets = checkedItems.length ? checkedItems : openItem ? [openItem] : [];
  const replyFromBar = useCallback(
    (mode: 'reply' | 'replyAll' | 'forward') => {
      if (!threadId) return;
      const thread = qc.getQueryData<ThreadDetail>(qk.thread(threadId));
      const msg = replyTarget(thread) ?? openItem?.latest;
      if (!msg) return;
      openComposer({ mode, relatedMessageId: msg.id, accountId: msg.accountId });
    },
    [threadId, qc, openItem, openComposer],
  );

  const onBulk = useCallback(
    (action: BulkAction) => {
      const targets = checkedItems;
      switch (action) {
        case 'read':
        case 'unread':
          void commands.markRead(targets.map(targetFromItem), action === 'read').then((ok) => ok && setChecked(new Set()));
          break;
        case 'flag':
        case 'unflag':
          void commands.setFlag(targets.map(targetFromItem), action === 'flag').then((ok) => ok && setChecked(new Set()));
          break;
        default:
          void removeItems(targets, action);
      }
    },
    [checkedItems, commands, removeItems],
  );

  const onBulkLabel = useCallback(
    (labelId: string, add: boolean) => {
      void commands.setLabel(checkedItems.map(targetFromItem), labelId, add);
    },
    [checkedItems, commands],
  );

  const onBulkMove = useCallback(
    (folder: Folder) => {
      const keys = new Set(checkedItems.map((i) => i.key));
      const next = neighbourOf(keys);
      if (next !== undefined) open(next);
      void commands.moveTo(checkedItems.map(targetFromItem), folder).then((ok) => ok && setChecked(new Set()));
    },
    [checkedItems, commands, neighbourOf, open],
  );

  /* ── refresh ── */
  const [refreshing, setRefreshing] = useState(false);
  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const ids = scope.accountId ? [scope.accountId] : (accounts ?? []).map((a) => a.id);
      const results = await Promise.allSettled(ids.map((id) => post(`/accounts/${encodeURIComponent(id)}/sync`)));
      const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
      if (failed) toast.error("Couldn't check for new mail", { description: errorMessage(failed.reason) });
      await Promise.all([list.refetch(), qc.invalidateQueries({ queryKey: qk.folders })]);
    } finally {
      setRefreshing(false);
    }
  }, [scope.accountId, accounts, list, qc]);

  /* ── realtime arrivals ── */
  const [newKeys, setNewKeys] = useState<Set<string>>(() => new Set());
  useRealtimeEvent('mail:new', (e) => {
    const keys = e.messages.map((m) => (threaded ? m.threadId : m.messageId));
    if (!keys.length) return;
    setNewKeys((prev) => new Set([...prev, ...keys]));
    setTimeout(() => setNewKeys((prev) => new Set([...prev].filter((k) => !keys.includes(k)))), 4500);
  });

  /* ── unread counter for the header ── */
  const unreadTotal = useMemo(() => {
    if (!folders) return 0;
    if (scope.kind === 'sent' || scope.kind === 'drafts' || scope.kind === 'trash' || scope.kind === 'all' || scope.kind === 'flagged') return 0;
    if (scope.folder) return scope.folder.unreadCount;
    if (scope.unified) {
      const special = scope.kind === 'unread' ? 'inbox' : scope.kind;
      return folders.filter((f) => f.specialUse === special).reduce((s, f) => s + (f.unreadCount || 0), 0);
    }
    return 0;
  }, [folders, scope]);

  /* ── keyboard ── */
  const kb = useRef({ items, openKey, checkedItems, openItem, threadId, deleteAction });
  kb.current = { items, openKey, checkedItems, openItem, threadId, deleteAction };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTypingTarget(e.target) || isDialogOpen()) return;
      const s = kb.current;
      const idx = s.openKey ? s.items.findIndex((i) => i.key === s.openKey) : -1;
      const targets = s.checkedItems.length ? s.checkedItems : s.openItem ? [s.openItem] : [];
      const replyWith = (mode: 'reply' | 'replyAll' | 'forward') => {
        if (!s.threadId) return;
        const thread = qc.getQueryData<ThreadDetail>(qk.thread(s.threadId));
        const msg = replyTarget(thread) ?? s.openItem?.latest;
        if (!msg) return;
        e.preventDefault();
        openComposer({ mode, relatedMessageId: msg.id, accountId: msg.accountId });
      };
      switch (e.key) {
        case 'j':
        case 'ArrowDown': {
          const next = s.items[idx + 1] ?? (idx < 0 ? s.items[0] : undefined);
          if (next) {
            e.preventDefault();
            open(next);
          }
          break;
        }
        case 'k':
        case 'ArrowUp': {
          const prev = idx > 0 ? s.items[idx - 1] : undefined;
          if (prev) {
            e.preventDefault();
            open(prev);
          }
          break;
        }
        case 'Enter':
          if ((e.target as Element | null)?.closest?.('button, a, [role="menuitem"], [role="tab"]')) break;
          if (!s.openKey && s.items[0]) {
            e.preventDefault();
            open(s.items[0]);
          } else {
            (document.querySelector('[data-reading-pane] .scroll-area') as HTMLElement | null)?.focus();
          }
          break;
        case 'Escape':
          if (isPopoverOpen()) break;
          if (s.checkedItems.length) setChecked(new Set());
          else if (s.threadId) open(null);
          break;
        case 'e':
          if (targets.length) void removeItems(targets, 'archive');
          break;
        case '#':
        case 'Delete':
        // The big key on a Mac keyboard reports Backspace, which is the one most people actually press.
        case 'Backspace':
          if (targets.length) void removeItems(targets, s.deleteAction);
          break;
        case 'u':
          toggleRead(targets);
          break;
        case 's':
          toggleFlag(targets);
          break;
        case 'x':
          if (s.openItem) {
            const key = s.openItem.key;
            setChecked((prev) => {
              const next = new Set(prev);
              if (next.has(key)) next.delete(key);
              else next.add(key);
              return next;
            });
          }
          break;
        case 'r':
          replyWith('reply');
          break;
        case 'a':
          replyWith('replyAll');
          break;
        case 'f':
          replyWith('forward');
          break;
        case 'l': {
          // Open the label picker of whichever toolbar is visible (bulk bar or open conversation).
          const button = [...document.querySelectorAll<HTMLButtonElement>('[data-label-button]')].find((b) => b.offsetParent !== null);
          if (button) {
            e.preventDefault();
            button.click();
          }
          break;
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, qc, openComposer, removeItems, toggleRead, toggleFlag]);

  /* ── render ── */
  if (accounts && accounts.length === 0) return <WelcomeEmpty />;

  // Full screen: the list gives way to the open email (kept mounted so its scroll position survives).
  const fullscreen = settings?.reading.openMode === 'fullscreen' || settings?.reading.readingPane === 'off';
  // Outlook's "reading pane at the bottom": list above, email below.
  const bottomPane = !fullscreen && !compact && settings?.reading.readingPane === 'bottom';
  const singlePane = compact || fullscreen;
  const readingFullscreen = fullscreen && !compact && !!threadId;
  const folderCollapsed = narrow || folderCollapsedPref || readingFullscreen;
  const listHidden = singlePane && !!threadId;
  const showReading = !singlePane || !!threadId;

  return (
    <MotionConfig reducedMotion={settings?.appearance.reduceMotion ? 'always' : 'user'}>
      <div className="flex min-h-0 flex-1 pane-gap">
        <FolderPane
          scope={scope}
          accounts={accounts ?? []}
          folders={folders}
          foldersLoading={foldersLoading}
          collapsed={folderCollapsed}
          lockCollapsed={narrow || readingFullscreen}
          onToggleCollapsed={() => setFolderCollapsedPref(!folderCollapsedPref)}
        />

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Outlook puts the actions across the top and never moves them; so do we. */}
          <div className="glass mb-[var(--pane-gap,8px)] shrink-0 rounded-[var(--radius-xl)]">
            <CommandBar
              targets={barTargets}
              deleteAction={deleteAction}
              inJunk={scope.kind === 'junk'}
              singleAccount={new Set(barTargets.map((t) => t.latest.accountId)).size === 1}
              onReply={openItem && !checkedItems.length ? replyFromBar : undefined}
              onToggleRead={toggleRead}
              onToggleFlag={toggleFlag}
              onRemove={(t, a) => void removeItems(t, a)}
              onMove={(t, folderId) => {
                const folder = folders?.find((f) => f.id === folderId);
                if (folder) void commands.moveTo(t.map(targetFromItem), folder);
              }}
              onLabel={(t, labelId, add) => void commands.setLabel(t.map(targetFromItem), labelId, add)}
              selection={
                checkedItems.length
                  ? {
                      count: checkedItems.length,
                      total: items.length,
                      allChecked: checkedItems.length === items.length,
                      onCheckAll: (all) => setChecked(all ? new Set(items.map((i) => i.key)) : new Set()),
                      onClear: () => setChecked(new Set()),
                    }
                  : undefined
              }
            />
          </div>
          <div className={bottomPane ? 'flex min-h-0 flex-1 flex-col pane-gap' : 'flex min-h-0 flex-1 pane-gap'}>
        {(
          <div
            className={singlePane ? 'flex min-h-0 min-w-0 flex-1' : bottomPane ? 'relative flex min-h-0 shrink-0' : 'relative flex min-h-0 shrink-0'}
            style={singlePane ? undefined : bottomPane ? { height: threadId ? '42%' : '100%' } : { width: listWidth }}
            hidden={listHidden}
          >
            <MessageList
              className="w-full"
              scope={scope}
              items={items}
              isLoading={list.isLoading || settingsLoading}
              isStale={list.isPlaceholderData}
              isError={list.isError}
              error={list.error}
              isFetching={list.isFetching}
              isFetchingNextPage={list.isFetchingNextPage}
              hasNextPage={!!list.hasNextPage}
              fetchNextPage={() => void list.fetchNextPage()}
              onRetry={() => void list.refetch()}
              onRefresh={() => void onRefresh()}
              refreshing={refreshing}
              openKey={openKey}
              checked={checked}
              onOpen={onOpenRow}
              onCheck={onCheck}
              onCheckAll={onCheckAll}
              onQuickAction={onQuickAction}
              onRowContextMenu={onRowContextMenu}
              onRowDragStart={onRowDragStart}
              onRowDragEnd={onRowDragEnd}
              focus={focus}
              onFocus={(f) => updateParams({ focus: f === 'other' ? 'other' : null, thread: null, message: null })}
              onBulk={onBulk}
              onBulkMove={onBulkMove}
              onBulkLabel={onBulkLabel}
              category={category}
              onCategory={(c) => updateParams({ category: c, thread: null, message: null })}
              unreadOnly={unreadOnly}
              onUnreadOnly={(v) => updateParams({ unread: v ? '1' : null })}
              accountsById={accountsById}
              showFollowUp={settings?.reading.showFollowUpTags ?? true}
              newKeys={newKeys}
              unreadTotal={unreadTotal}
            />
            {!singlePane && !bottomPane && (
              <ResizeHandle
                width={listWidth}
                min={LIST_MIN}
                max={LIST_MAX}
                defaultWidth={LIST_DEFAULT}
                label="Resize message list"
                onResize={setDragWidth}
                onCommit={(w) => {
                  setDragWidth(null);
                  setStoredWidth(w);
                }}
              />
            )}
          </div>
        )}

        {showReading && (!bottomPane || !!threadId) && (
          <section className="glass relative min-h-0 min-w-0 flex-1 overflow-hidden rounded-[var(--radius-xl)]" data-reading-pane aria-label="Reading pane">
            {/*
              * The conversation arrives from the side rather than appearing in place.
              *
              * It is a short slide, not a flourish: enough that the eye follows the mail from the list into the
              * pane instead of having to find it again. Keyed on the conversation, so moving between two of them
              * reads as movement rather than a redraw. Anyone with reduced motion set gets none of it — the
              * MotionConfig above this turns it off.
              */}
            {threadId ? (
              <motion.div
                key={`slide:${threadId}`}
                initial={{ opacity: 0, x: 18 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.18, ease: [0.2, 0.8, 0.2, 1] }}
                className="h-full"
              >
              <ThreadView
                key={`${threadId}:${threaded ? '' : (messageParam ?? '')}`}
                threadId={threadId}
                focusMessageId={messageParam}
                onlyMessageId={threaded ? null : messageParam}
                scopeFolderId={openItem?.latest.folderId ?? scope.folderId}
                scopeKind={scope.kind}
                listItem={openItem}
                onClose={() => open(null)}
                onBack={singlePane ? () => open(null) : undefined}
                fullscreen={readingFullscreen}
                onBeforeRemove={() => {
                  if (!openKey) return;
                  const next = neighbourOf(new Set([openKey]));
                  if (next !== undefined) open(next);
                }}
              />
              </motion.div>
            ) : (
              <ReadingEmpty />
            )}
          </section>
        )}
          </div>
        </div>
      </div>

      {contextMenu && (
        <RowContextMenu x={contextMenu.x} y={contextMenu.y} onClose={() => setContextMenu(null)}>
          {(() => {
            const item = contextMenu.item;
            const items = checked.has(item.key) ? checkedItems : [item];
            const run = (fn: () => void) => () => {
              setContextMenu(null);
              fn();
            };
            const unread = items.some((i) => i.unreadCount > 0);
            const flagged = items.every((i) => i.flagged);
            const n = items.length > 1 ? ` (${items.length})` : '';
            return (
              <>
                <MenuItem icon={<MailOpen />} onClick={run(() => toggleRead(items))} shortcut="U">
                  {unread ? `Mark as read${n}` : `Mark as unread${n}`}
                </MenuItem>
                <MenuItem icon={<Flag />} onClick={run(() => toggleFlag(items))} shortcut="S">
                  {flagged ? `Remove flag${n}` : `Flag${n}`}
                </MenuItem>
                <MenuSeparator />
                <MenuItem icon={<Archive />} onClick={run(() => void removeItems(items, 'archive'))} shortcut="E">
                  Archive{n}
                </MenuItem>
                <MenuItem icon={<Trash2 />} danger onClick={run(() => void removeItems(items, deleteAction))} shortcut="⌫">
                  {deleteAction === 'delete' ? `Delete for ever${n}` : `Move to Trash${n}`}
                </MenuItem>
                <MenuItem icon={<Pin />} onClick={run(() => togglePin(items))}>
                  {items.every((i) => i.state?.pinned) ? `Unpin${n}` : `Pin to top${n}`}
                </MenuItem>
                <MenuItem
                  icon={<AlarmClock />}
                  onClick={run(() => {
                    const at = snoozePresets()[0].at;
                    void threadState({ threadIds: items.map((i) => i.threadId), snoozedUntil: at }, `Snoozed until ${formatWhen(at)}`);
                  })}
                  shortcut={snoozePresets()[0].label}
                >
                  Snooze{n}
                </MenuItem>
                <MenuSeparator />
                <MenuItem icon={<ShieldAlert />} onClick={run(() => void removeItems(items, scope.kind === 'junk' ? 'not_spam' : 'spam'))}>
                  {scope.kind === 'junk' ? `Not junk${n}` : `Mark as junk${n}`}
                </MenuItem>
                {items.length === 1 && !item.latest.isOutgoing && (
                  <MenuItem icon={<Ban />} onClick={run(() => void organize.block({ messageId: item.latest.id }))}>
                    Block sender
                  </MenuItem>
                )}
                {items.length === 1 && (
                  <>
                    <MenuItem icon={<EyeOff />} onClick={run(() => void organize.ignore(item.threadId))}>
                      Ignore conversation
                    </MenuItem>
                    <MenuItem icon={<Printer />} onClick={run(() => void printThread(item.threadId, item.threaded ? null : item.messageId))}>
                      Print
                    </MenuItem>
                  </>
                )}
              </>
            );
          })()}
        </RowContextMenu>
      )}
    </MotionConfig>
  );
}
