import { useMemo, useState, type KeyboardEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { Archive, ChevronRight, File, FilePen, Folder as FolderIcon, FolderOpen, FolderPlus, FolderTree as FolderTreeIcon, Inbox, Mails, Pencil, Send, ShieldAlert, Star, Trash2, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import type { Folder, SpecialUse } from '@shared/types';
import { Button, EmptyState, IconButton, Input, Spinner, useConfirm } from '@/components/ui';
import { del, errorMessage, patch, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';

export const SPECIAL_ICONS: Record<SpecialUse, LucideIcon> = {
  inbox: Inbox,
  sent: Send,
  drafts: FilePen,
  trash: Trash2,
  junk: ShieldAlert,
  archive: Archive,
  all: Mails,
  flagged: Star,
};

export const SPECIAL_LABELS: Record<SpecialUse, string> = {
  inbox: 'Inbox',
  sent: 'Sent',
  drafts: 'Drafts',
  trash: 'Trash',
  junk: 'Junk',
  archive: 'Archive',
  all: 'All mail',
  flagged: 'Starred',
};

export interface FolderNode {
  folder: Folder;
  children: FolderNode[];
}

/** Nest a flat folder list by parentId, preserving server order. */
export function buildFolderTree(folders: Folder[]): FolderNode[] {
  const map = new Map<string, FolderNode>(folders.map((f) => [f.id, { folder: f, children: [] }]));
  const roots: FolderNode[] = [];
  for (const f of folders) {
    const node = map.get(f.id)!;
    const parent = f.parentId ? map.get(f.parentId) : undefined;
    if (parent) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}

/** Depth-first flatten with depth info (for pickers). */
export function flattenTree(nodes: FolderNode[], depth = 0, out: { folder: Folder; depth: number }[] = []) {
  for (const n of nodes) {
    out.push({ folder: n.folder, depth });
    flattenTree(n.children, depth + 1, out);
  }
  return out;
}

export function folderDisplayPath(folder: Folder) {
  return folder.delimiter ? folder.path.split(folder.delimiter).join(' / ') : folder.path;
}

type Editing = { mode: 'rename'; id: string } | { mode: 'create'; parentId: string | null } | null;

export function FolderTree({ accountId, folders, loading }: { accountId: string; folders: Folder[]; loading?: boolean }) {
  const tree = useMemo(() => buildFolderTree(folders), [folders]);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [editing, setEditing] = useState<Editing>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const qc = useQueryClient();
  const confirm = useConfirm();
  const delimiter = folders[0]?.delimiter || '/';

  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const validate = (name: string) => {
    if (!name.trim()) return 'Enter a folder name';
    if (delimiter && name.includes(delimiter)) return `Folder names can’t contain “${delimiter}”`;
    return null;
  };

  const create = async (name: string, parentId: string | null) => {
    const problem = validate(name);
    if (problem) return toast.error(problem);
    setBusyId(parentId ?? 'root');
    try {
      await post<Folder>('/folders', { accountId, name: name.trim(), parentId: parentId ?? undefined });
      if (parentId) setCollapsed((prev) => new Set([...prev].filter((x) => x !== parentId)));
      await qc.invalidateQueries({ queryKey: qk.folders });
      toast.success(`Folder “${name.trim()}” created`);
      setEditing(null);
    } catch (err) {
      toast.error('Couldn’t create the folder', { description: errorMessage(err) });
    } finally {
      setBusyId(null);
    }
  };

  const rename = async (folder: Folder, name: string) => {
    if (name.trim() === folder.name) return setEditing(null);
    const problem = validate(name);
    if (problem) return toast.error(problem);
    setBusyId(folder.id);
    try {
      await patch<Folder>(`/folders/${folder.id}`, { name: name.trim() });
      await qc.invalidateQueries({ queryKey: qk.folders });
      setEditing(null);
    } catch (err) {
      toast.error('Couldn’t rename the folder', { description: errorMessage(err) });
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (node: FolderNode) => {
    const f = node.folder;
    const ok = await confirm({
      title: `Delete “${f.name}”?`,
      description: `The folder${node.children.length ? ', its subfolders' : ''} and ${f.totalCount ? `all ${f.totalCount.toLocaleString()} messages in it` : 'any messages in it'} will be deleted from the mail server. This can’t be undone.`,
      confirmLabel: 'Delete folder',
      danger: true,
    });
    if (!ok) return;
    setBusyId(f.id);
    try {
      await del(`/folders/${f.id}`);
      await qc.invalidateQueries({ queryKey: qk.folders });
      qc.invalidateQueries({ queryKey: qk.messagesAll });
      toast.success(`Folder “${f.name}” deleted`);
    } catch (err) {
      toast.error('Couldn’t delete the folder', { description: errorMessage(err) });
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-10 text-[0.8125rem] text-fg-2">
        <Spinner size={16} /> Loading folders…
      </div>
    );
  }

  const renderNodes = (nodes: FolderNode[], depth: number) =>
    nodes.map((node) => {
      const f = node.folder;
      const hasChildren = node.children.length > 0;
      const isCollapsed = collapsed.has(f.id);
      const Icon = f.specialUse ? SPECIAL_ICONS[f.specialUse] : hasChildren && !isCollapsed ? FolderOpen : f.selectable ? FolderIcon : File;
      const renaming = editing?.mode === 'rename' && editing.id === f.id;
      const creatingHere = editing?.mode === 'create' && editing.parentId === f.id;
      const specialTag = f.specialUse && f.name.toLowerCase() !== SPECIAL_LABELS[f.specialUse].toLowerCase() ? SPECIAL_LABELS[f.specialUse] : null;
      return (
        <li key={f.id}>
          <div
            className="group flex min-h-10 items-center gap-1.5 rounded-[10px] pr-1.5 transition-colors hover:bg-fill-hover focus-within:bg-fill-hover"
            style={{ paddingLeft: 6 + depth * 20 }}
          >
            {hasChildren ? (
              <button type="button" onClick={() => toggle(f.id)} aria-expanded={!isCollapsed} aria-label={isCollapsed ? `Expand ${f.name}` : `Collapse ${f.name}`} className="flex size-6 shrink-0 items-center justify-center rounded-md text-fg-3 hover:text-fg">
                <ChevronRight className={cn('size-3.5 transition-transform duration-200', !isCollapsed && 'rotate-90')} strokeWidth={2.4} />
              </button>
            ) : (
              <span className="size-6 shrink-0" />
            )}
            <Icon className={cn('size-[17px] shrink-0', f.specialUse ? 'text-accent-text' : 'text-fg-2')} />
            {renaming ? (
              <InlineNameInput initial={f.name} busy={busyId === f.id} onSubmit={(name) => rename(f, name)} onCancel={() => setEditing(null)} label={`Rename ${f.name}`} />
            ) : (
              <div className="flex min-w-0 flex-1 items-center gap-2 py-2 pl-1">
                <span className={cn('truncate text-sm', f.selectable ? 'text-fg' : 'text-fg-2 italic')} title={f.path}>
                  {f.name}
                </span>
                {specialTag && <span className="shrink-0 rounded bg-fill-active px-1.5 text-[0.6875rem] font-medium text-fg-2">{specialTag}</span>}
                {!f.selectable && <span className="shrink-0 text-[0.6875rem] text-fg-3">container</span>}
              </div>
            )}
            {!renaming && (
              <>
                <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
                  {busyId === f.id ? (
                    <Spinner size={15} className="mx-1.5" />
                  ) : (
                    <>
                      <IconButton label={`New folder inside ${f.name}`} size="sm" onClick={() => setEditing({ mode: 'create', parentId: f.id })}>
                        <FolderPlus />
                      </IconButton>
                      {!f.specialUse && (
                        <>
                          <IconButton label={`Rename ${f.name}`} size="sm" onClick={() => setEditing({ mode: 'rename', id: f.id })}>
                            <Pencil />
                          </IconButton>
                          <IconButton label={`Delete ${f.name}`} size="sm" onClick={() => remove(node)} className="hover:text-danger!">
                            <Trash2 />
                          </IconButton>
                        </>
                      )}
                    </>
                  )}
                </div>
                <div className="flex w-[92px] shrink-0 items-center justify-end gap-2 tabular-nums">
                  {f.unreadCount > 0 && <span className="rounded-full bg-accent-soft px-1.5 text-[0.6875rem] leading-[1.15rem] font-semibold text-accent-text">{f.unreadCount.toLocaleString()}</span>}
                  {f.selectable && <span className="text-xs text-fg-3">{f.totalCount.toLocaleString()}</span>}
                </div>
              </>
            )}
          </div>
          <AnimatePresence initial={false}>
            {(creatingHere || (hasChildren && !isCollapsed)) && (
              <motion.ul className="overflow-hidden" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: 'spring', bounce: 0, duration: 0.28 }}>
                {creatingHere && (
                  <li className="flex min-h-10 items-center gap-1.5 pr-1.5" style={{ paddingLeft: 6 + (depth + 1) * 20 }}>
                    <span className="size-6 shrink-0" />
                    <FolderPlus className="size-[17px] shrink-0 text-accent-text" />
                    <InlineNameInput initial="" busy={busyId === f.id} placeholder="New folder name" onSubmit={(name) => create(name, f.id)} onCancel={() => setEditing(null)} label={`New folder inside ${f.name}`} />
                  </li>
                )}
                {!isCollapsed && renderNodes(node.children, depth + 1)}
              </motion.ul>
            )}
          </AnimatePresence>
        </li>
      );
    });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3 px-1">
        <p className="text-xs text-fg-3">
          {folders.length} folder{folders.length === 1 ? '' : 's'} on the server · unread / total
        </p>
        <div className="flex items-center gap-1">
          {tree.some((n) => n.children.length) && (
            <Button size="xs" variant="ghost" onClick={() => setCollapsed(collapsed.size ? new Set() : new Set(folders.filter((f) => folders.some((c) => c.parentId === f.id)).map((f) => f.id)))}>
              {collapsed.size ? 'Expand all' : 'Collapse all'}
            </Button>
          )}
          <Button size="xs" variant="ghost" icon={<FolderPlus className="size-3.5" />} onClick={() => setEditing({ mode: 'create', parentId: null })}>
            New folder
          </Button>
        </div>
      </div>
      {folders.length === 0 && editing?.mode !== 'create' ? (
        <EmptyState icon={<FolderTreeIcon />} title="No folders yet" description="Folders appear here after the first sync finishes." className="py-8" />
      ) : (
        <ul aria-label="Folder structure" className="flex flex-col">
          {editing?.mode === 'create' && editing.parentId === null && (
            <li className="flex min-h-10 items-center gap-1.5 pr-1.5 pl-1.5">
              <span className="size-6 shrink-0" />
              <FolderPlus className="size-[17px] shrink-0 text-accent-text" />
              <InlineNameInput initial="" busy={busyId === 'root'} placeholder="New folder name" onSubmit={(name) => create(name, null)} onCancel={() => setEditing(null)} label="New top-level folder" />
            </li>
          )}
          {renderNodes(tree, 0)}
        </ul>
      )}
    </div>
  );
}

function InlineNameInput({ initial, onSubmit, onCancel, busy, placeholder, label }: { initial: string; onSubmit: (name: string) => void; onCancel: () => void; busy?: boolean; placeholder?: string; label: string }) {
  const [value, setValue] = useState(initial);
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      onSubmit(value);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    }
  };
  return (
    <div className="flex min-w-0 flex-1 items-center gap-1.5 py-1 pl-1">
      <Input autoFocus value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={onKeyDown} placeholder={placeholder} aria-label={label} className="h-8" disabled={busy} onFocus={(e) => e.currentTarget.select()} />
      <Button size="sm" variant="primary" loading={busy} onClick={() => onSubmit(value)}>
        Save
      </Button>
      <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
        Cancel
      </Button>
    </div>
  );
}
