/* OWNER: Agent D (platform) — AuraMail service worker: Web Push display + notification actions. Plain JS, no build step. */
/* eslint-env serviceworker */

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

/* ───────────── helpers ───────────── */

const pad = (n) => String(n).padStart(2, '0');

/** 20260920T150000Z */
function utcStamp(d) {
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

/** Literal YYYY-MM-DD of an ISO string as a UTC-midnight timestamp (all-day events are not timezone-shifted). */
function datePart(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '').trim());
  if (m) return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  const d = new Date(t);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}

const compactDay = (ms) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`;
};

/** Google Calendar "new event" template link (same rules as the server's googleTemplateUrl). */
function googleCalendarUrl(event) {
  if (!event || !event.start) return null;
  let dates;
  if (event.allDay) {
    const s = datePart(event.start);
    if (s === null) return null;
    let e = event.end ? datePart(event.end) : null;
    if (e === null || e <= s) e = s + 86400000;
    dates = `${compactDay(s)}/${compactDay(e)}`;
  } else {
    const s = Date.parse(event.start);
    if (Number.isNaN(s)) return null;
    let e = event.end ? Date.parse(event.end) : NaN;
    if (Number.isNaN(e) || e <= s) e = s + 3600000;
    dates = `${utcStamp(new Date(s))}/${utcStamp(new Date(e))}`;
  }
  const params = new URLSearchParams({ action: 'TEMPLATE', text: event.title || 'Event', dates });
  if (event.description) params.set('details', String(event.description).slice(0, 1500));
  if (event.location) params.set('location', event.location);
  return `https://calendar.google.com/calendar/render?${params.toString().replace(/\+/g, '%20')}`;
}

/** Only same-origin paths may be opened from a notification. */
function safeAppUrl(url) {
  try {
    const u = new URL(url || '/mail', self.location.origin);
    return u.origin === self.location.origin ? u.href : new URL('/mail', self.location.origin).href;
  } catch {
    return new URL('/mail', self.location.origin).href;
  }
}

async function windowClients() {
  return self.clients.matchAll({ type: 'window', includeUncontrolled: true });
}

/* ───────────── push ───────────── */

self.addEventListener('push', (event) => {
  event.waitUntil(
    (async () => {
      let payload = {};
      try {
        payload = event.data ? event.data.json() : {};
      } catch {
        payload = { title: 'AuraMail', body: event.data ? event.data.text() : '' };
      }
      const title = payload.title || 'AuraMail';
      const data = payload.data || {};

      // A focused AuraMail tab already shows an in-app alert; the system alert is added unless the user turned that off.
      const clients = await windowClients();
      if (data.whileOpen === false && clients.some((c) => c.visibilityState === 'visible' && c.focused)) return;
      // An open tab plays AuraMail's chime — keep the system alert quiet so it doesn't sound twice.
      const silent = !!data.chime && clients.length > 0;

      const actions = [{ action: 'open', title: 'Open' }];
      if (data.event) actions.push({ action: 'calendar', title: 'Add to Google Calendar' });

      await self.registration.showNotification(title, {
        body: payload.body || '',
        icon: '/icon.svg',
        badge: '/icon.svg',
        // A silent alert can't re-alert under a reused tag (renotify), so it gets its own entry instead.
        tag: silent ? undefined : payload.tag || undefined,
        renotify: !silent && !!payload.tag,
        silent,
        timestamp: Date.now(),
        data,
        actions,
      });
    })(),
  );
});

/* ───────────── clicks ───────────── */

self.addEventListener('notificationclick', (event) => {
  const notification = event.notification;
  const data = notification.data || {};
  notification.close();

  event.waitUntil(
    (async () => {
      if (event.action === 'calendar') {
        const calendarUrl = googleCalendarUrl(data.event);
        if (calendarUrl) {
          await self.clients.openWindow(calendarUrl);
          return;
        }
      }

      const url = safeAppUrl(data.url);
      const u = new URL(url);
      const path = u.pathname + u.search + u.hash;
      const clients = await windowClients();
      const client =
        clients.find((c) => c.focused) || clients.find((c) => c.visibilityState === 'visible') || clients[0];
      if (!client) {
        await self.clients.openWindow(url);
        return;
      }
      try {
        await client.focus();
      } catch {
        /* focus may be refused; still route the tab */
      }
      // In-app routing: the page listens on navigator.serviceWorker 'message' for {type:'open-url'} and should reply on
      // event.ports[0] with any message. Without a reply we fall back to a real navigation.
      const handled = await postWithAck(client, { type: 'open-url', url: path, notificationId: data.notificationId || null });
      if (handled) return;
      try {
        if ('navigate' in client) {
          await client.navigate(url);
          return;
        }
      } catch {
        /* uncontrolled clients cannot be navigated */
      }
      await self.clients.openWindow(url);
    })(),
  );
});

/** postMessage with a MessageChannel; resolves true when the page acknowledges within the timeout. */
function postWithAck(client, message, timeoutMs = 1200) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    try {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => finish(true);
      client.postMessage(message, [channel.port2]);
      setTimeout(() => finish(false), timeoutMs);
    } catch {
      finish(false);
    }
  });
}

/* ───────────── subscription rotation ───────────── */

function urlBase64ToUint8Array(base64) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        let subscription = event.newSubscription || null;
        if (!subscription) {
          const res = await fetch('/api/push/public-key', { credentials: 'include' });
          if (!res.ok) return;
          const { publicKey } = await res.json();
          subscription = await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(publicKey),
          });
        }
        await fetch('/api/push/subscribe', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'X-AuraMail': '1' },
          body: JSON.stringify({ subscription: subscription.toJSON() }),
        });
        const old = event.oldSubscription;
        if (old && old.endpoint && old.endpoint !== subscription.endpoint) {
          await fetch('/api/push/unsubscribe', {
            method: 'POST',
            credentials: 'include',
            headers: { 'Content-Type': 'application/json', 'X-AuraMail': '1' },
            body: JSON.stringify({ endpoint: old.endpoint }),
          }).catch(() => {});
        }
      } catch (err) {
        console.warn('[sw] could not renew push subscription', err);
      }
    })(),
  );
});
