import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import { format, isSameDay, parseISO } from 'date-fns';
import { CalendarPlus, ChevronDown, Download, MapPin } from 'lucide-react';
import type { CalendarEventDraft, CreateCalendarEventResponse, MessageDetail } from '@shared/types';
import { Button, MenuItem, Popover } from '@/components/ui';
import { errorMessage, post } from '@/lib/api';
import { useSettings } from '@/lib/hooks';
import { qk } from '@/lib/queryKeys';
import { springs } from './motion';

function safeDate(iso: string): Date | null {
  try {
    const d = parseISO(iso);
    return Number.isNaN(d.getTime()) ? null : d;
  } catch {
    return null;
  }
}

export function formatEventWhen(ev: CalendarEventDraft): string {
  const start = safeDate(ev.start);
  const end = safeDate(ev.end);
  if (!start) return ev.start;
  if (ev.allDay) {
    if (end && !isSameDay(start, end) && end.getTime() - start.getTime() > 86_400_000) return `${format(start, 'EEE d MMM')} – ${format(new Date(end.getTime() - 1), 'EEE d MMM')} · All day`;
    return `${format(start, 'EEE d MMM')} · All day`;
  }
  if (end && isSameDay(start, end)) return `${format(start, 'EEE d MMM, HH:mm')} – ${format(end, 'HH:mm')}`;
  if (end) return `${format(start, 'EEE d MMM, HH:mm')} – ${format(end, 'EEE d MMM, HH:mm')}`;
  return format(start, 'EEE d MMM, HH:mm');
}

async function downloadIcs(event: CalendarEventDraft) {
  const res = await fetch('/api/calendar/ics', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-AuraMail': '1' },
    body: JSON.stringify({ event }),
    credentials: 'same-origin',
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${(event.title || 'event').replace(/[^\w\s-]+/g, '').trim() || 'event'}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** "Add to calendar" card when an event (date/time) is detected in the email. */
export function EventSuggestion({ message }: { message: MessageDetail }) {
  const { data: settings } = useSettings();
  const enabled = (settings?.notifications.calendarSuggestions ?? true) && !message.isOutgoing && !message.isSpam;
  const { data } = useQuery({
    queryKey: qk.aiEvent(message.id),
    queryFn: () => post<{ event: CalendarEventDraft | null }>('/ai/extract-event', { messageId: message.id }),
    enabled,
    staleTime: 30 * 60_000,
    retry: false,
  });
  const [busy, setBusy] = useState<'google' | 'microsoft' | 'ics' | null>(null);
  const event = data?.event;
  if (!enabled || !event) return null;

  const start = safeDate(event.start);
  const ev: CalendarEventDraft = { ...event, sourceMessageId: event.sourceMessageId ?? message.id };

  const add = async (provider: 'google' | 'microsoft') => {
    const label = provider === 'google' ? 'Google Calendar' : 'Outlook Calendar';
    setBusy(provider);
    try {
      const res = await post<CreateCalendarEventResponse>('/calendar/events', { provider, event: ev });
      if (res.created) {
        toast.success(`Added to ${label}`, {
          description: `${ev.title} · ${formatEventWhen(ev)}`,
          action: res.htmlLink ? { label: 'Open', onClick: () => window.open(res.htmlLink, '_blank', 'noopener,noreferrer') } : undefined,
        });
      } else {
        const win = window.open(res.templateUrl, '_blank');
        if (win) win.opener = null;
        else toast(`Finish adding in ${label}`, { action: { label: 'Open', onClick: () => window.open(res.templateUrl, '_blank', 'noopener,noreferrer') } });
      }
    } catch (err) {
      toast.error(`Couldn't add to ${label}`, { description: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const ics = async () => {
    setBusy('ics');
    try {
      await downloadIcs(ev);
    } catch (err) {
      toast.error("Couldn't create .ics file", { description: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={springs.snappy}
      className="flex flex-wrap items-center gap-3 rounded-[16px] border border-separator bg-glass-strong py-2.5 pr-2.5 pl-2.5"
    >
      <div className="flex w-11 shrink-0 flex-col overflow-hidden rounded-[10px] bg-paper text-center shadow-[0_0_0_1px_rgba(15,23,42,0.08),0_4px_10px_-4px_rgba(15,23,42,0.25)]" aria-hidden>
        <span className="bg-[#e5383b] py-px text-[0.5625rem] font-bold tracking-wider text-white uppercase">{start ? format(start, 'MMM') : 'Date'}</span>
        <span className="py-0.5 text-lg leading-6 font-semibold text-paper-fg">{start ? format(start, 'd') : '?'}</span>
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold text-fg">{ev.title || 'Event'}</div>
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-fg-2">
          <span className="truncate">{formatEventWhen(ev)}</span>
          {ev.location && (
            <>
              <span aria-hidden className="text-fg-3">·</span>
              <MapPin className="size-3 shrink-0 text-fg-3" />
              <span className="truncate">{ev.location}</span>
            </>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center">
        <Button size="sm" variant="primary" className="rounded-r-none" icon={<CalendarPlus className="size-3.5" />} loading={busy === 'google'} onClick={() => void add('google')}>
          Add to Google Calendar
        </Button>
        <Popover
          align="end"
          width={220}
          trigger={({ toggle, ref, open }) => (
            <Button ref={ref} size="sm" variant="primary" className="rounded-l-none border-l border-white/25 px-2" onClick={toggle} aria-expanded={open} aria-label="More calendar options">
              <ChevronDown className="size-3.5" />
            </Button>
          )}
        >
          {(close) => (
            <>
              <MenuItem
                icon={<CalendarPlus />}
                onClick={() => {
                  close();
                  void add('microsoft');
                }}
              >
                Outlook Calendar
              </MenuItem>
              <MenuItem
                icon={<Download />}
                onClick={() => {
                  close();
                  void ics();
                }}
              >
                Download .ics
              </MenuItem>
            </>
          )}
        </Popover>
      </div>
    </motion.div>
  );
}
