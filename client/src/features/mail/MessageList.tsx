import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Archive,
  ArrowUp,
  Check,
  Flag,
  FolderInput,
  ListFilter,
  Mail,
  MailCheck,
  MailOpen,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { Account, Folder, MailCategory } from '@shared/types';
import { Button, EmptyState, IconButton, Popover, Spinner } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { CATEGORY_META, cn, listDateGroup } from '@/lib/utils';
import { FolderPickerList } from './FolderPicker';
import { LabelPicker } from './labels';
import { MailboxIcon } from './icons';
import { MailHistoryBar } from './MailHistoryBar';
import type { ListItem } from './mailApi';
import { CATEGORIES, isRecipientMailbox, showsCategories, type MailScope } from './mailRoutes';
import { MessageRow, MessageRowSkeleton, type QuickAction } from './MessageRow';
import { springs } from './motion';

export type BulkAction = 'read' | 'unread' | 'flag' | 'unflag' | 'archive' | 'trash' | 'delete' | 'spam' | 'not_spam';

export interface MessageListProps {
  scope: MailScope;
  items: ListItem[];
  isLoading: boolean;
  /** Showing the previous mailbox while this one loads — same rows, dimmed, not yet the answer. */
  isStale?: boolean;
  isError: boolean;
  error: unknown;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  hasNextPage: boolean;
  fetchNextPage: () => void;
  onRetry: () => void;
  onRefresh: () => void;
  refreshing: boolean;
  openKey: string | null;
  checked: Set<string>;
  onOpen: (item: ListItem, e: MouseEvent) => void;
  onCheck: (item: ListItem, e: MouseEvent) => void;
  onCheckAll: (all: boolean) => void;
  onQuickAction: (item: ListItem, action: QuickAction) => void;
  onRowContextMenu?: (item: ListItem, at: { x: number; y: number }) => void;
  onBulk: (action: BulkAction) => void;
  onBulkMove: (folder: Folder) => void;
  onBulkLabel: (labelId: string, add: boolean) => void;
  category: MailCategory | null;
  onCategory: (c: MailCategory | null) => void;
  unreadOnly: boolean;
  onUnreadOnly: (v: boolean) => void;
  accountsById: Map<string, Account>;
  showFollowUp: boolean;
  newKeys: Set<string>;
  unreadTotal: number;
  className?: string;
  style?: React.CSSProperties;
  children?: ReactNode;
}

