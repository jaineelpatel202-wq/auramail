import { useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, ChevronRight, PanelLeftClose, PanelLeftOpen, Plus, RefreshCw, Settings2 } from 'lucide-react';
import type { Account, AccountStatus, Folder, SpecialUse, UnifiedMailbox } from '@shared/types';
import { IconButton, Skeleton } from '@/components/ui';
import { useLocalStorage } from '@/lib/hooks';
import { useRealtimeEvent } from '@/lib/realtime';
import { useSettingsModal } from '@/lib/stores';
import { cn, initials, timeAgo } from '@/lib/utils';
import { accountUnread, buildFolderTree, groupFoldersByAccount, type FolderNode } from './folderTree';
import { MailboxIcon } from './icons';
import { useAccountStatuses } from './mailApi';
import { folderDisplayName, folderRoute, MAILBOX_LABEL, mailPath, type MailRoute, type MailScope } from './mailRoutes';
import { springs } from './motion';

const FAVORITES: UnifiedMailbox[] = ['inbox', 'flagged', 'drafts', 'sent', 'junk', 'archive', 'trash'];

interface FolderPaneProps {
  scope: MailScope;
  accounts: Account[];
  folders: Folder[] | undefined;
  foldersLoading: boolean;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  /** Hide the collapse control (narrow layouts force the rail) */
  lockCollapsed?: boolean;
}

function sumSpecial(folders: Folder[] | undefined, special: SpecialUse, field: 'unreadCount' | 'totalCount') {
  return (folders ?? []).filter((f) => f.specialUse === special).reduce((s, f) => s + (f[field] || 0), 0);
}

function favoriteCount(folders: Folder[] | undefined, mailbox: UnifiedMailbox): { count: number; strong: boolean } {
  switch (mailbox) {
    case 'inbox':
      return { count: sumSpecial(folders, 'inbox', 'unreadCount'), strong: true };
    case 'drafts':
      return { count: sumSpecial(folders, 'drafts', 'totalCount'), strong: false };
    case 'junk':
      return { count: sumSpecial(folders, 'junk', 'unreadCount'), strong: false };
    default:
      return { count: 0, strong: false };
  }
}

function isRouteActive(route: MailRoute, scope: MailScope) {
  return mailPath(route) === mailPath(scope.route);
}

function folderActive(folder: Folder, scope: MailScope) {
  const r = scope.route;
  if (r.kind === 'folder') return r.folderId === folder.id;
  if (r.kind === 'account') return r.accountId === folder.accountId && folder.specialUse === (r.mailbox === 'unread' ? 'inbox' : r.mailbox);
  return false;
}

