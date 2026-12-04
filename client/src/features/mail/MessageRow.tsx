import { memo, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { motion } from 'motion/react';
import { AlarmClock, Archive, ArrowDown, CalendarClock, Check, CornerDownRight, Flag, Lock, Mail, MailOpen, Paperclip, Pin, Reply, ShieldAlert, Trash2 } from 'lucide-react';
import type { Account, MailCategory } from '@shared/types';
import { Avatar, Badge, type BadgeTone } from '@/components/ui';
import { CATEGORY_META, cn, displayName, formatListDate } from '@/lib/utils';
import { Highlight } from './Highlight';
import { LabelChips, useLabelMap } from './labels';
import type { ListItem } from './mailApi';
import { springs } from './motion';

export type QuickAction = 'archive' | 'trash' | 'toggleRead' | 'toggleFlag' | 'togglePin';

export interface MessageRowProps {
  item: ListItem;
  /** Open in the reading pane */
  selected: boolean;
  checked: boolean;
  /** Any row is checked → checkboxes visible everywhere */
  selectionMode: boolean;
  /** Show the avatar ⇄ checkbox affordance (default true) */
  selectable?: boolean;
  /** Unified views: show the account color dot */
  account?: Account;
  showAccount: boolean;
  /** Sent / Drafts: identify rows by recipients */
  recipientMode: boolean;
  showCategory: boolean;
  showFollowUp: boolean;
  highlight?: string[];
  justArrived?: boolean;
  /** Unique per list so selection highlights don't jump between lists */
  layoutScope: string;
  onOpen: (item: ListItem, e: MouseEvent) => void;
  onCheck: (item: ListItem, e: MouseEvent) => void;
  onQuickAction?: (item: ListItem, action: QuickAction) => void;
  /** Right-click: the menu opens at the pointer. */
  onContextMenu?: (item: ListItem, at: { x: number; y: number }) => void;
  /** Drag onto a folder to move (mouse only) */
  onDragStart?: (item: ListItem, e: React.DragEvent) => void;
  onDragEnd?: () => void;
}

function shortWhen(at: number) {
  const d = new Date(at);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  return sameDay
    ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
}

function recipients(item: ListItem) {
  const to = item.latest.to.length ? item.latest.to : item.latest.cc;
  if (!to.length) return 'No recipients';
  const names = to.map((a) => displayName(a).split(/[\s@]/)[0] || a.address);
  return names.length > 2 ? `${names.slice(0, 2).join(', ')} +${names.length - 2}` : names.join(', ');
}

function MessageRowImpl({
  item,
  selected,
  checked,
  selectionMode,
  selectable = true,
  account,
  showAccount,
  recipientMode,
  showCategory,
  showFollowUp,
  highlight,
  justArrived,
  layoutScope,
  onOpen,
  onCheck,
  onQuickAction,
  onContextMenu,
  onDragStart,
  onDragEnd,
}: MessageRowProps) {
  const m = item.latest;
  const unread = item.unreadCount > 0;
  const toMode = recipientMode || (m.isOutgoing && !item.threaded);
  const who = toMode ? `To: ${recipients(item)}` : displayName(m.from) || '(unknown sender)';
  const avatarAddr = toMode ? (m.to[0] ?? m.from) : m.from;
  const category = m.category as MailCategory;
  const catMeta = CATEGORY_META[category];
  const showCat = showCategory && category !== 'primary' && !!catMeta;
  const labels = useLabelMap();
  const hasLabels = item.labelIds.some((id) => labels.has(id));
  const state = item.state;
  const overdue = !!state?.dueAt && state.dueAt < Date.now() && item.flagged;
  const tags = (showFollowUp && item.isFollowUp) || item.hasOutgoing || showCat || m.isSpam || hasLabels || !!state?.snoozedUntil || (!!state?.dueAt && item.flagged);

  /*
   * Drag a conversation sideways to deal with it.
   *
   * Left archives, right moves to Trash — the same two the hover buttons offer, reachable without aiming at a
   * 26-pixel target. It commits past a third of the row's width, springs back below that, and only starts once
   * the pointer has moved further sideways than down, so it never steals a vertical scroll.
   */
  const [drag, setDrag] = useState(0);
  const dragFrom = useRef<{ x: number; y: number; axis: 'none' | 'x' | 'y' } | null>(null);
  const COMMIT = 96;

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!onQuickAction || e.pointerType === 'mouse') return; // trackpads and mice have the hover buttons
    dragFrom.current = { x: e.clientX, y: e.clientY, axis: 'none' };
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const from = dragFrom.current;
    if (!from) return;
    const dx = e.clientX - from.x;
    const dy = e.clientY - from.y;
    if (from.axis === 'none') {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      from.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    }
    if (from.axis !== 'x') return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    setDrag(Math.max(-160, Math.min(160, dx)));
  };
  const endDrag = () => {
    const d = drag;
    dragFrom.current = null;
    setDrag(0);
    if (!onQuickAction) return;
    if (d <= -COMMIT) onQuickAction(item, 'archive');
    else if (d >= COMMIT) onQuickAction(item, 'trash');
  };

  return (
    <div
      role="option"
      aria-selected={selected}
      data-row-key={item.key}
      draggable={!!onDragStart}
      onDragStart={onDragStart ? (e) => onDragStart(item, e) : undefined}
      onDragEnd={onDragEnd}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      style={drag ? { transform: `translateX(${drag}px)`, transition: 'none' } : undefined}
      onClick={(e) => onOpen(item, e)}
      onContextMenu={
        onContextMenu
          ? (e) => {
              e.preventDefault();
              onContextMenu(item, { x: e.clientX, y: e.clientY });
            }
          : undefined
      }
      className="group relative mx-2 flex cursor-default select-none gap-3 rounded-[16px] pr-3 pl-4 row-py"
    >
      {/* backgrounds */}
      {selected ? (
        <motion.div layoutId={`${layoutScope}-row-selected`} transition={springs.layout} className="absolute inset-0 rounded-[16px] bg-accent-soft shadow-[inset_0_0_0_1px_var(--accent-soft)]" />
      ) : checked ? (
        <div className="absolute inset-0 rounded-[16px] bg-fill-active" />
      ) : (
        <>
          {/*
            Unread rows need to be obvious at a glance, so they carry three signals that survive any accent colour
            and either theme: an accent wash, a hairline ring, and a solid rail down the leading edge. A wash alone
            was too faint to see, especially in light mode.
          */}
          {unread && (
            <div className="absolute inset-0 overflow-hidden rounded-[16px] bg-[color-mix(in_srgb,var(--accent)_14%,transparent)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--accent)_28%,transparent)] dark:bg-[color-mix(in_srgb,var(--accent)_24%,transparent)]">
              <span className="absolute inset-y-0 left-0 w-[3px] bg-accent" />
            </div>
          )}
          <div className="absolute inset-0 rounded-[16px] bg-fill-hover opacity-0 transition-opacity duration-150 group-hover:opacity-100" />
        </>
      )}
      {justArrived && (
        <motion.div
          className="pointer-events-none absolute inset-0 rounded-[16px] shadow-[inset_0_0_0_1.5px_var(--accent)]"
          initial={{ opacity: 1 }}
          animate={{ opacity: 0 }}
          transition={{ duration: 2.4, ease: 'easeOut', delay: 0.6 }}
        />
      )}

      {/* avatar ⇄ checkbox */}
      {selectable ? (
        <button
          type="button"
          role="checkbox"
          aria-checked={checked}
          aria-label={checked ? 'Deselect' : 'Select'}
          onClick={(e) => {
            e.stopPropagation();
            onCheck(item, e);
          }}
          className="relative mt-0.5 size-[38px] shrink-0 rounded-full focus-visible:outline-offset-1"
        >
          <span className={cn('absolute inset-0 transition-[opacity,transform] duration-150', checked || selectionMode ? 'scale-75 opacity-0' : 'group-hover:scale-75 group-hover:opacity-0')}>
            <Avatar name={avatarAddr?.name} email={avatarAddr?.address} size={38} />
          </span>
          <span
            className={cn(
              'absolute inset-[5px] flex items-center justify-center rounded-full border-[1.5px] transition-[opacity,transform,background,border-color] duration-150',
              checked ? 'border-accent bg-accent text-on-accent' : 'border-input-border bg-input text-transparent',
              checked || selectionMode ? 'scale-100 opacity-100' : 'scale-90 opacity-0 group-hover:scale-100 group-hover:opacity-100',
            )}
          >
            <Check className="size-3.5" strokeWidth={3} />
          </span>
        </button>
      ) : (
        <span className="relative mt-0.5 size-[38px] shrink-0">
          <Avatar name={avatarAddr?.name} email={avatarAddr?.address} size={38} />
        </span>
      )}

      <div className="relative min-w-0 flex-1">
        {/* line 1: sender · meta */}
        <div className="flex items-center gap-2">
          <span className={cn('min-w-0 truncate text-[0.9375rem] leading-6', unread ? 'font-bold text-fg' : 'font-medium text-fg-2')}>
            <Highlight text={who} terms={highlight} />
          </span>
          {item.messageCount > 1 && (
            <span className="shrink-0 rounded-md bg-fill-active px-1.5 text-[0.6875rem] font-semibold leading-[1.1rem] text-fg-2 tabular-nums" title={`${item.messageCount} messages in this conversation`}>
              {item.messageCount}
            </span>
          )}
          <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-1 transition-opacity duration-150 group-hover:opacity-0">
            {state?.pinned && <Pin className="size-3.5 fill-current text-accent-text" strokeWidth={2} aria-label="Pinned" />}
            {m.importance === 'high' && (
              <span className="text-[0.8125rem] leading-none font-black text-danger" title="High importance" aria-label="High importance">
                !
              </span>
            )}
            {m.importance === 'low' && <ArrowDown className="size-3.5 text-fg-3" strokeWidth={2.2} aria-label="Low importance" />}
            {m.isEncrypted && <Lock className="size-3.5 text-fg-3" strokeWidth={2} aria-label="Encrypted" />}
            {item.hasAttachments && <Paperclip className="size-3.5 text-fg-3" strokeWidth={2} aria-label="Has attachments" />}
            {item.flagged && <Flag className="size-3.5 fill-current text-warning" strokeWidth={2} aria-label="Flagged" />}
            {showAccount && account && <span className="size-2 rounded-full" style={{ background: account.color }} title={account.email} />}
            <time className={cn('text-xs tabular-nums', unread ? 'font-semibold text-accent-text' : 'text-fg-3')} dateTime={new Date(item.date).toISOString()}>
              {formatListDate(item.date)}
            </time>
          </span>
        </div>

        {/* line 2: subject */}
        <div className={cn('truncate text-sm leading-5', unread ? 'font-semibold text-fg' : 'font-normal text-fg-2')}>
          <Highlight text={m.subject || '(no subject)'} terms={highlight} />
        </div>

        {/* line 3: snippet */}
        <p className="mt-0.5 line-clamp-2 text-[0.8125rem] leading-[1.15rem] text-fg-2 break-words">
          {m.snippet ? <Highlight text={m.snippet} terms={highlight} /> : <span className="text-fg-3">No preview</span>}
        </p>

        {/* line 4: tags */}
        {tags && (
          <div className="mt-1.5 flex flex-wrap items-center gap-1">
            {m.isSpam && (
              <Badge tone="danger" icon={<ShieldAlert />}>
                Spam
              </Badge>
            )}
            {showFollowUp && item.isFollowUp && (
              <Badge tone="accent" icon={<CornerDownRight />}>
                Follow-up
              </Badge>
            )}
            {item.hasOutgoing && !toMode && (
              <Badge tone="neutral" icon={<Reply />}>
                Replied
              </Badge>
            )}
            {state?.snoozedUntil && (
              <Badge tone="accent" icon={<AlarmClock />}>
                Snoozed until {shortWhen(state.snoozedUntil)}
              </Badge>
            )}
            {state?.dueAt && item.flagged && (
              <Badge tone={overdue ? 'danger' : 'warning'} icon={<CalendarClock />}>
                {overdue ? 'Overdue' : 'Due'} {shortWhen(state.dueAt)}
              </Badge>
            )}
            {showCat && <Badge tone={catMeta.tone as BadgeTone}>{catMeta.label}</Badge>}
            {hasLabels && <LabelChips ids={item.labelIds} labels={labels} />}
          </div>
        )}
      </div>

      {/* hover quick actions */}
      {onQuickAction && (
        <div
          className="glass-strong absolute top-[calc(var(--row-py)-4px)] right-3 flex items-center gap-0.5 rounded-xl p-0.5 opacity-0 transition-[opacity,transform] duration-150 pointer-events-none translate-y-0.5 group-hover:pointer-events-auto group-hover:translate-y-0 group-hover:opacity-100"
          onClick={(e) => e.stopPropagation()}
        >
          <QuickButton label="Archive (E)" onClick={() => onQuickAction(item, 'archive')}>
            <Archive />
          </QuickButton>
          <QuickButton label="Delete (#)" danger onClick={() => onQuickAction(item, 'trash')}>
            <Trash2 />
          </QuickButton>
          <QuickButton label={unread ? 'Mark as read (U)' : 'Mark as unread (U)'} onClick={() => onQuickAction(item, 'toggleRead')}>
            {unread ? <MailOpen /> : <Mail />}
          </QuickButton>
          <QuickButton label={item.flagged ? 'Unflag (S)' : 'Flag (S)'} active={item.flagged} onClick={() => onQuickAction(item, 'toggleFlag')}>
            <Flag className={item.flagged ? 'fill-current' : undefined} />
          </QuickButton>
          <QuickButton label={state?.pinned ? 'Unpin' : 'Pin to top'} active={state?.pinned} onClick={() => onQuickAction(item, 'togglePin')}>
            <Pin className={state?.pinned ? 'fill-current' : undefined} />
          </QuickButton>
        </div>
      )}
    </div>
  );
}