export function MessageList(props: MessageListProps) {
  const {
    scope,
    items,
    isLoading,
    isStale,
    isError,
    error,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    onRetry,
    onRefresh,
    refreshing,
    openKey,
    checked,
    onOpen,
    onCheck,
    onQuickAction,
    onRowContextMenu,
    category,
    onCategory,
    unreadOnly,
    onUnreadOnly,
    accountsById,
    showFollowUp,
    newKeys,
    unreadTotal,
    className,
    style,
    children,
  } = props;

  const scrollRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  const selectionMode = checked.size > 0;
  const showChips = showsCategories(scope.kind);
  const recipientMode = isRecipientMailbox(scope.kind);
  const routeKey = JSON.stringify(scope.route);

  // Infinite scrolling
  useEffect(() => {
    const el = sentinelRef.current;
    const root = scrollRef.current;
    if (!el || !root || !hasNextPage) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && !isFetchingNextPage && fetchNextPage(), { root, rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, items.length]);

  // Reset scroll when the mailbox or filter changes
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
  }, [routeKey, category, unreadOnly]);

  const visibleNew = scrolled ? items.filter((i) => newKeys.has(i.key)).length : 0;

  return (
    <section className={cn('glass relative flex min-h-0 flex-col overflow-hidden rounded-[var(--radius-xl)]', className)} style={style} aria-label="Message list">
      {/* header */}
      <div className="relative shrink-0 hairline-b">
        <AnimatePresence mode="wait" initial={false}>
          {selectionMode ? (
            <motion.div key="bulk" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.14 }}>
              <BulkBar {...props} />
            </motion.div>
          ) : (
            <motion.div key="title" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 6 }} transition={{ duration: 0.14 }} className="flex items-start gap-2 pt-4 pr-3 pb-2.5 pl-5">
              <div className="min-w-0 flex-1">
                <h1 className="flex items-center gap-2 text-[1.3125rem] leading-7 font-semibold tracking-[-0.02em] text-fg">
                  <span className="truncate">{scope.title}</span>
                </h1>
                <p className="truncate text-xs text-fg-3">
                  {scope.subtitle}
                  {unreadTotal > 0 && (
                    <>
                      {scope.subtitle && <span aria-hidden> · </span>}
                      <span className="font-medium text-accent-text">{unreadTotal} unread</span>
                    </>
                  )}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
                <IconButton label={unreadOnly ? 'Show all mail' : 'Show unread only'} size="sm" active={unreadOnly} onClick={() => onUnreadOnly(!unreadOnly)}>
                  <ListFilter />
                </IconButton>
                <IconButton label="Check for new mail" size="sm" onClick={onRefresh} disabled={refreshing}>
                  <RefreshCw className={cn(refreshing && 'animate-spin')} />
                </IconButton>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {showChips && (
          <div className="relative [mask-image:linear-gradient(to_right,transparent,black_14px,black_calc(100%-28px),transparent)]">
            <div className="flex gap-1 overflow-x-auto px-4 pb-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="tablist" aria-label="Categories">
              <Chip active={!category} onClick={() => onCategory(null)} layoutId="mail-cat-chip">
                All
              </Chip>
              {CATEGORIES.map((c) => (
                <Chip key={c} active={category === c} onClick={() => onCategory(category === c ? null : c)} layoutId="mail-cat-chip">
                  {CATEGORY_META[c].label}
                </Chip>
              ))}
            </div>
          </div>
        )}
        {unreadOnly && !selectionMode && (
          <div className="-mt-1 flex items-center gap-2 px-5 pb-2.5 text-xs text-fg-2">
            <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 font-medium text-accent-text">
              <Mail className="size-3" /> Unread only
            </span>
            <button type="button" className="font-medium text-fg-3 hover:text-fg" onClick={() => onUnreadOnly(false)}>
              Clear
            </button>
          </div>
        )}
      </div>

      {/* list */}
      <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        className={cn('scroll-area relative min-h-0 flex-1 py-2 transition-opacity duration-150', isStale && 'opacity-55')}
        aria-busy={isStale || undefined}
        role="listbox"
        aria-multiselectable
        onScroll={(e) => setScrolled((e.target as HTMLElement).scrollTop > 160)}
      >
        {isLoading ? (
          <div className="flex flex-col gap-1">
            {Array.from({ length: 8 }).map((_, i) => (
              <MessageRowSkeleton key={i} />
            ))}
          </div>
        ) : isError ? (
          <EmptyState
            className="h-full"
            icon={<AlertTriangle />}
            title="Couldn't load mail"
            description={errorMessage(error)}
            action={
              <Button onClick={onRetry} icon={<RefreshCw className="size-4" />}>
                Try again
              </Button>
            }
          />
        ) : items.length === 0 ? (
          <ListEmpty scope={scope} category={category} unreadOnly={unreadOnly} onClear={() => (category ? onCategory(null) : onUnreadOnly(false))} />
        ) : (
          <>
            <AnimatePresence initial={false}>
              {items.map((item, i) => (
                <motion.div
                  key={item.key}
                  layout="position"
                  initial={{ opacity: 0, y: -8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, height: 0, transition: { duration: 0.2, ease: [0.2, 0.8, 0.2, 1] } }}
                  transition={springs.snappy}
                  className="mb-0.5"
                >
                  {/* A heading only where the day changes, so a long mailbox reads as a timeline. */}
                  {(i === 0 || listDateGroup(items[i - 1].date) !== listDateGroup(item.date)) && (
                    <h3 className="px-4 pt-3 pb-1.5 text-[0.6875rem] font-semibold tracking-wide text-fg-3 uppercase">
                      {listDateGroup(item.date)}
                    </h3>
                  )}
                  <MessageRow
                    item={item}
                    selected={openKey === item.key}
                    checked={checked.has(item.key)}
                    selectionMode={selectionMode}
                    account={accountsById.get(item.latest.accountId)}
                    showAccount={scope.unified && accountsById.size > 1}
                    recipientMode={recipientMode}
                    showCategory={!category}
                    showFollowUp={showFollowUp}
                    justArrived={newKeys.has(item.key)}
                    layoutScope="mail"
                    onOpen={onOpen}
                    onCheck={onCheck}
                    onQuickAction={onQuickAction}
                    onContextMenu={onRowContextMenu}
                  />
                </motion.div>
              ))}
            </AnimatePresence>
            <div ref={sentinelRef} className="h-px" />
            {isFetchingNextPage && (
              <div className="flex items-center justify-center gap-2 py-4 text-xs text-fg-3">
                <Spinner size={14} /> Loading more…
              </div>
            )}
            {!hasNextPage && items.length > 12 && <div className="py-5 text-center text-xs text-fg-3">That's everything downloaded in {scope.title}</div>}
          </>
        )}
      </div>

      <MailHistoryBar accountId={scope.accountId ?? null} accountsById={accountsById} />

      <AnimatePresence>
        {visibleNew > 0 && (
          <motion.button
            type="button"
            initial={{ opacity: 0, y: -10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.95 }}
            transition={springs.snappy}
            onClick={() => scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}
            className="absolute top-3 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-accent px-3.5 py-1.5 text-xs font-semibold text-on-accent shadow-[0_8px_20px_-6px_var(--accent)]"
          >
            <ArrowUp className="size-3.5" /> {visibleNew} new
          </motion.button>
        )}
      </AnimatePresence>
      </div>

      <span className="sr-only" aria-live="polite">
        {selectionMode ? `${checked.size} selected` : ''}
      </span>
      {children}
    </section>
  );
}

