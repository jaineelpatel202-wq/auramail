import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { AlarmClock, AlertTriangle, ArrowDown, CalendarClock, ArrowUp, ChevronRight, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Pencil, Plus, RefreshCw, Settings2, Star, StarOff, Trash2, X } from 'lucide-react';
import type { Account, AccountStatus, FavoriteItem, Folder, Label, SpecialUse, UnifiedMailbox } from '@shared/types';
import { IconButton, MenuItem, MenuSeparator, Popover, Skeleton, useConfirm } from '@/components/ui';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorMessage, patch } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { useLocalStorage, useSettings, useUpdateSettings } from '@/lib/hooks';
import { useRealtimeEvent } from '@/lib/realtime';
import { useSettingsModal } from '@/lib/stores';
import { cn, initials, timeAgo } from '@/lib/utils';
import { accountUnread, buildFolderTree, groupFoldersByAccount, type FolderNode } from './folderTree';
import { MailboxIcon } from './icons';
import { LabelDialog, LabelIcon, useLabelMutations, useLabels } from './labels';
import { useAccountStatuses, useMailCommands, usePrefetchMailList } from './mailApi';
import { draggedMail, setDraggedMail } from './dragMail';
import { ScheduledDialog } from '@/features/organize/ScheduledDialog';
import { folderDisplayName, folderRoute, MAILBOX_LABEL, mailPath, parseMailPath, type MailRoute, type MailScope } from './mailRoutes';
import { springs } from './motion';
import { RenameMailboxDialog } from './RenameMailboxDialog';

const DEFAULT_FAVORITES: FavoriteItem[] = (['inbox', 'flagged', 'drafts', 'sent', 'junk', 'archive', 'trash'] as const).map((mailbox) => ({ kind: 'mailbox', mailbox }));

const favKey = (f: FavoriteItem) => (f.kind === 'mailbox' ? `m:${f.mailbox}` : f.kind === 'folder' ? `f:${f.folderId}` : `l:${f.labelId}`);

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

/** Unread (or draft) count shown next to a folder. */
function folderCount(folder: Folder) {
  const special = folder.specialUse;
  if (special === 'drafts') return folder.totalCount;
  if (special === 'sent' || special === 'trash' || special === 'all') return 0;
  return folder.unreadCount;
}

interface ResolvedFavorite {
  item: FavoriteItem;
  key: string;
  to: string;
  route: MailRoute;
  label: string;
  title?: string;
  icon: ReactNode;
  count: number;
  strong: boolean;
  dot?: string;
  /** which linked mailbox this is, shown beside the name so pinned "Inbox" rows are tellable apart */
  account?: string;
}

function resolveFavorites(
  favorites: FavoriteItem[],
  foldersById: Map<string, Folder>,
  labelsById: Map<string, Label>,
  accounts: Account[],
): ResolvedFavorite[] {
  const out: ResolvedFavorite[] = [];
  for (const item of favorites) {
    if (item.kind === 'mailbox') {
      const route: MailRoute = { kind: 'unified', mailbox: item.mailbox };
      out.push({ item, key: favKey(item), to: mailPath(route), route, label: item.mailbox === 'inbox' ? 'All inboxes' : MAILBOX_LABEL[item.mailbox], icon: <MailboxIcon kind={item.mailbox} />, count: 0, strong: false });
    } else if (item.kind === 'folder') {
      const folder = foldersById.get(item.folderId);
      if (!folder) continue;
      const account = accounts.find((a) => a.id === folder.accountId);
      const route = folderRoute(folder);
      out.push({
        item,
        key: favKey(item),
        to: mailPath(route),
        route,
        label: folderDisplayName(folder),
        title: account ? `${account.email} · ${folder.path}` : folder.path,
        icon: <MailboxIcon kind={folder.specialUse ?? 'folder'} />,
        count: folderCount(folder),
        strong: folder.specialUse === 'inbox',
        dot: accounts.length > 1 ? account?.color : undefined,
        ...(accounts.length > 1 && account ? { account: account.displayName || account.email } : {}),
      });
    } else {
      const label = labelsById.get(item.labelId);
      if (!label) continue;
      const route: MailRoute = { kind: 'label', labelId: label.id };
      out.push({ item, key: favKey(item), to: mailPath(route), route, label: label.name, icon: <LabelIcon color={label.color} />, count: label.unreadCount, strong: false });
    }
  }
  return out;
}