function QuickButton({ label, onClick, children, danger, active }: { label: string; onClick: () => void; children: React.ReactNode; danger?: boolean; active?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        'inline-flex size-7 items-center justify-center rounded-[9px] transition-colors [&_svg]:size-[15px]',
        danger ? 'text-fg-2 hover:bg-danger/10 hover:text-danger' : active ? 'text-warning hover:bg-fill-hover' : 'text-fg-2 hover:bg-fill-hover hover:text-fg',
      )}
    >
      {children}
    </button>
  );
}

export const MessageRow = memo(MessageRowImpl);

export function MessageRowSkeleton() {
  return (
    <div className="mx-2 flex gap-3 rounded-[16px] pr-3 pl-4 row-py" aria-hidden>
      <div className="mt-0.5 size-[38px] shrink-0 animate-pulse rounded-full bg-fill-active" />
      <div className="flex min-w-0 flex-1 flex-col gap-2 pt-1">
        <div className="flex items-center gap-2">
          <div className="h-3.5 w-2/5 animate-pulse rounded bg-fill-active" />
          <div className="ml-auto h-3 w-10 animate-pulse rounded bg-fill-active" />
        </div>
        <div className="h-3 w-3/4 animate-pulse rounded bg-fill-active" />
        <div className="h-3 w-full animate-pulse rounded bg-fill" />
        <div className="h-3 w-2/3 animate-pulse rounded bg-fill" />
      </div>
    </div>
  );
}
