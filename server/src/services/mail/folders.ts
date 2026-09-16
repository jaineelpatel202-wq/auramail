/**
 * OWNER: Agent A — IMAP LIST → `folders` table (hierarchy, special-use detection, ordering).
 */
import type { ImapFlow, ListResponse } from 'imapflow';
import type { SpecialUse } from '@shared/types';
import { db, tx } from '../../db';
import { encryptJson, tryDecryptJson } from '../../crypto/cipher';
import { newId } from '../../lib/ids';
import { publish } from '../../realtime/hub';
import { decodeFolder, folderPathHash, type FolderData, type FolderRow } from '../store';
import { deleteMessageRows } from './rows';

const FLAG_MAP: Record<string, SpecialUse> = {
  '\\inbox': 'inbox',
  '\\sent': 'sent',
  '\\drafts': 'drafts',
  '\\trash': 'trash',
  '\\junk': 'junk',
  '\\spam': 'junk',
  '\\archive': 'archive',
  '\\all': 'all',
  '\\allmail': 'all',
  '\\flagged': 'flagged',
  '\\starred': 'flagged',
  '\\important': 'flagged',
};

const NAME_HINTS: [SpecialUse, string[]][] = [
  ['sent', ['sent', 'sent items', 'sent messages', 'sent mail', 'sent-mail', 'outbox sent', 'gesendet', 'gesendete elemente', 'gesendete objekte', 'envoyés', 'éléments envoyés', 'messages envoyés', 'enviados', 'elementos enviados', 'posta inviata', 'inviati', 'verzonden', 'verzonden items', 'skickat', 'skickade', 'sendt', 'wysłane', 'enviadas', 'itens enviados']],
  ['drafts', ['drafts', 'draft', 'entwürfe', 'brouillons', 'borradores', 'bozze', 'concepten', 'utkast', 'kladder', 'kopie robocze', 'rascunhos']],
  ['trash', ['trash', 'deleted items', 'deleted messages', 'deleted', 'bin', 'papierkorb', 'gelöschte elemente', 'gelöschte objekte', 'corbeille', 'éléments supprimés', 'papelera', 'elementos eliminados', 'cestino', 'posta eliminata', 'prullenbak', 'verwijderde items', 'papperskorgen', 'borttagna objekt', 'kosz', 'lixeira', 'itens excluídos']],
  ['junk', ['junk', 'spam', 'junk e-mail', 'junk email', 'junk mail', 'bulk mail', 'spamverdacht', 'courrier indésirable', 'correo no deseado', 'posta indesiderata', 'ongewenste e-mail', 'skräppost', 'lixo eletrônico']],
  ['archive', ['archive', 'archives', 'archived', 'archiv', 'archivio', 'archivo', 'archief', 'arkiv', 'archiwum', 'arquivo']],
  ['all', ['all mail', 'all messages']],
  ['flagged', ['starred', 'flagged']],
];

const RANK: Partial<Record<SpecialUse, number>> = { inbox: 0, drafts: 1, sent: 2, archive: 3, junk: 4, trash: 5 };

export function specialFromList(entry: Pick<ListResponse, 'path' | 'name' | 'flags' | 'specialUse' | 'parent'>): { special: SpecialUse | null; source: number } {
  if (entry.path.toUpperCase() === 'INBOX') return { special: 'inbox', source: 3 };
  for (const f of entry.flags ?? []) {
    const mapped = FLAG_MAP[f.toLowerCase()];
    if (mapped) return { special: mapped, source: 3 };
  }
  if (entry.specialUse) {
    const mapped = FLAG_MAP[entry.specialUse.toLowerCase()];
    if (mapped) return { special: mapped, source: 2 };
  }
  // name heuristics: top-level folders, or one level below INBOX / [Gmail] / [Google Mail]
  const parent = (entry.parent ?? []).join('/').toLowerCase();
  if ((entry.parent ?? []).length > 1) return { special: null, source: 0 };
  if (parent && !['inbox', '[gmail]', '[google mail]'].includes(parent)) return { special: null, source: 0 };
  const name = entry.name.trim().toLowerCase();
  for (const [special, names] of NAME_HINTS) {
    if (names.includes(name)) return { special, source: 1 };
  }
  return { special: null, source: 0 };
}

interface Entry {
  path: string;
  name: string;
  delimiter: string;
  parentPath: string | null;
  depth: number;
  selectable: boolean;
  special: SpecialUse | null;
  source: number;
}

