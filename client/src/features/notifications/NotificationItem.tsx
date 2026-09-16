import { useState, type ReactNode } from 'react';
import { CalendarDays, CalendarPlus, Download, Info, Mail, TriangleAlert } from 'lucide-react';
import type { AppNotification } from '@shared/types';
import { Spinner } from '@/components/ui';
import { cn, timeAgo } from '@/lib/utils';
import { addToGoogleCalendar, downloadIcs, eventWhen } from './calendar';

export const TYPE_META: Record<AppNotification['type'], { icon: ReactNode; label: string; tint: string }> = {
  new_mail: { icon: <Mail />, label: 'New email', tint: 'bg-accent-soft text-accent-text' },
  calendar: { icon: <CalendarDays />, label: 'Calendar', tint: 'bg-info/12 text-info' },
  system: { icon: <Info />, label: 'System', tint: 'bg-fill-active text-fg-2' },
  send_failed: { icon: <TriangleAlert />, label: 'Send failed', tint: 'bg-danger/12 text-danger' },
};

/** "Add to Google Calendar" + ".ics" buttons for a detected event. Stops click propagation so the row doesn't navigate. */
export function CalendarActions({ event, compact }: { event: NonNullable<AppNotification['event']>; compact?: boolean }) {
  const [busy, setBusy] = useState<'google' | 'ics' | null>(null);
  const run = (kind: 'google' | 'ics') => async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (busy) return;
    setBusy(kind);
    try {
      await (kind === 'google' ? addToGoogleCalendar(event) : downloadIcs(event));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', compact ? 'mt-2' : 'mt-2.5')} onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        onClick={run('google')}
        className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-accent px-2.5 text-xs font-semibold text-on-accent shadow-[0_1px_2px_rgba(0,0,0,0.12)] transition-[background,transform] hover:bg-accent-hover active:scale-[0.97]"
      >
        {busy === 'google' ? <Spinner size={13} className="text-on-accent" /> : <CalendarPlus className="size-3.5" />}
        Add to Google Calendar
      </button>
      <button
        type="button"
        onClick={run('ics')}
        title="Download an .ics file for Apple Calendar, Outlook and others"
        className="inline-flex h-7 items-center gap-1 rounded-lg border border-input-border bg-glass-strong px-2 text-xs font-semibold text-fg transition-[background,transform] hover:bg-fill-hover active:scale-[0.97]"
      >
        {busy === 'ics' ? <Spinner size={13} /> : <Download className="size-3.5" />}
        .ics
      </button>
    </div>
  );
}

export function NotificationItem({ n, accountColor, onOpen }: { n: AppNotification; accountColor?: string; onOpen: (n: AppNotification) => void }) {
  const meta = TYPE_META[n.type] ?? TYPE_META.system;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(n)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(n);
        }
      }}
      className={cn(
        'group relative flex w-full cursor-pointer gap-3 rounded-xl px-3 py-3 text-left outline-none transition-colors hover:bg-fill-hover focus-visible:bg-fill-hover',
        !n.isRead && 'bg-accent-soft/40',
      )}
    >
      <span className={cn('relative mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl [&_svg]:size-[18px]', meta.tint)}>
        {meta.icon}
        {accountColor && (
          <span className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-[var(--glass-strong)]" style={{ background: accountColor }} aria-hidden />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-baseline gap-2">
          <span className={cn('min-w-0 flex-1 truncate text-sm', n.isRead ? 'font-medium text-fg' : 'font-semibold text-fg')}>{n.title}</span>
          <span className="shrink-0 text-xs text-fg-3">{timeAgo(n.createdAt)}</span>
        </span>
        {n.body && <span className="mt-0.5 line-clamp-2 text-[0.8125rem] leading-snug text-fg-2">{n.body}</span>}
        {n.event && (
          <>
            <span className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-fg-2">
              <CalendarDays className="size-3.5 text-fg-3" />
              <span className="truncate">
                {n.event.title}
                {eventWhen(n.event) && ` · ${eventWhen(n.event)}`}
              </span>
            </span>
            <CalendarActions event={n.event} compact />
          </>
        )}
      </span>
      {!n.isRead && <span className="absolute left-[3px] top-[1.6rem] size-1.5 rounded-full bg-accent" aria-label="Unread" />}
    </div>
  );
}