export function FolderPane({ scope, accounts, folders, foldersLoading, collapsed, onToggleCollapsed, lockCollapsed }: FolderPaneProps) {
  const [collapsedAccounts, setCollapsedAccounts] = useLocalStorage<Record<string, boolean>>('am.mail.collapsedAccounts', {});
  const [collapsedFolders, setCollapsedFolders] = useLocalStorage<Record<string, boolean>>('am.mail.collapsedFolders', {});
  const openSettings = useSettingsModal((s) => s.openSettings);
  const byAccount = useMemo(() => groupFoldersByAccount(folders), [folders]);
  const sortedAccounts = useMemo(() => [...accounts].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt), [accounts]);

  return (
    <motion.aside
      className="glass relative flex shrink-0 flex-col overflow-hidden rounded-[var(--radius-xl)]"
      animate={{ width: collapsed ? 68 : 264 }}
      initial={false}
      transition={springs.panel}
      aria-label="Mailboxes"
    >
      {/* header */}
      <div className={cn('flex h-14 shrink-0 items-center', collapsed ? 'justify-center' : 'justify-between pr-2 pl-5')}>
        {!collapsed && <span className="text-[0.9375rem] font-semibold tracking-tight text-fg">Mailboxes</span>}
        {!lockCollapsed && (
          <IconButton label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'} size="sm" onClick={onToggleCollapsed}>
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          </IconButton>
        )}
      </div>

      <div className={cn('scroll-area min-h-0 flex-1 pb-3', collapsed ? 'px-2' : 'px-2.5')}>
        {collapsed ? (
          <CollapsedRail scope={scope} folders={folders} accounts={sortedAccounts} byAccount={byAccount} />
        ) : (
          <>
            <SectionLabel>Favorites</SectionLabel>
            <div className="flex flex-col gap-px">
              {FAVORITES.map((mb) => {
                const route: MailRoute = { kind: 'unified', mailbox: mb };
                const { count, strong } = favoriteCount(folders, mb);
                return (
                  <NavRow
                    key={mb}
                    to={mailPath(route)}
                    active={isRouteActive(route, scope)}
                    icon={<MailboxIcon kind={mb} />}
                    label={mb === 'inbox' ? 'All inboxes' : MAILBOX_LABEL[mb]}
                    count={count}
                    strongCount={strong}
                    depth={0}
                  />
                );
              })}
            </div>

            {sortedAccounts.map((account) => {
              const accountFolders = byAccount.get(account.id) ?? [];
              const open = !collapsedAccounts[account.id];
              const unread = accountUnread(accountFolders);
              return (
                <section key={account.id} className="mt-4">
                  <div className="group/acc relative flex items-center">
                    <button
                      type="button"
                      onClick={() => setCollapsedAccounts({ ...collapsedAccounts, [account.id]: open })}
                      aria-expanded={open}
                      className="flex min-w-0 flex-1 items-center gap-2 rounded-xl py-1.5 pr-2 pl-1.5 text-left transition-colors hover:bg-fill-hover"
                    >
                      <ChevronRight className={cn('size-3.5 shrink-0 text-fg-3 transition-transform duration-200', open && 'rotate-90')} strokeWidth={2.2} />
                      <span className="size-2.5 shrink-0 rounded-full shadow-[0_0_0_2px_var(--glass)]" style={{ background: account.color }} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[0.8125rem] leading-5 font-semibold text-fg">{account.displayName || account.email}</span>
                        <span className="block truncate text-[0.6875rem] leading-4 text-fg-3">{account.email}</span>
                      </span>
                      {unread > 0 && <span className="text-xs font-semibold text-fg-2 tabular-nums transition-opacity group-hover/acc:opacity-0">{unread}</span>}
                    </button>
                    <button
                      type="button"
                      aria-label={`Account settings for ${account.email}`}
                      title="Account settings"
                      onClick={() => openSettings('accounts', { accountId: account.id })}
                      className="absolute right-1 flex size-7 items-center justify-center rounded-lg text-fg-3 opacity-0 transition-opacity hover:bg-fill-active hover:text-fg group-hover/acc:opacity-100 focus-visible:opacity-100"
                    >
                      <Settings2 className="size-3.5" />
                    </button>
                  </div>
                  <AnimatePresence initial={false}>
                    {open && (
                      <motion.div
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={springs.panel}
                        className="overflow-hidden"
                      >
                        <div className="flex flex-col gap-px pt-0.5">
                          {foldersLoading && !accountFolders.length ? (
                            <FolderSkeleton />
                          ) : accountFolders.length === 0 ? (
                            <p className="py-1.5 pr-2 pl-9 text-xs text-fg-3">Folders appear after the first sync.</p>
                          ) : (
                            <FolderTree
                              nodes={buildFolderTree(accountFolders)}
                              depth={0}
                              scope={scope}
                              collapsedFolders={collapsedFolders}
                              onToggle={(id, isOpen) => setCollapsedFolders({ ...collapsedFolders, [id]: isOpen })}
                            />
                          )}
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </section>
              );
            })}
          </>
        )}
      </div>

      <SyncFooter collapsed={collapsed} onManage={() => openSettings('accounts')} />
    </motion.aside>
  );
}

function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="px-2.5 pt-1 pb-1.5 text-[0.6875rem] font-semibold tracking-wide text-fg-3 uppercase">{children}</div>;
}

function FolderTree({
  nodes,
  depth,
  scope,
  collapsedFolders,
  onToggle,
}: {
  nodes: FolderNode[];
  depth: number;
  scope: MailScope;
  collapsedFolders: Record<string, boolean>;
  onToggle: (id: string, isOpen: boolean) => void;
}) {
  return (
    <>
      {nodes.map(({ folder, children }) => {
        const hasChildren = children.length > 0;
        const open = !collapsedFolders[folder.id];
        const special = folder.specialUse;
        const count = special === 'drafts' ? folder.totalCount : special === 'sent' || special === 'trash' || special === 'all' ? 0 : folder.unreadCount;
        return (
          <div key={folder.id} className="flex flex-col gap-px">
            <NavRow
              to={folder.selectable ? mailPath(folderRoute(folder)) : undefined}
              active={folderActive(folder, scope)}
              icon={<MailboxIcon kind={special ?? 'folder'} />}
              label={folderDisplayName(folder)}
              title={folder.path}
              count={count}
              strongCount={special === 'inbox'}
              depth={depth + 1}
              expandable={hasChildren}
              expanded={open}
              onToggle={() => onToggle(folder.id, open)}
              muted={!folder.selectable}
            />
            {hasChildren && open && <FolderTree nodes={children} depth={depth + 1} scope={scope} collapsedFolders={collapsedFolders} onToggle={onToggle} />}
          </div>
        );
      })}
    </>
  );
}