function buildEntries(list: ListResponse[]): Entry[] {
  const byPath = new Map<string, Entry>();
  for (const l of list) {
    const flags = new Set([...(l.flags ?? [])].map((f) => f.toLowerCase()));
    const { special, source } = specialFromList(l);
    const delimiter = l.delimiter || '/';
    const parentPath = l.parent?.length ? l.parent.join(delimiter) : null;
    byPath.set(l.path, {
      path: l.path,
      name: l.name || l.path,
      delimiter,
      parentPath,
      depth: l.parent?.length ?? 0,
      selectable: !flags.has('\\noselect') && !flags.has('\\nonexistent'),
      special,
      source,
    });
  }
  // Synthesize missing ancestors (some servers omit unlisted parents)
  for (const e of [...byPath.values()]) {
    let parent = e.parentPath;
    let depth = e.depth - 1;
    while (parent && !byPath.has(parent)) {
      const segs = parent.split(e.delimiter);
      byPath.set(parent, {
        path: parent,
        name: segs[segs.length - 1],
        delimiter: e.delimiter,
        parentPath: segs.length > 1 ? segs.slice(0, -1).join(e.delimiter) : null,
        depth: Math.max(0, depth),
        selectable: false,
        special: null,
        source: 0,
      });
      parent = segs.length > 1 ? segs.slice(0, -1).join(e.delimiter) : null;
      depth--;
    }
  }
  const entries = [...byPath.values()];
  // One folder per special-use: prefer server-flagged, then shallower, then shorter path
  const best = new Map<SpecialUse, Entry>();
  for (const e of entries) {
    if (!e.special) continue;
    if (!e.selectable && e.special !== 'inbox') {
      e.special = null;
      continue;
    }
    const cur = best.get(e.special);
    if (!cur || e.source > cur.source || (e.source === cur.source && (e.depth < cur.depth || (e.depth === cur.depth && e.path.length < cur.path.length)))) {
      best.set(e.special, e);
    }
  }
  for (const e of entries) if (e.special && best.get(e.special) !== e) e.special = null;
  return entries;
}

function orderEntries(entries: Entry[]): Entry[] {
  const children = new Map<string | null, Entry[]>();
  const paths = new Set(entries.map((e) => e.path));
  for (const e of entries) {
    const k = e.parentPath && paths.has(e.parentPath) ? e.parentPath : null;
    const arr = children.get(k) ?? [];
    arr.push(e);
    children.set(k, arr);
  }
  const cmp = (a: Entry, b: Entry) => {
    const ra = a.special ? (RANK[a.special] ?? 10) : 10;
    const rb = b.special ? (RANK[b.special] ?? 10) : 10;
    if (ra !== rb) return ra - rb;
    return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  };
  const out: Entry[] = [];
  const walk = (parent: string | null) => {
    for (const e of (children.get(parent) ?? []).sort(cmp)) {
      out.push(e);
      walk(e.path);
    }
  };
  walk(null);
  return out;
}

/**
 * LIST all folders and reconcile the `folders` table for the account. Returns true if anything changed.
 * Emits `folders:updated` on change.
 */
