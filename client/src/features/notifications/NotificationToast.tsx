import { X } from 'lucide-react';
import type { AppNotification } from '@shared/types';
import { cn } from '@/lib/utils';
import { CalendarActions, TYPE_META } from './NotificationItem';

/**
 * Rich banner rendered through sonner's toast.custom — Apple-style: icon, title, two-line body, actions.
 * The glass material comes from the global <Toaster> toast class (applied to custom toasts too), so this stays transparent.
 */
export function NotificationToast({ n, accountColor, onOpen, onDismiss }: { n: AppNotification; accountColor?: string; onOpen: () => void; onDismiss: () => void }) {
  const meta = TYPE_META[n.type] ?? TYPE_META.system;
  return (
    <div className="flex w-[356px] max-w-full gap-3 p-3.5 pr-3 font-sans" role="status" aria-live="polite">
      <span className={cn('relative mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-xl [&_svg]:size-5', meta.tint)}>
        {meta.icon}
        {accountColor && <span className="absolute -bottom-0.5 -right-0.5 size-3 rounded-full border-2 border-[var(--glass-strong)]" style={{ background: accountColor }} aria-hidden />}
      </span>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-start gap-2">
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-[0.6875rem] font-semibold uppercase tracking-wide text-fg-3">{meta.label}</span>
            <span className="truncate text-sm font-semibold text-fg">{n.title}</span>
          </div>
          <button type="button" onClick={onDismiss} aria-label="Dismiss" className="-mr-1 -mt-1 flex size-7 shrink-0 items-center justify-center rounded-lg text-fg-2 transition-colors hover:bg-fill-hover hover:text-fg">
            <X className="size-4" />
          </button>
        </div>
        {n.body && <p className="mt-0.5 line-clamp-2 text-[0.8125rem] leading-snug text-fg-2">{n.body}</p>}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onOpen}
            className="mt-2.5 inline-flex h-7 items-center rounded-lg border border-input-border bg-glass-strong px-3 text-xs font-semibold text-fg transition-[background,transform] hover:bg-fill-hover active:scale-[0.97]"
          >
            Open
          </button>
          {n.event && <CalendarActions event={n.event} />}
        </div>
      </div>
    </div>
  );
}
