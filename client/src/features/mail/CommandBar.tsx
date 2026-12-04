import { Archive, CornerUpLeft, CornerUpRight, Flag, FolderInput, MailOpen, ReplyAll, ShieldAlert, Tag, Trash2 } from 'lucide-react';
import { Button, IconButton, Popover } from '@/components/ui';
import { FolderPickerList } from './FolderPicker';
import { LabelPicker } from './labels';
import type { ListItem, RemoveAction } from './mailApi';
import { OrganizeControls } from '@/features/organize/OrganizeControls';

/**
 * The actions for the mail in front of you, always in the same place.
 *
 * They existed already — on hover over a row, in a bar that appeared once you ticked something, in the
 * conversation's own header. All of which means the answer to "how do I archive this" depended on where your
 * pointer was. Outlook has put these across the top for twenty years, and the value is not the icons but that
 * they never move: you learn the position once.
 *
 * It acts on the ticked conversations when there are any, otherwise on the one you have open, and greys out
 * when there is neither rather than disappearing — a toolbar that comes and goes cannot be learned.
 */
export function CommandBar({
  targets,
  deleteAction,
  inJunk,
  singleAccount,
  onReply,
  onToggleRead,
  onToggleFlag,
  onRemove,
  onMove,
  onLabel,
  selection,
}: {
  targets: ListItem[];
  deleteAction: RemoveAction;
  inJunk: boolean;
  singleAccount: boolean;
  onReply?: (mode: 'reply' | 'replyAll' | 'forward') => void;
  onToggleRead: (items: ListItem[]) => void;
  onToggleFlag: (items: ListItem[]) => void;
  onRemove: (items: ListItem[], action: RemoveAction) => void;
  onMove: (items: ListItem[], folderId: string) => void;
  onLabel: (items: ListItem[], labelId: string, add: boolean) => void;
  /** Present only while something is ticked, so the bar does not grow a dead control the rest of the time. */
  selection?: { count: number; total: number; allChecked: boolean; onCheckAll: (all: boolean) => void; onClear: () => void };
}) {
  const none = targets.length === 0;
  const unread = targets.some((t) => t.unreadCount > 0);
  const flagged = targets.length > 0 && targets.every((t) => t.flagged);
  const n = targets.length > 1 ? ` (${targets.length})` : '';
  const only = targets.length === 1 && !!onReply;
  // A label is ticked when every selected conversation carries it, and half-ticked when only some do.
  const labelCounts = new Map<string, number>();
  for (const t of targets) for (const id of new Set(t.labelIds)) labelCounts.set(id, (labelCounts.get(id) ?? 0) + 1);
  const appliedLabels = new Set([...labelCounts].filter(([, c]) => c === targets.length).map(([id]) => id));
  const partialLabels = new Set([...labelCounts].filter(([, c]) => c > 0 && c < targets.length).map(([id]) => id));

  return (
    <div className="flex h-11 shrink-0 items-center gap-0.5 overflow-x-auto px-2 [scrollbar-width:none]" role="toolbar" aria-label="Mail actions">
      <IconButton label="Reply" size="sm" disabled={!only} onClick={() => onReply?.('reply')}>
        <CornerUpLeft />
      </IconButton>
      <IconButton label="Reply all" size="sm" disabled={!only} onClick={() => onReply?.('replyAll')}>
        <ReplyAll />
      </IconButton>
      <IconButton label="Forward" size="sm" disabled={!only} onClick={() => onReply?.('forward')}>
        <CornerUpRight />
      </IconButton>

      <span className="mx-1.5 h-5 w-px bg-line" />

      <IconButton label={`Archive${n}`} size="sm" disabled={none} onClick={() => onRemove(targets, 'archive')}>
        <Archive />
      </IconButton>
      <IconButton
        label={deleteAction === 'delete' ? `Delete for ever${n}` : `Move to Trash${n}`}
        size="sm"
        disabled={none}
        onClick={() => onRemove(targets, deleteAction)}
      >
        <Trash2 />
      </IconButton>
      <Popover
        align="start"
        width={300}
        trigger={({ toggle, ref, open }) => (
          <IconButton
            ref={ref}
            label={singleAccount ? `Move to folder${n}` : 'Move (select mail from one account)'}
            size="sm"
            onClick={toggle}
            active={open}
            disabled={none || !singleAccount}
          >
            <FolderInput />
          </IconButton>
        )}
      >
        {(close) => (
          <FolderPickerList
            accountId={targets[0]?.latest.accountId ?? null}
            excludeFolderId={targets[0]?.latest.folderId}
            onPick={(f) => {
              close();
              onMove(targets, f.id);
            }}
          />
        )}
      </Popover>

      <span className="mx-1.5 h-5 w-px bg-line" />

      <IconButton label={unread ? `Mark as read${n}` : `Mark as unread${n}`} size="sm" disabled={none} onClick={() => onToggleRead(targets)}>
        <MailOpen />
      </IconButton>
      <IconButton label={flagged ? `Remove flag${n}` : `Flag${n}`} size="sm" disabled={none} active={flagged} onClick={() => onToggleFlag(targets)}>
        <Flag />
      </IconButton>
      <Popover
        width={260}
        align="start"
        trigger={({ toggle, ref, open }) => (
          <IconButton ref={ref} label={`Label${n}`} size="sm" onClick={toggle} active={open} disabled={none} data-label-button>
            <Tag />
          </IconButton>
        )}
      >
        <LabelPicker applied={appliedLabels} partial={partialLabels} onToggle={(label, add) => onLabel(targets, label.id, add)} />
      </Popover>
      <IconButton
        label={inJunk ? `Not junk${n}` : `Mark as junk${n}`}
        size="sm"
        disabled={none}
        onClick={() => onRemove(targets, inJunk ? 'not_spam' : 'spam')}
      >
        <ShieldAlert />
      </IconButton>

      <span className="mx-1.5 h-5 w-px bg-line" />
      <OrganizeControls targets={targets} />

      {selection && selection.count > 0 && (
        <div className="ml-auto flex items-center gap-2 pr-1">
          <span className="text-xs font-medium text-fg-2 tabular-nums">{selection.count} selected</span>
          <Button size="sm" variant="ghost" onClick={() => selection.onCheckAll(!selection.allChecked)}>
            {selection.allChecked ? 'Select none' : `Select all ${selection.total}`}
          </Button>
          <Button size="sm" variant="ghost" onClick={selection.onClear}>
            Clear
          </Button>
        </div>
      )}
    </div>
  );
}
