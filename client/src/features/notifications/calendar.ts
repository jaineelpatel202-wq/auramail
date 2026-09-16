import { toast } from 'sonner';
import type { AppNotification, CalendarEventDraft, CreateCalendarEventResponse } from '@shared/types';
import { ApiError, errorMessage, post } from '@/lib/api';

/** window.open that still reports popup blocking ('noopener' in the features string always returns null). */
export function openExternal(url: string): Window | null {
  const win = window.open(url, '_blank');
  if (win) win.opener = null;
  return win;
}

/**
 * Adds an event to Google Calendar. When Google is connected the server creates it directly;
 * otherwise we open Google's pre-filled "new event" page (always works, no account link needed).
 */
export async function addToGoogleCalendar(event: CalendarEventDraft): Promise<void> {
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const res = await post<CreateCalendarEventResponse & { error?: string }>('/calendar/events', { provider: 'google', event, timeZone });
    if (res.created) {
      toast.success('Added to Google Calendar', {
        description: event.title,
        action: res.htmlLink ? { label: 'View', onClick: () => openExternal(res.htmlLink!) } : undefined,
      });
      return;
    }
    // Not connected (or direct creation failed → res.error): the pre-filled template always works.
    const win = openExternal(res.templateUrl);
    if (!win || res.error) {
      // Popup blocked (the API round-trip consumed the click's user activation) — hand the user a link instead.
      toast(res.error ? 'Couldn’t add it directly — finish in Google Calendar' : 'Open Google Calendar to save the event', {
        description: res.error ? `${event.title} · ${res.error}` : event.title,
        action: { label: 'Open', onClick: () => openExternal(res.templateUrl) },
      });
    }
  } catch (err) {
    toast.error('Couldn’t add to calendar', { description: errorMessage(err) });
  }
}

function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'event'
  );
}

/** Downloads an .ics file for any calendar app (Apple Calendar, Outlook, …). */
export async function downloadIcs(event: CalendarEventDraft): Promise<void> {
  try {
    const res = await fetch('/api/calendar/ics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-AuraMail': '1', Accept: 'text/calendar' },
      body: JSON.stringify({ event }),
      credentials: 'same-origin',
    });
    if (!res.ok) {
      let message = `${res.status} ${res.statusText}`;
      try {
        message = ((await res.json()) as { error?: string }).error ?? message;
      } catch {
        /* not JSON */
      }
      throw new ApiError(res.status, message);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob.type ? blob : new Blob([blob], { type: 'text/calendar' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug(event.title)}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch (err) {
    toast.error('Couldn’t create the .ics file', { description: errorMessage(err) });
  }
}

/** Where a notification should take the user. */
export function notificationUrl(n: Pick<AppNotification, 'threadId' | 'messageId' | 'type'>): string {
  if (n.threadId) {
    const params = new URLSearchParams({ thread: n.threadId });
    if (n.messageId) params.set('message', n.messageId);
    return `/mail/unified/inbox?${params.toString()}`;
  }
  if (n.type === 'send_failed') return '/mail/unified/drafts';
  if (n.type === 'system') return '/status';
  return '/mail/unified/inbox';
}

/** Human summary of an event's time, e.g. "Thu, Sep 17 · 14:00" or "Thu, Sep 17 · All day". */
export function eventWhen(event: CalendarEventDraft): string {
  const start = new Date(event.start);
  if (Number.isNaN(start.getTime())) return '';
  const day = start.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  if (event.allDay) return `${day} · All day`;
  return `${day} · ${start.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
}
