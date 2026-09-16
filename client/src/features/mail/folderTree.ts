import type { Folder } from '@shared/types';

export interface FolderNode {
  folder: Folder;
  children: FolderNode[];
}

/** Nest a flat, server-ordered folder list by parentId (order preserved; orphans become roots). */
export function buildFolderTree(folders: Folder[]): FolderNode[] {
  const nodes = new Map<string, FolderNode>();
  for (const f of folders) nodes.set(f.id, { folder: f, children: [] });
  const roots: FolderNode[] = [];
  for (const f of folders) {
    const node = nodes.get(f.id)!;
    const parent = f.parentId ? nodes.get(f.parentId) : undefined;
    if (parent && parent !== node) parent.children.push(node);
    else roots.push(node);
  }
  return roots;
}

export function groupFoldersByAccount(folders: Folder[] | undefined): Map<string, Folder[]> {
  const map = new Map<string, Folder[]>();
  for (const f of folders ?? []) {
    const list = map.get(f.accountId);
    if (list) list.push(f);
    else map.set(f.accountId, [f]);
  }
  return map;
}

/** Depth-first flatten, with depth relative to the tree (not the server's depth, which may skip missing parents). */
export function flattenTree(nodes: FolderNode[], depth = 0, out: { folder: Folder; depth: number }[] = []) {
  for (const n of nodes) {
    out.push({ folder: n.folder, depth });
    flattenTree(n.children, depth + 1, out);
  }
  return out;
}

/** Unread mail worth surfacing for an account (excludes junk/trash/sent/drafts and Gmail "All Mail" duplicates). */
export function accountUnread(folders: Folder[]): number {
  return folders
    .filter((f) => !f.specialUse || f.specialUse === 'inbox' || f.specialUse === 'archive')
    .reduce((sum, f) => sum + (f.unreadCount || 0), 0);
}
