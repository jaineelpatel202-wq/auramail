import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { AppNotification } from '@shared/types';
import { post } from '@/lib/api';
import { useAccounts, useLocalStorage, useSettings } from '@/lib/hooks';
import { qk } from '@/lib/queryKeys';
import { useRealtimeEvent } from '@/lib/realtime';
import { notificationUrl } from './calendar';
import { NotificationToast } from './NotificationToast';
import { ensurePushSubscription, isPushActive, notificationsSupported, pushSupported, registerServiceWorker, usePushStatus, usePushStore } from './push';
import { PushPrompt } from './PushPrompt';
import { playChime } from './sound';

const PROMPT_DISMISSED_KEY = 'am-push-prompt-dismissed';

/** Only follow same-origin URLs coming from the service worker. */
function internalPath(url: string): string | null {
  try {
    const u = new URL(url, window.location.origin);
    return u.origin === window.location.origin ? `${u.pathname}${u.search}${u.hash}` : null;
  } catch {
    return null;
  }
}

let ensuredThisSession = false;

/**
 * Invisible glue for notifications: realtime toasts + chime + background browser notifications,
 * service-worker/push subscription, the one-time permission prompt, SW "open-url" messages,
 * and OAuth return toasts (?integration=…&status=…).
 */
export function NotificationsBridge() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data: settings } = useSettings();
  const { data: accounts } = useAccounts();
  const push = usePushStatus();
  const [dismissed, setDismissed] = useLocalStorage(PROMPT_DISMISSED_KEY, false);
  const [promptReady, setPromptReady] = useState(false);

  const prefs = settings?.notifications;
  const wantPush = !!(prefs?.enabled && prefs?.push);

  const openNotification = (n: AppNotification) => {
    if (!n.isRead) {
      void post(`/notifications/${encodeURIComponent(n.id)}/read`)
        .then(() => qc.invalidateQueries({ queryKey: qk.notifications }))
        .catch(() => undefined);
    }
    navigate(notificationUrl(n));
  };

  /* ── Realtime: a notification was created for this user ── */
  useRealtimeEvent('notification:new', ({ notification: n }) => {
    if (!n || prefs?.enabled === false) return;
    const accountColor = n.accountId ? accounts?.find((a) => a.id === n.accountId)?.color : undefined;

    toast.custom(
      (id) => (
        <NotificationToast
          n={n}
          accountColor={accountColor}
          onOpen={() => {
            toast.dismiss(id);
            openNotification(n);
          }}
          onDismiss={() => toast.dismiss(id)}
        />
      ),
      { id: `notification-${n.id}`, duration: n.event ? 12_000 : 7_000 },
    );

    const chime = !!prefs?.sound;
    if (chime) playChime();

    // No push subscription on this browser → show the system alert from the page (push shows it from the service worker).
    const inView = document.visibilityState === 'visible' && document.hasFocus();
    if ((!inView || prefs?.showWhileOpen !== false) && notificationsSupported() && Notification.permission === 'granted' && !isPushActive()) {
      try {
        const bn = new Notification(n.title, {
          body: prefs?.showPreview === false ? undefined : n.body,
          tag: n.id,
          icon: '/icon.svg',
          silent: chime,
        });
        bn.onclick = () => {
          window.focus();
          openNotification(n);
          bn.close();
        };
      } catch {
        /* some platforms (Android Chrome) only allow SW notifications */
      }
    }
  });

  /* ── Service worker + push subscription ── */
  useEffect(() => {
    if (!wantPush || !pushSupported()) return;
    let cancelled = false;
    void (async () => {
      await registerServiceWorker();
      if (Notification.permission === 'granted' && !ensuredThisSession) {
        ensuredThisSession = true;
        try {
          await ensurePushSubscription();
        } catch (err) {
          ensuredThisSession = false;
          console.warn('[push] could not ensure subscription', err);
        }
      }
      if (!cancelled) await usePushStore.getState().refresh();
    })();
    return () => {
      cancelled = true;
    };
  }, [wantPush]);

  // Let the page settle before asking for anything.
  useEffect(() => {
    const t = setTimeout(() => setPromptReady(true), 2500);
    return () => clearTimeout(t);
  }, []);

  /* ── Service worker → page messages (notification clicks) ──
   * The SW posts {type:'open-url', url, notificationId} with a MessageChannel port; we must ack on ports[0]
   * within ~1.2s or the SW falls back to a full navigation. */
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onMessage = (e: MessageEvent) => {
      const data = e.data as { type?: unknown; url?: unknown; notificationId?: unknown } | null;
      if (data?.type !== 'open-url' || typeof data.url !== 'string') return;
      const path = internalPath(data.url);
      e.ports?.[0]?.postMessage({ ok: !!path });
      if (!path) return;
      window.focus();
      navigate(path);
      if (typeof data.notificationId === 'string' && data.notificationId) {
        void post(`/notifications/${encodeURIComponent(data.notificationId)}/read`).catch(() => undefined);
      }
      void qc.invalidateQueries({ queryKey: qk.notifications });
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [navigate, qc]);

  // OAuth return (?integration=…) is handled by the settings modal, which also reopens Calendar & cloud.

  const showPrompt = promptReady && wantPush && push.supported && push.checked && push.permission === 'default' && !dismissed;

  const enable = async () => {
    const ok = await push.enable();
    if (ok) {
      toast.success('Notifications are on', { description: 'You’ll hear from AuraMail the moment new mail arrives.' });
    } else if (usePushStore.getState().permission === 'denied') {
      toast.error('Notifications were blocked', { description: 'You can allow them later in your browser’s site settings.' });
      setDismissed(true);
    }
  };

  return <PushPrompt open={showPrompt} busy={push.busy} error={push.permission === 'default' ? push.error : null} onEnable={enable} onDismiss={() => setDismissed(true)} />;
}
