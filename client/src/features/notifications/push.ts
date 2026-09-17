/**
 * Web Push + service worker helpers (Agent F).
 *
 * Public API (Agent G's settings page may import these):
 *
 *   const push = usePushStatus();
 *   push.supported     boolean — browser supports SW + PushManager + Notification in a secure context
 *   push.permission    'default' | 'granted' | 'denied' | 'unsupported'
 *   push.subscribed    boolean — THIS browser currently holds a push subscription
 *   push.busy          boolean — an enable/disable/test call is running
 *   push.error         string | null — last human-readable error
 *   push.enable()      Promise<boolean> — asks permission if needed, registers /sw.js, subscribes and POSTs /api/push/subscribe
 *   push.disable()     Promise<void>    — POSTs /api/push/unsubscribe and removes this browser's subscription
 *   push.test()        Promise<{ ok: boolean; sent: number }> — POST /api/push/test
 *   push.refresh()     Promise<void>    — re-reads permission + subscription state
 *
 * Note: enable/disable only affect this browser. The account-level switch is settings.notifications.push.
 */
import { useEffect } from 'react';
import { create } from 'zustand';
import { errorMessage, get, post } from '@/lib/api';

export type PushPermission = NotificationPermission | 'unsupported';

export function notificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    notificationsSupported()
  );
}

export function currentPermission(): PushPermission {
  return notificationsSupported() ? Notification.permission : 'unsupported';
}

/** VAPID keys are URL-safe base64; PushManager wants raw bytes. */
export function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const normalized = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(normalized);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

let registration: Promise<ServiceWorkerRegistration | null> | null = null;

/** Registers /sw.js once per page load and resolves when it is active. */
export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return Promise.resolve(null);
  if (!registration) {
    registration = navigator.serviceWorker
      .register('/sw.js')
      .then(() => navigator.serviceWorker.ready)
      .catch((err) => {
        console.warn('[push] service worker registration failed', err);
        registration = null;
        return null;
      });
  }
  return registration;
}

async function existingRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  return (await navigator.serviceWorker.getRegistration('/').catch(() => undefined)) ?? null;
}

let publicKey: Promise<string> | null = null;
function vapidPublicKey(): Promise<string> {
  if (!publicKey) {
    publicKey = get<{ publicKey: string }>('/push/public-key')
      .then((r) => r.publicKey)
      .catch((err) => {
        publicKey = null;
        throw err;
      });
  }
  return publicKey;
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return false;
  const av = new Uint8Array(a);
  if (av.length !== b.length) return false;
  for (let i = 0; i < av.length; i++) if (av[i] !== b[i]) return false;
  return true;
}

/**
 * Idempotent: makes sure this browser has a push subscription for the server's current VAPID key
 * and that the server knows about it. Requires permission === 'granted'.
 */
export async function ensurePushSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported() || Notification.permission !== 'granted') return null;
  const reg = await registerServiceWorker();
  if (!reg) return null;
  const key = urlBase64ToUint8Array(await vapidPublicKey());
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe().catch(() => false);
    sub = null;
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await post('/push/subscribe', { subscription: sub.toJSON() });
  return sub;
}

interface PushState {
  supported: boolean;
  permission: PushPermission;
  subscribed: boolean;
  busy: boolean;
  error: string | null;
  checked: boolean;
  refresh: () => Promise<void>;
  enable: () => Promise<boolean>;
  disable: () => Promise<void>;
  test: () => Promise<{ ok: boolean; sent: number }>;
}

export const usePushStore = create<PushState>((set) => ({
  supported: pushSupported(),
  permission: currentPermission(),
  subscribed: false,
  busy: false,
  error: null,
  checked: false,

  refresh: async () => {
    const permission = currentPermission();
    let subscribed = false;
    if (pushSupported()) {
      const reg = await existingRegistration();
      const sub = reg ? await reg.pushManager.getSubscription().catch(() => null) : null;
      subscribed = !!sub;
      // The server drops subscriptions when access is revoked (e.g. password change): re-register this browser.
      if (sub && permission === 'granted') void post('/push/subscribe', { subscription: sub.toJSON() }).catch(() => undefined);
    }
    set({ permission, subscribed, supported: pushSupported(), checked: true });
  },

  enable: async () => {
    if (!pushSupported()) {
      set({ error: window.isSecureContext ? 'This browser does not support push notifications.' : 'Push notifications need HTTPS (or localhost).' });
      return false;
    }
    set({ busy: true, error: null });
    try {
      let permission = Notification.permission;
      if (permission === 'default') permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        set({ permission, busy: false, error: permission === 'denied' ? 'Notifications are blocked for this site. Allow them in your browser’s site settings, then try again.' : null });
        return false;
      }
      const sub = await ensurePushSubscription();
      set({ permission, subscribed: !!sub, busy: false, checked: true });
      return !!sub;
    } catch (err) {
      set({ busy: false, error: errorMessage(err), permission: currentPermission() });
      return false;
    }
  },

  disable: async () => {
    set({ busy: true, error: null });
    try {
      const reg = await existingRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        await post('/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => undefined);
        await sub.unsubscribe().catch(() => false);
      }
      set({ subscribed: false, busy: false });
    } catch (err) {
      set({ busy: false, error: errorMessage(err) });
    }
  },

  test: async () => {
    set({ busy: true, error: null });
    try {
      const res = await post<{ ok: boolean; sent: number }>('/push/test');
      set({ busy: false });
      return res;
    } catch (err) {
      set({ busy: false, error: errorMessage(err) });
      return { ok: false, sent: 0 };
    }
  },
}));

/** Reactive push status for this browser (see file header for the API). */
export function usePushStatus() {
  const state = usePushStore();
  useEffect(() => {
    if (!usePushStore.getState().checked) void usePushStore.getState().refresh();
  }, []);
  return state;
}

/** Non-reactive check used by the realtime bridge to avoid double notifications. */
export function isPushActive(): boolean {
  return usePushStore.getState().subscribed;
}
