import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import type { Folder } from '@shared/types';
import { useAccounts, useFolders } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { buildFolderTree, flattenTree } from './folderTree';
import { MailboxIcon } from './icons';
import { folderDisplayName } from './mailRoutes';

/** Searchable folder list for one account (move-to target picker). */
export function FolderPickerList({ accountId, excludeFolderId, onPick }: { accountId: string | null; excludeFolderId?: string | null; onPick: (folder: Folder) => void }) {
  const { data: folders, isLoading } = useFolders();
  const { data: accounts } = useAccounts();
  const [q, setQ] = useState('');
  const account = accounts?.find((a) => a.id === accountId);

  const rows = useMemo(() => {
    if (!accountId) return [];
    const list = flattenTree(buildFolderTree((folders ?? []).filter((f) => f.accountId === accountId)));
    const needle = q.trim().toLowerCase();
    return needle ? list.filter((r) => r.folder.path.toLowerCase().includes(needle) || folderDisplayName(r.folder).toLowerCase().includes(needle)) : list;
  }, [folders, accountId, q]);

  if (!accountId) {
    return <p className="px-3 py-4 text-sm text-fg-2">Select mail from a single account to move it.</p>;
  }

  return (
    <div className="flex max-h-[min(420px,60vh)] flex-col">
      <div className="px-1.5 pt-1 pb-1.5">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-fg-3" />
          <input
            autoFocus
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={`Move to… ${account ? `(${account.email})` : ''}`}
            className="h-8 w-full rounded-lg border border-input-border bg-input pr-2 pl-8 text-[0.8125rem] text-fg focus:border-accent focus:outline-none"
          />
        </div>
      </div>
      <div className="scroll-area min-h-0 flex-1" role="listbox">
        {isLoading && <p className="px-3 py-3 text-sm text-fg-3">Loading folders…</p>}
        {!isLoading && rows.length === 0 && <p className="px-3 py-3 text-sm text-fg-3">No matching folders</p>}
        {rows.map(({ folder, depth }) => {
          const disabled = !folder.selectable || folder.id === excludeFolderId;
          return (
            <button
              key={folder.id}
              type="button"
              disabled={disabled}
              onClick={() => onPick(folder)}
              className={cn(
                'flex w-full items-center gap-2 rounded-lg py-1.5 pr-2.5 text-left text-[0.8125rem] font-medium transition-colors',
                disabled ? 'cursor-default text-fg-3' : 'text-fg hover:bg-fill-hover',
              )}
              style={{ paddingLeft: 10 + depth * 14 }}
            >
              <MailboxIcon kind={folder.specialUse ?? 'folder'} className={cn('size-4 shrink-0', disabled ? 'text-fg-3' : 'text-fg-2')} />
              <span className="min-w-0 flex-1 truncate">{folderDisplayName(folder)}</span>
              {folder.id === excludeFolderId && <span className="text-[0.6875rem] text-fg-3">Current</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}