function NavRow({
  to,
  active,
  icon,
  label,
  title,
  count = 0,
  strongCount,
  depth,
  expandable,
  expanded,
  onToggle,
  muted,
}: {
  to?: string;
  active: boolean;
  icon: ReactNode;
  label: string;
  title?: string;
  count?: number;
  strongCount?: boolean;
  depth: number;
  expandable?: boolean;
  expanded?: boolean;
  onToggle?: () => void;
  muted?: boolean;
}) {
  const indent = 8 + Math.max(0, depth - 1) * 14 + (depth > 0 ? 14 : 0);
  const content = (
    <>
      {active && <motion.span layoutId="mail-folder-active" transition={springs.layout} className="absolute inset-0 rounded-[11px] bg-accent-soft" />}
      <span className={cn('relative flex size-[18px] shrink-0 items-center justify-center [&_svg]:size-[17px]', active ? 'text-accent-text' : muted ? 'text-fg-3' : 'text-fg-2')}>{icon}</span>
      <span className={cn('relative min-w-0 flex-1 truncate text-[0.8125rem] leading-5', active ? 'font-semibold text-accent-text' : muted ? 'font-medium text-fg-2' : 'font-medium text-fg')}>{label}</span>
      {count > 0 && (
        <span className={cn('relative text-xs tabular-nums', active ? 'font-semibold text-accent-text' : strongCount ? 'font-semibold text-fg' : 'text-fg-3')}>{count > 9999 ? '9999+' : count}</span>
      )}
    </>
  );
  const rowClass = cn('group/row relative flex h-8 min-w-0 flex-1 items-center gap-2.5 rounded-[11px] pr-2.5 transition-colors', !active && 'hover:bg-fill-hover');

  return (
    <div className="relative flex items-center" title={title}>
      {expandable && (
        <button
          type="button"
          onClick={onToggle}
          aria-label={expanded ? `Collapse ${label}` : `Expand ${label}`}
          aria-expanded={expanded}
          className="absolute z-10 flex size-5 items-center justify-center rounded-md text-fg-3 hover:bg-fill-active hover:text-fg"
          style={{ left: indent - 18 }}
        >
          <ChevronRight className={cn('size-3 transition-transform duration-200', expanded && 'rotate-90')} strokeWidth={2.4} />
        </button>
      )}
      {to ? (
        <Link to={to} className={rowClass} style={{ paddingLeft: indent }} aria-current={active ? 'page' : undefined}>
          {content}
        </Link>
      ) : (
        <button type="button" onClick={onToggle} className={cn(rowClass, 'cursor-default text-left')} style={{ paddingLeft: indent }}>
          {content}
        </button>
      )}
    </div>
  );
}

function FolderSkeleton() {
  return (
    <div className="flex flex-col gap-2 py-1.5 pr-3 pl-9" aria-hidden>
      <Skeleton className="h-3.5 w-24" />
      <Skeleton className="h-3.5 w-32" />
      <Skeleton className="h-3.5 w-20" />
    </div>
  );
}

