import { useEffect, useRef, useState } from 'react';
import type { AccountStatus, RealtimeEvent } from '@shared/types';
import { queryClient } from './queryClient';
import { qk } from './queryKeys';
import { applyAppearance } from './theme';

type Listener = (event: RealtimeEvent) => void;
const listeners = new Set<Listener>();
let source: EventSource | null = null;
let connected = false;
const connectionListeners = new Set<(c: boolean) => void>();

function setConnected(c: boolean) {
  connected = c;
  connectionListeners.forEach((l) => l(c));
}

/**
 * Mail events arrive in bursts while a mailbox syncs — several a second. Each one used to refetch the open list,
 * the folder tree and the labels at once, and to cancel the copies of those requests still in flight from the
 * event before. Cancelling in the browser does not stop the server, so a sync could keep three or four folder
 * trees being built at the same time (measured on the hosted site: 1.1–1.9 s each), and the list for the folder
 * the person had just clicked waited behind them. Now the first event of a burst is acted on at once, the rest
 * are gathered into one refresh at the end of the window, and a refresh already on its way is left to finish.
 */
const MAIL_BURST_MS = 1500;
let mailBurstTimer: ReturnType<typeof setTimeout> | undefined;
let mailBurstPending: { contacts: boolean } | null = null;

function refreshMail(contacts: boolean) {
  const opts = { cancelRefetch: false } as const;
  void queryClient.invalidateQueries({ queryKey: qk.messagesAll }, opts);
  void queryClient.invalidateQueries({ queryKey: qk.folders }, opts);
  void queryClient.invalidateQueries({ queryKey: qk.threadAll }, opts);
  void queryClient.invalidateQueries({ queryKey: qk.dashboardAll }, opts);
  void queryClient.invalidateQueries({ queryKey: qk.labels }, opts);
  if (contacts) void queryClient.invalidateQueries({ queryKey: qk.contactsAll }, opts);
}

function onMailEvent(contacts: boolean) {
  if (!mailBurstTimer) {
    refreshMail(contacts);
    mailBurstTimer = setTimeout(function flush() {
      if (mailBurstPending) {
        const { contacts: c } = mailBurstPending;
        mailBurstPending = null;
        refreshMail(c);
        mailBurstTimer = setTimeout(flush, MAIL_BURST_MS);
      } else mailBurstTimer = undefined;
    }, MAIL_BURST_MS);
    return;
  }
  mailBurstPending = { contacts: contacts || !!mailBurstPending?.contacts };
}

/** Global cache invalidation for every realtime event. Feature code adds behaviour via useRealtimeEvent. */
function handle(event: RealtimeEvent) {
  switch (event.type) {
    case 'mail:new':
    case 'mail:updated':
      onMailEvent(event.type === 'mail:new');
      break;
    case 'labels:updated':
      queryClient.invalidateQueries({ queryKey: qk.labels });
      break;
    case 'folders:updated':
      queryClient.invalidateQueries({ queryKey: qk.folders });
      break;
    case 'accounts:updated':
      queryClient.invalidateQueries({ queryKey: qk.accounts });
      queryClient.invalidateQueries({ queryKey: qk.folders });
      queryClient.invalidateQueries({ queryKey: qk.status });
      break;
    case 'status:updated':
      queryClient.setQueryData<AccountStatus[]>(qk.status, (prev) => {
        if (!prev) return prev;
        const i = prev.findIndex((s) => s.accountId === event.status.accountId);
        if (i === -1) return [...prev, event.status];
        const next = prev.slice();
        next[i] = event.status;
        return next;
      });
      break;
    case 'outbox:updated':
      queryClient.invalidateQueries({ queryKey: qk.outbox });
      if (event.item.status === 'sent') {
        queryClient.invalidateQueries({ queryKey: qk.messagesAll });
        queryClient.invalidateQueries({ queryKey: qk.threadAll });
      }
      break;
    case 'notification:new':
      queryClient.invalidateQueries({ queryKey: qk.notifications });
      break;
    case 'settings:updated':
      queryClient.setQueryData(qk.settings, event.settings);
      applyAppearance(event.settings.appearance);
      break;
  }
  listeners.forEach((l) => {
    try {
      l(event);
    } catch (err) {
      console.error('[realtime] listener failed', err);
    }
  });
}

export function connectRealtime() {
  if (source) return;
  source = new EventSource('/api/events', { withCredentials: true });
  source.onopen = () => setConnected(true);
  source.onerror = () => setConnected(false);
  source.onmessage = (msg) => {
    try {
      handle(JSON.parse(msg.data) as RealtimeEvent);
    } catch (err) {
      console.error('[realtime] bad event', err);
    }
  };
}

export function disconnectRealtime() {
  source?.close();
  source = null;
  setConnected(false);
}

/** Subscribe to realtime events inside a component. The latest handler is always used. */
export function useRealtimeEvent<T extends RealtimeEvent['type']>(type: T | T[], handler: (event: Extract<RealtimeEvent, { type: T }>) => void) {
  const ref = useRef(handler);
  ref.current = handler;
  const types = Array.isArray(type) ? type : [type];
  const key = types.join(',');
  useEffect(() => {
    const l: Listener = (e) => {
      if ((types as string[]).includes(e.type)) ref.current(e as Extract<RealtimeEvent, { type: T }>);
    };
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

export function useRealtimeConnected(): boolean {
  const [c, setC] = useState(connected);
  useEffect(() => {
    connectionListeners.add(setC);
    return () => {
      connectionListeners.delete(setC);
    };
  }, []);
  return c;
}
