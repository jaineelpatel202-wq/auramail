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

/** Global cache invalidation for every realtime event. Feature code adds behaviour via useRealtimeEvent. */
function handle(event: RealtimeEvent) {
  switch (event.type) {
    case 'mail:new':
    case 'mail:updated':
      queryClient.invalidateQueries({ queryKey: qk.messagesAll });
      queryClient.invalidateQueries({ queryKey: qk.folders });
      queryClient.invalidateQueries({ queryKey: qk.threadAll });
      queryClient.invalidateQueries({ queryKey: qk.dashboardAll });
      queryClient.invalidateQueries({ queryKey: qk.labels });
      if (event.type === 'mail:new') queryClient.invalidateQueries({ queryKey: qk.contactsAll });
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