export function FolderPane({ scope, accounts, folders, foldersLoading, collapsed, onToggleCollapsed, lockCollapsed }: FolderPaneProps) {
  const [collapsedAccounts, setCollapsedAccounts] = useLocalStorage<Record<string, boolean>>('am.mail.collapsedAccounts', {});
  const [collapsedFolders, setCollapsedFolders] = useLocalStorage<Record<string, boolean>>('am.mail.collapsedFolders', {});
  const openSettings = useSettingsModal((s) => s.openSettings);
  const byAccount = useMemo(() => groupFoldersByAccount(folders), [folders]);
  const sortedAccounts = useMemo(() => [...accounts].sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt - b.createdAt), [accounts]);

  const { data: settings } = useSettings();
  const updateSettings = useUpdateSettings();
  const { data: labels } = useLabels();
  const { remove: removeLabel } = useLabelMutations();
  const confirm = useConfirm();
  const [editingFavorites, setEditingFavorites] = useState(false);
  const [labelDialog, setLabelDialog] = useState<{ label: Label | null } | null>(null);
  const [renaming, setRenaming] = useState<Account | null>(null);
  const [scheduledOpen, setScheduledOpen] = useState(false);
  const commands = useMailCommands();
  /** Mail dropped on a folder moves there, as in Outlook. */
  const dropOn = (folder: Folder) => {
    const targets = draggedMail();
    setDraggedMail(null);
    if (!targets?.length || targets.some((t) => t.accountId !== folder.accountId)) return;
    void commands.moveTo(targets, folder);
  };

  const favorites = settings?.sidebar?.favorites ?? DEFAULT_FAVORITES;
  const favoritesCollapsed = settings?.sidebar?.favoritesCollapsed ?? false;

  /*
   * Mailbox (account) order, as in Outlook: drag an account's header onto another, or use the arrows that appear
   * on hover. The order is each account's sortOrder, so it holds on every device and in the unified views.
   */
  const qc = useQueryClient();
  const [draggingAccount, setDraggingAccount] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const reorderAccounts = async (ids: string[]) => {
    const prev = qc.getQueryData<Account[]>(qk.accounts);
    qc.setQueryData<Account[]>(qk.accounts, (list) => list?.map((a) => ({ ...a, sortOrder: ids.indexOf(a.id) })));
    try {
      await Promise.all(
        ids.map((id, i) => (sortedAccounts.find((a) => a.id === id)?.sortOrder === i ? null : patch<Account>(`/accounts/${id}`, { sortOrder: i }))),
      );
    } catch (err) {
      qc.setQueryData(qk.accounts, prev);
      toast.error('Couldn’t reorder mailboxes', { description: errorMessage(err) });
    } finally {
      void qc.invalidateQueries({ queryKey: qk.accounts });
    }
  };
  const moveAccount = (id: string, dir: -1 | 1) => {
    const ids = sortedAccounts.map((a) => a.id);
    const i = ids.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    void reorderAccounts(ids);
  };
  const dropAccount = (dragged: string, onto: string) => {
    if (dragged === onto) return;
    const ids = sortedAccounts.map((a) => a.id).filter((x) => x !== dragged);
    const at = ids.indexOf(onto);
    const from = sortedAccounts.findIndex((a) => a.id === dragged);
    const to = sortedAccounts.findIndex((a) => a.id === onto);
    ids.splice(from < to ? at + 1 : at, 0, dragged);
    void reorderAccounts(ids);
  };
  const foldersById = useMemo(() => new Map((folders ?? []).map((f) => [f.id, f])), [folders]);
  const labelsById = useMemo(() => new Map((labels ?? []).map((l) => [l.id, l])), [labels]);
  const resolved = useMemo(() => {
    const list = resolveFavorites(favorites, foldersById, labelsById, sortedAccounts);
    for (const r of list) {
      if (r.item.kind === 'mailbox') {
        const c = favoriteCount(folders, r.item.mailbox);
        r.count = c.count;
        r.strong = c.strong;
      }
    }
    return list;
  }, [favorites, foldersById, labelsById, sortedAccounts, folders]);

  /* ── load a mailbox before it is opened: on hover, on press, and the favourites once things are quiet ── */
  const prefetch = usePrefetchMailList();
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const routeUnder = (e: ReactPointerEvent) => {
    const a = (e.target as HTMLElement).closest?.('a[href]');
    if (!a || a.getAttribute('aria-current') === 'page') return null;
    return parseMailPath(new URL((a as HTMLAnchorElement).href).pathname);
  };
  const onPointerOver = (e: ReactPointerEvent) => {
    const route = routeUnder(e);
    clearTimeout(hoverTimer.current);
    if (route) hoverTimer.current = setTimeout(() => prefetch(route), 90);
  };
  const onPointerDown = (e: ReactPointerEvent) => {
    const route = routeUnder(e);
    clearTimeout(hoverTimer.current);
    if (route) prefetch(route);
  };
  useEffect(() => () => clearTimeout(hoverTimer.current), []);
  const warmed = useRef(new Set<string>());
  const favoriteRoutes = resolved.map((r) => r.route);
  const favoriteSig = resolved.map((r) => r.to).join('|');
  useEffect(() => {
    // One at a time, with a pause between, after the open mailbox has had its turn — the server is single-threaded.
    const todo = favoriteRoutes.filter((r) => !warmed.current.has(mailPath(r)));
    if (!todo.length) return;
    let i = 0;
    let timer = setTimeout(function next() {
      const route = todo[i++];
      if (!route) return;
      warmed.current.add(mailPath(route));
      prefetch(route);
      timer = setTimeout(next, 700);
    }, 2500);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [favoriteSig, prefetch]);

  const saveFavorites = (next: FavoriteItem[]) => updateSettings.mutate({ sidebar: { favorites: next } });
  const isFavorite = (item: FavoriteItem) => favorites.some((f) => favKey(f) === favKey(item));
  const toggleFavorite = (item: FavoriteItem) =>
    saveFavorites(isFavorite(item) ? favorites.filter((f) => favKey(f) !== favKey(item)) : [...favorites, item]);

  const favoriteMenuItem = (item: FavoriteItem, close: () => void) => {
    const on = isFavorite(item);
    return (
      <MenuItem
        icon={on ? <StarOff /> : <Star />}
        onClick={() => {
          close();
          toggleFavorite(item);
        }}
      >
        {on ? 'Remove from Favourites' : 'Add to Favourites'}
      </MenuItem>
    );
  };

  const deleteLabelWithConfirm = async (label: Label) => {
    const ok = await confirm({
      title: `Delete the label “${label.name}”?`,
      description: 'The label is removed from every email. The emails themselves are not deleted.',
      confirmLabel: 'Delete label',
      danger: true,
    });
    if (!ok) return;
    removeLabel.mutate(label.id);
    if (isFavorite({ kind: 'label', labelId: label.id })) saveFavorites(favorites.filter((f) => favKey(f) !== favKey({ kind: 'label', labelId: label.id })));
  };

  return (
    <motion.aside
      className="glass relative flex shrink-0 flex-col overflow-hidden rounded-[var(--radius-xl)]"
      animate={{ width: collapsed ? 68 : 264 }}
      initial={false}
      transition={springs.panel}
      aria-label="Mailboxes"
      onPointerOver={onPointerOver}
      onPointerDown={onPointerDown}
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
          <CollapsedRail scope={scope} favorites={resolved} accounts={sortedAccounts} byAccount={byAccount} />
        ) : (
          <>
            <SectionHeader
              open={!favoritesCollapsed}
              onToggle={() => {
                setEditingFavorites(false);
                updateSettings.mutate({ sidebar: { favoritesCollapsed: !favoritesCollapsed } });
              }}
              action={
                favoritesCollapsed ? undefined : <button
                  type="button"
                  onClick={() => setEditingFavorites((v) => !v)}
                  className="rounded-md px-1.5 py-0.5 text-[0.6875rem] font-semibold text-accent-text hover:bg-fill-hover"
                  aria-pressed={editingFavorites}
                >
                  {editingFavorites ? 'Done' : 'Edit'}
                </button>
              }
            >
              Favourites
            </SectionHeader>
            {!favoritesCollapsed && (
            <div className="flex flex-col gap-px">
              {editingFavorites
                ? resolved.map((fav, i) => (
                    <FavoriteEditRow
                      key={fav.key}
                      fav={fav}
                      canUp={i > 0}
                      canDown={i < resolved.length - 1}
                      onMove={(dir) => {
                        const keys = resolved.map((r) => r.key);
                        const j = i + dir;
                        [keys[i], keys[j]] = [keys[j], keys[i]];
                        // keep favourites that are temporarily unresolved (e.g. folders still loading) at the end
                        const byKey = new Map(favorites.map((f) => [favKey(f), f]));
                        const ordered = keys.map((k) => byKey.get(k)!).filter(Boolean);
                        saveFavorites([...ordered, ...favorites.filter((f) => !keys.includes(favKey(f)))]);
                      }}
                      onRemove={() => toggleFavorite(fav.item)}
                    />
                  ))
                : resolved.map((fav) => (
                    <NavRow
                      key={fav.key}
                      to={fav.to}
                      active={isRouteActive(fav.route, scope)}
                      icon={fav.icon}
                      label={fav.label}
                      sublabel={fav.account}
                      title={fav.title}
                      count={fav.count}
                      strongCount={fav.strong}
                      dot={fav.dot}
                      depth={0}
                      menu={(close) => favoriteMenuItem(fav.item, close)}
                      dropFolder={fav.item.kind === 'folder' ? foldersById.get(fav.item.folderId) : undefined}
                      onDropMail={dropOn}
                    />
                  ))}
              {resolved.length === 0 && (
                <p className="px-2.5 py-1 text-xs leading-5 text-fg-3">Pin folders and labels here with their ⋯ menu.</p>
              )}
              {editingFavorites && (
                <p className="px-2.5 pt-1 text-xs leading-5 text-fg-3">
                  Add folders and labels from their ⋯ menu.{' '}
                  {!favorites.some((f) => f.kind === 'mailbox') && (
                    <button type="button" className="font-medium text-accent-text hover:underline" onClick={() => saveFavorites([...DEFAULT_FAVORITES, ...favorites])}>
                      Restore built-in mailboxes
                    </button>
                  )}
                </p>
              )}
            </div>
            )}

            <div className="mt-1 flex flex-col gap-px">
              <NavRow
                to={mailPath({ kind: 'unified', mailbox: 'snoozed' })}
                active={isRouteActive({ kind: 'unified', mailbox: 'snoozed' }, scope)}
                icon={<AlarmClock />}
                label="Snoozed"
                depth={0}
              />
              <NavRow active={false} icon={<CalendarClock />} label="Scheduled" depth={0} onToggle={() => setScheduledOpen(true)} />
            </div>
            <ScheduledDialog open={scheduledOpen} onClose={() => setScheduledOpen(false)} />

            <section className="mt-4">
              <SectionHeader
                action={
                  <IconButton label="New label" size="sm" onClick={() => setLabelDialog({ label: null })}>
                    <Plus />
                  </IconButton>
                }
              >
                Labels
              </SectionHeader>
              <div className="flex flex-col gap-px">
                {(labels ?? []).map((label) => {
                  const route: MailRoute = { kind: 'label', labelId: label.id };
                  return (
                    <NavRow
                      key={label.id}
                      to={mailPath(route)}
                      active={isRouteActive(route, scope)}
                      icon={<LabelIcon color={label.color} />}
                      label={label.name}
                      count={label.unreadCount}
                      depth={0}
                      menu={(close) => (
                        <>
                          {favoriteMenuItem({ kind: 'label', labelId: label.id }, close)}
                          <MenuItem
                            icon={<Pencil />}
                            onClick={() => {
                              close();
                              setLabelDialog({ label });
                            }}
                          >
                            Rename or recolour
                          </MenuItem>
                          <MenuSeparator />
                          <MenuItem
                            danger
                            icon={<Trash2 />}
                            onClick={() => {
                              close();
                              void deleteLabelWithConfirm(label);
                            }}
                          >
                            Delete label
                          </MenuItem>
                        </>
                      )}
                    />
                  );
                })}
                {labels && labels.length === 0 && <p className="px-2.5 py-1 text-xs leading-5 text-fg-3">Tag emails across all your accounts.</p>}
              </div>
            </section>

            {sortedAccounts.map((account, index) => {
              const accountFolders = byAccount.get(account.id) ?? [];
              const open = !collapsedAccounts[account.id];
              const unread = accountUnread(accountFolders);
              return (
                <section key={account.id} className="mt-4">
                  <div
                    className={cn(
                      'group/acc relative flex items-center rounded-xl transition-shadow',
                      draggingAccount === account.id && 'opacity-50',
                      dropTarget === account.id && draggingAccount !== account.id && 'shadow-[inset_0_0_0_2px_var(--accent)]',
                    )}
                    draggable
                    title="Drag to reorder mailboxes"
                    onDragStart={(e) => {
                      e.dataTransfer.setData(ACCOUNT_DRAG, account.id);
                      e.dataTransfer.effectAllowed = 'move';
                      setDraggingAccount(account.id);
                    }}
                    onDragEnd={() => {
                      setDraggingAccount(null);
                      setDropTarget(null);
                    }}
                    onDragOver={(e) => {
                      if (!e.dataTransfer.types.includes(ACCOUNT_DRAG)) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dropTarget !== account.id) setDropTarget(account.id);
                    }}
                    onDragLeave={() => dropTarget === account.id && setDropTarget(null)}
                    onDrop={(e) => {
                      const dragged = e.dataTransfer.getData(ACCOUNT_DRAG);
                      setDropTarget(null);
                      setDraggingAccount(null);
                      if (dragged) {
                        e.preventDefault();
                        dropAccount(dragged, account.id);
                      }
                    }}
                  >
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
                    <span className="absolute right-1 flex items-center rounded-lg bg-[var(--surface-solid)] shadow-[-10px_0_10px_-2px_var(--surface-solid)] opacity-0 transition-opacity group-hover/acc:opacity-100 focus-within:opacity-100">
                      {sortedAccounts.length > 1 && (
                        <>
                          <button
                            type="button"
                            aria-label={`Move ${account.displayName || account.email} up`}
                            title="Move up"
                            disabled={index === 0}
                            onClick={() => moveAccount(account.id, -1)}
                            className="flex size-7 items-center justify-center rounded-lg text-fg-3 hover:bg-fill-active hover:text-fg disabled:opacity-40"
                          >
                            <ArrowUp className="size-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Move ${account.displayName || account.email} down`}
                            title="Move down"
                            disabled={index === sortedAccounts.length - 1}
                            onClick={() => moveAccount(account.id, 1)}
                            className="flex size-7 items-center justify-center rounded-lg text-fg-3 hover:bg-fill-active hover:text-fg disabled:opacity-40"
                          >
                            <ArrowDown className="size-3.5" />
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        aria-label={`Rename ${account.displayName || account.email}`}
                        title="Rename this mailbox"
                        onClick={() => setRenaming(account)}
                        className="flex size-7 items-center justify-center rounded-lg text-fg-3 hover:bg-fill-active hover:text-fg"
                      >
                        <Pencil className="size-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Account settings for ${account.email}`}
                        title="Account settings"
                        onClick={() => openSettings('accounts', { accountId: account.id })}
                        className="flex size-7 items-center justify-center rounded-lg text-fg-3 hover:bg-fill-active hover:text-fg"
                      >
                        <Settings2 className="size-3.5" />
                      </button>
                    </span>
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
                              menu={(folder, close) => favoriteMenuItem({ kind: 'folder', folderId: folder.id }, close)}
                              onDropMail={dropOn}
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
      <LabelDialog open={!!labelDialog} label={labelDialog?.label} onClose={() => setLabelDialog(null)} />
      <RenameMailboxDialog account={renaming} onClose={() => setRenaming(null)} />
    </motion.aside>
  );
}

const ACCOUNT_DRAG = 'application/x-auramail-account';

function SectionHeader({ children, action, open, onToggle }: { children: ReactNode; action?: ReactNode; open?: boolean; onToggle?: () => void }) {
  return (
    <div className="flex h-7 items-center justify-between pr-1 pb-0.5">
      {onToggle ? (
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={open}
          title={open ? 'Hide' : 'Show'}
          className="flex items-center gap-1 rounded-md py-0.5 pr-1.5 pl-1 text-[0.6875rem] font-semibold tracking-wide text-fg-3 uppercase hover:bg-fill-hover hover:text-fg-2"
        >
          <ChevronRight className={cn('size-3 transition-transform duration-200', open && 'rotate-90')} strokeWidth={2.4} />
          {children}
        </button>
      ) : (
        <div className="px-2.5 text-[0.6875rem] font-semibold tracking-wide text-fg-3 uppercase">{children}</div>
      )}
      {action}
    </div>
  );
}

function FavoriteEditRow({ fav, canUp, canDown, onMove, onRemove }: { fav: ResolvedFavorite; canUp: boolean; canDown: boolean; onMove: (dir: -1 | 1) => void; onRemove: () => void }) {
  return (
    <div className="flex h-8 items-center gap-2 rounded-[11px] pr-1 pl-2 hover:bg-fill-hover" title={fav.title}>
      <span className="flex size-[18px] shrink-0 items-center justify-center text-fg-2 [&_svg]:size-[17px]">{fav.icon}</span>
      <span className="min-w-0 flex-1 truncate text-[0.8125rem] leading-5 font-medium text-fg">{fav.label}</span>
      <IconButton label={`Move ${fav.label} up`} size="sm" disabled={!canUp} onClick={() => onMove(-1)}>
        <ArrowUp />
      </IconButton>
      <IconButton label={`Move ${fav.label} down`} size="sm" disabled={!canDown} onClick={() => onMove(1)}>
        <ArrowDown />
      </IconButton>
      <IconButton label={`Remove ${fav.label} from Favourites`} size="sm" className="hover:text-danger" onClick={onRemove}>
        <X />
      </IconButton>
    </div>
  );
}

function FolderTree({
  nodes,
  depth,
  scope,
  collapsedFolders,
  onToggle,
  menu,
  onDropMail,
}: {
  nodes: FolderNode[];
  depth: number;
  scope: MailScope;
  collapsedFolders: Record<string, boolean>;
  onToggle: (id: string, isOpen: boolean) => void;
  menu?: (folder: Folder, close: () => void) => ReactNode;
  onDropMail?: (folder: Folder) => void;
}) {
  return (
    <>
      {nodes.map(({ folder, children }) => {
        const hasChildren = children.length > 0;
        const open = !collapsedFolders[folder.id];
        const special = folder.specialUse;
        return (
          <div key={folder.id} className="flex flex-col gap-px">
            <NavRow
              to={folder.selectable ? mailPath(folderRoute(folder)) : undefined}
              active={folderActive(folder, scope)}
              icon={<MailboxIcon kind={special ?? 'folder'} />}
              label={folderDisplayName(folder)}
              title={folder.path}
              count={folderCount(folder)}
              strongCount={special === 'inbox'}
              depth={depth + 1}
              expandable={hasChildren}
              expanded={open}
              onToggle={() => onToggle(folder.id, open)}
              muted={!folder.selectable}
              menu={folder.selectable && menu ? (close) => menu(folder, close) : undefined}
              dropFolder={folder.selectable ? folder : undefined}
              onDropMail={onDropMail}
            />
            {hasChildren && open && (
              <FolderTree nodes={children} depth={depth + 1} scope={scope} collapsedFolders={collapsedFolders} onToggle={onToggle} menu={menu} onDropMail={onDropMail} />
            )}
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
  sublabel,
  title,
  count = 0,
  strongCount,
  depth,
  expandable,
  expanded,
  onToggle,
  muted,
  dot,
  menu,
  dropFolder,
  onDropMail,
}: {
  /** Mail dragged from the list can be dropped here */
  dropFolder?: Folder;
  onDropMail?: (folder: Folder) => void;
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
  /** Quiet second line of context, e.g. which mailbox a pinned folder belongs to */
  sublabel?: string;
  /** Small colour dot (e.g. the account of a pinned folder) */
  dot?: string;
  /** "⋯" menu content; the button shows on hover, and always on touch screens */
  menu?: (close: () => void) => ReactNode;
}) {
  const indent = 8 + Math.max(0, depth - 1) * 14 + (depth > 0 ? 14 : 0);
  const [dropping, setDropping] = useState(false);
  const canDrop = () => {
    const t = draggedMail();
    return !!dropFolder && !!onDropMail && !!t?.length && t.every((x) => x.accountId === dropFolder.accountId && x.folderId !== dropFolder.id);
  };
  const dropProps = dropFolder
    ? {
        onDragOver: (e: React.DragEvent) => {
          if (!canDrop()) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (!dropping) setDropping(true);
        },
        onDragLeave: () => setDropping(false),
        onDrop: (e: React.DragEvent) => {
          setDropping(false);
          if (!canDrop()) return;
          e.preventDefault();
          onDropMail!(dropFolder);
        },
      }
    : {};
  const content = (
    <>
      {active && <motion.span layoutId="mail-folder-active" transition={springs.layout} className="absolute inset-0 rounded-[11px] bg-accent-soft" />}
      <span className={cn('relative flex size-[18px] shrink-0 items-center justify-center [&_svg]:size-[17px]', active ? 'text-accent-text' : muted ? 'text-fg-3' : 'text-fg-2')}>{icon}</span>
      <span className="relative flex min-w-0 flex-1 items-baseline gap-1.5">
        <span className={cn('truncate text-[0.8125rem] leading-5', active ? 'font-semibold text-accent-text' : muted ? 'font-medium text-fg-2' : 'font-medium text-fg')}>{label}</span>
        {sublabel && <span className="max-w-[55%] shrink truncate text-[0.6875rem] leading-5 font-normal text-fg-3">{sublabel}</span>}
      </span>
      {(count > 0 || dot) && (
        <span className={cn('relative flex items-center gap-1.5', menu && 'transition-opacity group-hover/nav:opacity-0')}>
          {dot && <span className="size-1.5 rounded-full" style={{ background: dot }} aria-hidden />}
          {count > 0 && (
            <span className={cn('text-xs tabular-nums', active ? 'font-semibold text-accent-text' : strongCount ? 'font-semibold text-fg' : 'text-fg-3')}>{count > 9999 ? '9999+' : count}</span>
          )}
        </span>
      )}
    </>
  );
  const rowClass = cn(
    'group/row relative flex h-8 min-w-0 flex-1 items-center gap-2.5 rounded-[11px] pr-2.5 transition-colors',
    !active && 'hover:bg-fill-hover',
    menu && '[@media(hover:none)]:pr-9',
  );

  return (
    <div className={cn('group/nav relative flex items-center rounded-[11px]', dropping && 'bg-accent-soft ring-2 ring-accent')} title={title} {...dropProps}>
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
      {menu && (
        <Popover
          width={230}
          align="end"
          trigger={({ toggle, ref, open }) => (
            <button
              ref={ref}
              type="button"
              aria-label={`More actions for ${label}`}
              title="More actions"
              onClick={toggle}
              className={cn(
                'absolute right-1 z-10 flex size-7 items-center justify-center rounded-lg text-fg-3 transition-opacity hover:bg-fill-active hover:text-fg focus-visible:opacity-100 [@media(hover:none)]:opacity-100',
                open ? 'bg-fill-active opacity-100' : 'opacity-0 group-hover/nav:opacity-100',
              )}
            >
              <MoreHorizontal className="size-4" />
            </button>
          )}
        >
          {(close) => menu(close)}
        </Popover>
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

function CollapsedRail({ scope, favorites, accounts, byAccount }: { scope: MailScope; favorites: ResolvedFavorite[]; accounts: Account[]; byAccount: Map<string, Folder[]> }) {
  return (
    <div className="flex flex-col items-center gap-1">
      {favorites.map((fav) => {
        const active = isRouteActive(fav.route, scope);
        const showDot = fav.count > 0 && !(fav.item.kind === 'mailbox' && fav.item.mailbox === 'drafts');
        return (
          <Link
            key={fav.key}
            to={fav.to}
            title={fav.title ?? fav.label}
            aria-label={fav.label}
            className={cn('relative flex size-11 items-center justify-center rounded-xl transition-colors [&_svg]:size-[19px]', active ? 'text-accent-text' : 'text-fg-2 hover:bg-fill-hover hover:text-fg')}
          >
            {active && <motion.span layoutId="mail-folder-active" transition={springs.layout} className="absolute inset-0 rounded-xl bg-accent-soft" />}
            <span className="relative flex">{fav.icon}</span>
            {showDot && <span className="absolute top-2 right-2 size-2 rounded-full bg-accent shadow-[0_0_0_2px_var(--glass-strong)]" />}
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
