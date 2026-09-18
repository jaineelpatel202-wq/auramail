/** OWNER: Agent D (platform). Web Push (VAPID) — key management, subscriptions, delivery. */
import webpush from 'web-push';
import type { CalendarEventDraft } from '@shared/types';
import { db } from '../../db';
import { encryptJson, instanceHash, tryDecryptJson } from '../../crypto/cipher';
import { newId } from '../../lib/ids';
import { HttpError } from '../../lib/http';
import { getAppConfig, setAppConfigIfAbsent } from '../platform/appConfig';
import { getSettings } from '../settings';

const VAPID_CONFIG_KEY = 'vapid';

interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

let vapid: VapidKeys | null = null;

/** Load (or generate once and persist) the instance VAPID key pair and configure web-push. */
export function ensureVapid(): VapidKeys {
  if (vapid) return vapid;
  let keys = getAppConfig<VapidKeys>(VAPID_CONFIG_KEY);
  if (!keys?.publicKey || !keys.privateKey) {
    const generated = webpush.generateVAPIDKeys();
    setAppConfigIfAbsent(VAPID_CONFIG_KEY, { publicKey: generated.publicKey, privateKey: generated.privateKey });
    keys = getAppConfig<VapidKeys>(VAPID_CONFIG_KEY);
    if (!keys) throw new Error('VAPID keys could not be stored');
    console.log('[push] generated VAPID key pair');
  }
  const subject = process.env.VAPID_SUBJECT || 'mailto:admin@auramail.local';
  webpush.setVapidDetails(subject, keys.publicKey, keys.privateKey);
  vapid = keys;
  return keys;
}

export function getVapidPublicKey(): string {
  return ensureVapid().publicKey;
}

/* ───────────── Subscriptions ───────────── */

export interface PushSubscriptionInput {
  endpoint: string;
  expirationTime?: number | null;
  keys: { p256dh: string; auth: string };
}

interface SubscriptionRow {
  id: string;
  user_id: string;
  endpoint_hash: string;
  data_enc: string;
}

/** Browser vendors' push services (Chrome/Edge/Opera/Brave via FCM, Firefox, Safari, legacy Edge). */
const PUSH_SERVICE_DOMAINS = ['fcm.googleapis.com', 'android.googleapis.com', 'push.services.mozilla.com', 'push.apple.com', 'notify.windows.com'];

/**
 * Push endpoints must belong to a known push service. A plain "public https URL" check can be bypassed with DNS names
 * that resolve to private addresses, turning the server into a proxy into its own network.
 */
export function assertSafeEndpoint(endpoint: string) {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new HttpError(400, 'Invalid push endpoint');
  }
  const host = url.hostname.toLowerCase();
  const known = PUSH_SERVICE_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  if (url.protocol !== 'https:' || url.port !== '' || url.username || url.password || !known) {
    throw new HttpError(400, 'Push endpoint must belong to a browser push service');
  }
}

/** Revoked access (password change, disabled user): stop sending notifications to every device. */
export function removeAllSubscriptions(userId: string): number {
  return db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').run(userId).changes;
}

export function saveSubscription(userId: string, sub: PushSubscriptionInput) {
  assertSafeEndpoint(sub.endpoint);
  const ts = Date.now();
  // The same browser may switch between AuraMail users: the endpoint then moves to the latest user.
  db.prepare(
    `INSERT INTO push_subscriptions (id, user_id, endpoint_hash, data_enc, created_at, last_used_at)
     VALUES (?, ?, ?, ?, ?, NULL)
     ON CONFLICT(endpoint_hash) DO UPDATE SET user_id = excluded.user_id, data_enc = excluded.data_enc, created_at = excluded.created_at`,
  ).run(
    newId(),
    userId,
    instanceHash(sub.endpoint),
    encryptJson(userId, { endpoint: sub.endpoint, expirationTime: sub.expirationTime ?? null, keys: sub.keys }),
    ts,
  );
}

export function removeSubscription(userId: string, endpoint: string): boolean {
  return (
    db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint_hash = ?').run(userId, instanceHash(endpoint)).changes > 0
  );
}

export function countSubscriptions(userId: string): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?').get(userId) as { n: number }).n;
}

/* ───────────── Delivery ───────────── */

export interface PushPayload {
  title: string;
  body: string;
  tag?: string;
  data: {
    url: string;
    notificationId?: string;
    messageId?: string;
    event?: CalendarEventDraft | null;
    /** Show the system alert even when an AuraMail tab is focused (defaults to the user's setting) */
    whileOpen?: boolean;
    /** An open AuraMail tab plays its own chime, so the system alert should stay silent */
    chime?: boolean;
    [key: string]: unknown;
  };
}

const MAX_PAYLOAD_BYTES = 3000;

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

/** Keep the encrypted payload under the ~4 KB push-service limit. */
function encodePayload(payload: PushPayload): string {
  let p: PushPayload = { ...payload, title: clip(payload.title, 120), body: clip(payload.body, 400) };
  let json = JSON.stringify(p);
  if (Buffer.byteLength(json) > MAX_PAYLOAD_BYTES && p.data.event) {
    const e = p.data.event;
    p = { ...p, data: { ...p.data, event: { ...e, title: clip(e.title, 200), description: e.description ? clip(e.description, 600) : undefined, location: e.location ? clip(e.location, 200) : undefined } } };
    json = JSON.stringify(p);
  }
  if (Buffer.byteLength(json) > MAX_PAYLOAD_BYTES) {
    p = { ...p, body: clip(p.body, 120), data: { ...p.data, event: null } };
    json = JSON.stringify(p);
  }
  return json;
}

/** Send a push message to every subscription of the user. Removes subscriptions the push service reports as gone. */
export async function sendPushToUser(userId: string, payload: PushPayload): Promise<number> {
  const rows = db
    .prepare<[string], SubscriptionRow>('SELECT id, user_id, endpoint_hash, data_enc FROM push_subscriptions WHERE user_id = ?')
    .all(userId);
  if (rows.length === 0) return 0;
  ensureVapid();
  const prefs = getSettings(userId).notifications;
  const body = encodePayload({ ...payload, data: { whileOpen: prefs.showWhileOpen, chime: prefs.enabled && prefs.sound, ...payload.data } });
  let sent = 0;
  await Promise.all(
    rows.map(async (row) => {
      const sub = tryDecryptJson<PushSubscriptionInput | null>(userId, row.data_enc, null);
      if (!sub?.endpoint || !sub.keys) {
        db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(row.id);
        return;
      }
      try {
        await webpush.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, body, {
          TTL: 60 * 60 * 6,
          urgency: 'high',
          timeout: 10_000,
        });
        sent++;
        db.prepare('UPDATE push_subscriptions SET last_used_at = ? WHERE id = ?').run(Date.now(), row.id);
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status === 404 || status === 410) {
          db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(row.id);
        } else {
          console.warn('[push] delivery failed', status ?? '', (err as Error).message);
        }
      }
    }),
  );
  return sent;
}