function CollapsedRail({ scope, folders, accounts, byAccount }: { scope: MailScope; folders: Folder[] | undefined; accounts: Account[]; byAccount: Map<string, Folder[]> }) {
  return (
    <div className="flex flex-col items-center gap-1">
      {FAVORITES.map((mb) => {
        const route: MailRoute = { kind: 'unified', mailbox: mb };
        const active = isRouteActive(route, scope);
        const { count } = favoriteCount(folders, mb);
        return (
          <Link
            key={mb}
            to={mailPath(route)}
            title={mb === 'inbox' ? 'All inboxes' : MAILBOX_LABEL[mb]}
            aria-label={mb === 'inbox' ? 'All inboxes' : MAILBOX_LABEL[mb]}
            className={cn('relative flex size-11 items-center justify-center rounded-xl transition-colors', active ? 'text-accent-text' : 'text-fg-2 hover:bg-fill-hover hover:text-fg')}
          >
            {active && <motion.span layoutId="mail-folder-active" transition={springs.layout} className="absolute inset-0 rounded-xl bg-accent-soft" />}
            <MailboxIcon kind={mb} className="relative size-[19px]" />
            {count > 0 && mb !== 'drafts' && <span className="absolute top-2 right-2 size-2 rounded-full bg-accent shadow-[0_0_0_2px_var(--glass-strong)]" />}
          </Link>
        );
      })}
      <div className="my-2 h-px w-8 bg-separator" />
      {accounts.map((a) => {
        const route: MailRoute = { kind: 'account', accountId: a.id, mailbox: 'inbox' };
        const active = scope.accountId === a.id;
        const unread = accountUnread(byAccount.get(a.id) ?? []);
        return (
          <Link
            key={a.id}
            to={mailPath(route)}
            title={`${a.displayName || a.email} · ${a.email}`}
            className={cn('relative flex size-11 items-center justify-center rounded-xl transition-colors', active ? 'bg-accent-soft' : 'hover:bg-fill-hover')}
          >
            <span className="flex size-7 items-center justify-center rounded-full text-[0.6875rem] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]" style={{ background: a.color }}>
              {initials(a.displayName || a.email)}
            </span>
            {unread > 0 && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-accent shadow-[0_0_0_2px_var(--glass-strong)]" />}
          </Link>
        );
      })}
    </div>
  );
}

function SyncFooter({ collapsed, onManage }: { collapsed: boolean; onManage: () => void }) {
  const { data: statuses } = useAccountStatuses();
  const [progress, setProgress] = useState<Record<string, { done: number; total: number; folder: string }>>({});
  useRealtimeEvent('sync:progress', (e) => setProgress((p) => ({ ...p, [e.accountId]: { done: e.done, total: e.total, folder: e.folder } })));
  useRealtimeEvent('status:updated', (e) => {
    if (!e.status.sync.inProgress) setProgress((p) => {
      if (!(e.status.accountId in p)) return p;
      const next = { ...p };
      delete next[e.status.accountId];
      return next;
    });
  });

  const state = summarize(statuses, progress);
  const openSettings = useSettingsModal((s) => s.openSettings);

  if (collapsed) {
    return (
      <div className="flex shrink-0 flex-col items-center gap-1 pb-3 hairline-t pt-2">
        <span title={state.label} className="flex size-9 items-center justify-center">
          <StatusGlyph kind={state.kind} />
        </span>
        <IconButton label="Link another account" size="sm" onClick={() => openSettings('accounts', { add: '1' })}>
          <Plus />
        </IconButton>
      </div>
    );
  }

  return (
    <div className="flex shrink-0 items-center gap-2.5 px-4 py-3 hairline-t">
      <StatusGlyph kind={state.kind} />
      <div className="min-w-0 flex-1">
        <div className={cn('truncate text-xs font-medium', state.kind === 'error' ? 'text-danger' : 'text-fg-2')} title={state.detail}>
          {state.label}
        </div>
        {state.kind === 'syncing' && state.fraction !== null && (
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-fill-active">
            <motion.div className="h-full rounded-full bg-accent" animate={{ width: `${Math.round(state.fraction * 100)}%` }} transition={springs.panel} />
          </div>
        )}
      </div>
      <button type="button" onClick={onManage} className="shrink-0 text-xs font-medium text-accent-text hover:underline underline-offset-2">
        Manage accounts
      </button>
    </div>
  );
}

function StatusGlyph({ kind }: { kind: 'ok' | 'syncing' | 'error' | 'unknown' }) {
  if (kind === 'syncing') return <RefreshCw className="size-3.5 shrink-0 animate-spin text-accent-text" strokeWidth={2.2} />;
  if (kind === 'error') return <AlertTriangle className="size-3.5 shrink-0 text-danger" strokeWidth={2.2} />;
  return <span className={cn('size-2 shrink-0 rounded-full', kind === 'ok' ? 'bg-success shadow-[0_0_0_3px_color-mix(in_srgb,var(--success)_22%,transparent)]' : 'bg-fill-active')} />;
}

function summarize(statuses: AccountStatus[] | undefined, progress: Record<string, { done: number; total: number; folder: string }>) {
  const live = Object.values(progress).filter((p) => p.total > 0 && p.done < p.total);
  const syncing = (statuses ?? []).filter((s) => s.sync.inProgress);
  if (live.length || syncing.length) {
    const done = live.reduce((s, p) => s + p.done, 0);
    const total = live.reduce((s, p) => s + p.total, 0);
    const folder = live[0]?.folder ?? syncing[0]?.sync.progress?.folder;
    return { kind: 'syncing' as const, label: folder ? `Syncing ${folder}…` : 'Syncing…', detail: folder ?? '', fraction: total ? done / total : null };
  }
  const errored = (statuses ?? []).filter((s) => s.imap.state === 'error' || s.smtp.state === 'error');
  if (errored.length) {
    return {
      kind: 'error' as const,
      label: errored.length === 1 ? `${errored[0].email} needs attention` : `${errored.length} accounts need attention`,
      detail: errored.map((s) => `${s.email}: ${s.imap.lastError ?? s.smtp.lastError ?? 'error'}`).join('\n'),
      fraction: null,
    };
  }
  if (!statuses?.length) return { kind: 'unknown' as const, label: 'Connecting…', detail: '', fraction: null };
  const last = Math.max(0, ...statuses.map((s) => s.sync.lastSyncAt ?? 0));
  return { kind: 'ok' as const, label: last ? `Up to date · ${timeAgo(last)}` : 'Connected', detail: '', fraction: null };
}