function Chip({ active, onClick, children, layoutId }: { active: boolean; onClick: () => void; children: ReactNode; layoutId: string }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      className={cn('relative h-7 shrink-0 rounded-full px-3 text-[0.8125rem] font-medium transition-colors', active ? 'text-accent-text' : 'text-fg-2 hover:bg-fill-hover hover:text-fg')}
    >
      {active && <motion.span layoutId={layoutId} transition={springs.layout} className="absolute inset-0 rounded-full bg-accent-soft shadow-[inset_0_0_0_1px_var(--accent-soft)]" />}
      <span className="relative">{children}</span>
    </button>
  );
}

function BulkBar({ items, checked, onCheckAll, onBulk, onBulkMove, onBulkLabel, scope }: MessageListProps) {
  const selected = items.filter((i) => checked.has(i.key));
  const allChecked = items.length > 0 && selected.length === items.length;
  const anyUnread = selected.some((i) => i.unreadCount > 0);
  const anyFlagged = selected.some((i) => i.flagged);
  const accountIds = new Set(selected.map((i) => i.latest.accountId));
  const singleAccount = accountIds.size === 1 ? [...accountIds][0] : null;
  const isTrash = scope.kind === 'trash';
  const isJunk = scope.kind === 'junk';
  const labelCounts = new Map<string, number>();
  for (const i of selected) for (const id of i.labelIds) labelCounts.set(id, (labelCounts.get(id) ?? 0) + 1);
  const appliedLabels = new Set([...labelCounts].filter(([, n]) => n === selected.length).map(([id]) => id));
  const partialLabels = new Set([...labelCounts].filter(([, n]) => n < selected.length).map(([id]) => id));

  return (
    <div className="flex h-[68px] items-center gap-1 pr-2 pl-3">
      <button
        type="button"
        role="checkbox"
        aria-checked={allChecked ? true : 'mixed'}
        aria-label={allChecked ? 'Deselect all' : 'Select all loaded'}
        onClick={() => onCheckAll(!allChecked)}
        className={cn(
          'flex size-[22px] shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors',
          allChecked ? 'border-accent bg-accent text-on-accent' : 'border-accent bg-accent-soft text-accent-text',
        )}
      >
        {allChecked ? <Check className="size-3.5" strokeWidth={3} /> : <span className="h-[2px] w-2.5 rounded-full bg-current" />}
      </button>
      <span className="mr-auto ml-2 truncate text-sm font-semibold text-fg tabular-nums">{checked.size} selected</span>
      <IconButton label={anyUnread ? 'Mark as read' : 'Mark as unread'} size="sm" onClick={() => onBulk(anyUnread ? 'read' : 'unread')}>
        {anyUnread ? <MailOpen /> : <MailCheck />}
      </IconButton>
      <IconButton label={anyFlagged ? 'Remove flag' : 'Flag'} size="sm" onClick={() => onBulk(anyFlagged ? 'unflag' : 'flag')}>
        <Flag />
      </IconButton>
      <IconButton label="Archive" size="sm" onClick={() => onBulk('archive')}>
        <Archive />
      </IconButton>
      <Popover
        width={280}
        align="end"
        trigger={({ toggle, ref, open }) => (
          <IconButton ref={ref} label={singleAccount ? 'Move to folder' : 'Move (select mail from one account)'} size="sm" onClick={toggle} active={open} disabled={!singleAccount}>
            <FolderInput />
          </IconButton>
        )}
      >
        {(close) => (
          <FolderPickerList
            accountId={singleAccount}
            excludeFolderId={scope.folderId}
            onPick={(f) => {
              close();
              onBulkMove(f);
            }}
          />
        )}
      </Popover>
      <Popover
        width={260}
        align="end"
        trigger={({ toggle, ref, open }) => (
          <IconButton ref={ref} label="Label (L)" size="sm" onClick={toggle} active={open} data-label-button>
            <Tag />
          </IconButton>
        )}
      >
        <LabelPicker applied={appliedLabels} partial={partialLabels} onToggle={(label, add) => onBulkLabel(label.id, add)} />
      </Popover>
      {isJunk ? (
        <IconButton label="Not spam" size="sm" onClick={() => onBulk('not_spam')}>
          <ShieldCheck />
        </IconButton>
      ) : (
        <IconButton label="Mark as spam" size="sm" onClick={() => onBulk('spam')}>
          <ShieldAlert />
        </IconButton>
      )}
      <IconButton label={isTrash ? 'Delete permanently' : 'Delete'} size="sm" className="hover:text-danger" onClick={() => onBulk(isTrash ? 'delete' : 'trash')}>
        <Trash2 />
      </IconButton>
      <div className="mx-1 h-5 w-px bg-separator" />
      <IconButton label="Clear selection (Esc)" size="sm" onClick={() => onCheckAll(false)}>
        <X />
      </IconButton>
    </div>
  );
}