export async function syncFolders(userId: string, accountId: string, client: ImapFlow): Promise<boolean> {
  const list = await client.list();
  const entries = orderEntries(buildEntries(list));
  const existing = db.prepare<[string, string], FolderRow>('SELECT * FROM folders WHERE user_id = ? AND account_id = ?').all(userId, accountId);
  const byHash = new Map(existing.map((r) => [r.path_hash, r]));
  const seen = new Set<string>();
  let changed = false;
  const removed: string[] = [];

  tx(() => {
    const idByPath = new Map<string, string>();
    entries.forEach((e, index) => {
      const hash = folderPathHash(userId, e.path);
      seen.add(hash);
      const row = byHash.get(hash);
      const id = row?.id ?? newId();
      idByPath.set(e.path, id);
      const parentId = e.parentPath ? (idByPath.get(e.parentPath) ?? null) : null;
      const data: FolderData = { path: e.path, name: e.name, delimiter: e.delimiter };
      if (!row) {
        db.prepare(
          `INSERT INTO folders (id, user_id, account_id, path_hash, data_enc, parent_id, special_use, depth, sort_order, selectable)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(id, userId, accountId, hash, encryptJson(userId, data), parentId, e.special, e.depth, index, e.selectable ? 1 : 0);
        changed = true;
        return;
      }
      const old = tryDecryptJson<FolderData | null>(userId, row.data_enc, null);
      const dataChanged = !old || old.path !== data.path || old.name !== data.name || old.delimiter !== data.delimiter;
      if (
        dataChanged ||
        row.parent_id !== parentId ||
        row.special_use !== e.special ||
        row.depth !== e.depth ||
        row.sort_order !== index ||
        row.selectable !== (e.selectable ? 1 : 0)
      ) {
        db.prepare(
          `UPDATE folders SET data_enc = ?, parent_id = ?, special_use = ?, depth = ?, sort_order = ?, selectable = ? WHERE id = ?`,
        ).run(dataChanged ? encryptJson(userId, data) : row.data_enc, parentId, e.special, e.depth, index, e.selectable ? 1 : 0, row.id);
        changed = true;
      }
    });
    for (const row of existing) {
      if (!seen.has(row.path_hash)) removed.push(row.id);
    }
  });

  if (removed.length) {
    for (const folderId of removed) {
      const ids = db.prepare<[string], { id: string }>('SELECT id FROM messages WHERE folder_id = ?').all(folderId).map((r) => r.id);
      deleteMessageRows(userId, ids);
    }
    db.prepare(`DELETE FROM folders WHERE user_id = ? AND id IN (${removed.map(() => '?').join(',')})`).run(userId, ...removed);
    // children of removed parents keep their own rows (they are listed separately); clear dangling parent ids
    db.prepare('UPDATE folders SET parent_id = NULL WHERE user_id = ? AND account_id = ? AND parent_id IS NOT NULL AND parent_id NOT IN (SELECT id FROM folders)').run(
      userId,
      accountId,
    );
    changed = true;
  }
  if (changed) publish(userId, { type: 'folders:updated', accountId });
  return changed;
}

export function folderRowByPath(userId: string, accountId: string, path: string): FolderRow | undefined {
  return db
    .prepare<[string, string, string], FolderRow>('SELECT * FROM folders WHERE user_id = ? AND account_id = ? AND path_hash = ?')
    .get(userId, accountId, folderPathHash(userId, path));
}

export function folderPath(userId: string, row: FolderRow): string {
  return decodeFolder(userId, row).path;
}

export function accountDelimiter(userId: string, accountId: string): string {
  const row =
    db.prepare<[string, string], FolderRow>("SELECT * FROM folders WHERE user_id = ? AND account_id = ? AND special_use = 'inbox' LIMIT 1").get(userId, accountId) ??
    db.prepare<[string, string], FolderRow>('SELECT * FROM folders WHERE user_id = ? AND account_id = ? LIMIT 1').get(userId, accountId);
  return row ? decodeFolder(userId, row).delimiter || '/' : '/';
}

const FALLBACK_NAMES: Partial<Record<SpecialUse, string>> = { archive: 'Archive', trash: 'Trash', junk: 'Junk', sent: 'Sent', drafts: 'Drafts' };

/**
 * Resolve the account's folder for a special use; for archive/trash/junk create it on the server when missing.
 * For Gmail-style accounts without an archive folder, "All Mail" is used as the archive target.
 */
export async function ensureSpecialFolder(userId: string, accountId: string, special: SpecialUse, client: ImapFlow, create = true): Promise<FolderRow | null> {
  const find = () =>
    db
      .prepare<[string, string, SpecialUse], FolderRow>('SELECT * FROM folders WHERE user_id = ? AND account_id = ? AND special_use = ? LIMIT 1')
      .get(userId, accountId, special);
  let row = find();
  if (row) return row;
  if (special === 'archive') {
    const all = db
      .prepare<[string, string], FolderRow>("SELECT * FROM folders WHERE user_id = ? AND account_id = ? AND special_use = 'all' LIMIT 1")
      .get(userId, accountId);
    if (all) return all;
  }
  const name = FALLBACK_NAMES[special];
  if (!name) return null;
  const byName = folderRowByPath(userId, accountId, name);
  if (byName) return byName;
  if (!create || !['archive', 'trash', 'junk'].includes(special)) return null;
  try {
    await client.mailboxCreate(name);
  } catch (err) {
    console.warn(`[mail] could not create ${name} folder:`, (err as Error).message);
  }
  await syncFolders(userId, accountId, client);
  row = find() ?? folderRowByPath(userId, accountId, name);
  return row ?? null;
}