function ListEmpty({ scope, category, unreadOnly, onClear }: { scope: MailScope; category: MailCategory | null; unreadOnly: boolean; onClear: () => void }) {
  if (category || unreadOnly) {
    return (
      <EmptyState
        className="h-full"
        icon={<ListFilter />}
        title={category ? `No ${CATEGORY_META[category].label} mail here` : 'No unread mail'}
        description={unreadOnly && !category ? 'You’ve read everything in this mailbox.' : 'Nothing matches this filter right now.'}
        action={
          <Button size="sm" onClick={onClear}>
            {category ? 'Show all categories' : 'Show all mail'}
          </Button>
        }
      />
    );
  }
  const copy: Record<string, { title: string; description: string }> = {
    inbox: { title: 'You’re all caught up', description: scope.unified ? 'New mail from all your accounts lands here.' : 'New mail for this account lands here.' },
    unread: { title: 'No unread mail', description: 'Everything has been read.' },
    sent: { title: 'Nothing sent yet', description: 'Emails you send appear here and inside their conversations.' },
    drafts: { title: 'No drafts', description: 'Unsent emails are saved here automatically.' },
    flagged: { title: 'No flagged mail', description: 'Press S on any conversation to flag it for later.' },
    junk: { title: 'No spam', description: 'Suspicious mail is filtered here automatically.' },
    archive: { title: 'Archive is empty', description: 'Press E to archive conversations you’re done with.' },
    trash: { title: 'Trash is empty', description: 'Deleted mail stays here until it’s removed.' },
    all: { title: 'No mail yet', description: 'Mail appears here once your accounts finish syncing.' },
    folder: { title: 'This folder is empty', description: 'Move conversations here to organise them.' },
  };
  const c = copy[scope.kind] ?? copy.folder;
  return (
    <EmptyState
      className="h-full"
      icon={scope.kind === 'junk' ? <ShieldCheck /> : <MailboxIcon kind={scope.kind === 'folder' ? 'folder' : scope.kind} />}
      title={c.title}
      description={c.description}
    />
  );
}
