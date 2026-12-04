/**
 * OWNER: Agent D (platform).
 * Subscribes to bus 'mail:arrived' / 'send:failed', persists notifications (encrypted), fans out over SSE and Web Push.
 */
import { looksLikeBriefingEmail, readBriefingEmail } from '@shared/brokerage';
import type { AppNotification, CalendarEventDraft, MailCategory, SpecialUse } from '@shared/types';
import { db, placeholders } from '../../db';
import { bus, type BusEvents } from '../../lib/bus';
import { publish } from '../../realtime/hub';
import { getSettings } from '../settings';
import { decodeMeta } from '../store';
import { extractCalendarEvent } from '../ai';
import { insertNotification, trimNotifications, type NotificationInput } from './store';
import { ensureVapid, sendPushToUser, type PushPayload } from './push';
import { sendFcmToUser } from './fcm';

export {
  listNotifications,
  markNotificationRead,
  markAllNotificationsRead,
  clearNotifications,
} from './store';
export { getVapidPublicKey, saveSubscription, removeSubscription, sendPushToUser, countSubscriptions } from './push';
export { getFcmStatus, setFcmServiceAccount, clearFcmServiceAccount, registerDevice, unregisterDevice, countDevices, sendFcmToUser, setFcmClientConfig, clearFcmClientConfig, fcmClientOptions } from './fcm';

let started = false;

export async function startNotifications(): Promise<void> {
  if (started) return;
  started = true;
  try {
    ensureVapid();
  } catch (err) {
    console.error('[notifications] VAPID init failed', err);
  }
  bus.on('mail:arrived', (e) => handleMailArrived(e));
  bus.on('send:failed', (e) => handleSendFailed(e));
}

/* ───────────── helpers ───────────── */

/** Folders whose new mail never produces a notification (copies, own mail, junk). */
const SILENT_FOLDERS = new Set<SpecialUse>(['sent', 'drafts', 'trash', 'junk', 'all']);
/** At most this many individual notifications per arrival batch (a huge catch-up sync shouldn't flood the bell). */
const MAX_PER_BATCH = 25;
/** Push one summary instead of individual pushes above this batch size. */
const PUSH_BATCH_THRESHOLD = 3;
const EVENT_TIMEOUT_MS = 3000;
const EVENT_EXTRACT_LIMIT = 10;

/** Recently notified Message-ID hashes (per user) — Gmail-style copies in several folders notify once. */
const recent = new Map<string, number>();
const RECENT_TTL = 15 * 60_000;
function seenRecently(key: string): boolean {
  const ts = Date.now();
  if (recent.size > 5000) for (const [k, t] of recent) if (ts - t > RECENT_TTL) recent.delete(k);
  const t = recent.get(key);
  if (t && ts - t < RECENT_TTL) return true;
  recent.set(key, ts);
  return false;
}

async function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([p, new Promise<T>((resolve) => (timer = setTimeout(() => resolve(fallback), ms)))]);
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

async function detectEvent(userId: string, messageId: string): Promise<CalendarEventDraft | null> {
  return withTimeout(
    extractCalendarEvent(userId, messageId).catch((err) => {
      console.warn('[notifications] event extraction failed', (err as Error).message);
      return null;
    }),
    EVENT_TIMEOUT_MS,
    null,
  );
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

export function threadUrl(threadId?: string | null): string {
  return threadId ? `/mail/unified/inbox?thread=${encodeURIComponent(threadId)}` : '/mail/unified/inbox';
}

/** Store + realtime publish. */
export function notify(userId: string, input: NotificationInput): AppNotification {
  const notification = insertNotification(userId, input);
  trimNotifications(userId);
  publish(userId, { type: 'notification:new', notification });
  return notification;
}

/* ───────────── mail:arrived ───────────── */

interface ArrivedRow {
  id: string;
  thread_id: string;
  account_id: string;
  message_id_hash: string | null;
  date: number;
  seen: number;
  is_draft: number;
  is_outgoing: number;
  is_spam: number;
  category: MailCategory;
  meta_enc: string;
}

export async function handleMailArrived({ userId, accountId, folderId, messageIds }: BusEvents['mail:arrived']) {
  if (messageIds.length === 0) return;
  const settings = getSettings(userId).notifications;
  if (!settings.enabled) return;

  const folder = db
    .prepare<[string, string], { special_use: SpecialUse | null }>('SELECT special_use FROM folders WHERE id = ? AND user_id = ?')
    .get(folderId, userId);
  if (!folder) return;
  if (folder.special_use && SILENT_FOLDERS.has(folder.special_use)) return;
  if (settings.inboxOnly && folder.special_use !== 'inbox') return;

  const rows: ArrivedRow[] = [];
  for (let i = 0; i < messageIds.length; i += 500) {
    const chunk = messageIds.slice(i, i + 500);
    rows.push(
      ...db
        .prepare<string[], ArrivedRow>(
          `SELECT id, thread_id, account_id, message_id_hash, date, seen, is_draft, is_outgoing, is_spam, category, meta_enc
           FROM messages WHERE user_id = ? AND account_id = ? AND id IN (${placeholders(chunk.length)})`,
        )
        .all(userId, accountId, ...chunk),
    );
  }
  const fresh = rows
    .filter((r) => !r.is_spam && !r.is_outgoing && !r.is_draft && !r.seen)
    .filter((r) => !seenRecently(`${userId}|${r.account_id}|${r.message_id_hash ?? r.id}`))
    .sort((a, b) => a.date - b.date)
    .slice(-MAX_PER_BATCH);
  if (fresh.length === 0) return;

  const decoded = fresh.map((row) => ({ row, meta: decodeMeta(userId, row) }));
  // Extract calendar events for the newest few (in parallel, bounded by a timeout each).
  const events = new Map<string, CalendarEventDraft | null>();
  if (settings.calendarSuggestions) {
    const targets = decoded.slice(-EVENT_EXTRACT_LIMIT);
    const results = await Promise.all(targets.map(({ row }) => detectEvent(userId, row.id)));
    targets.forEach(({ row }, i) => events.set(row.id, results[i]));
  }

  const created: AppNotification[] = [];
  for (const { row, meta } of decoded) {
    const sender = oneLine(meta.from.name || meta.from.address || 'Unknown sender');
    const subject = oneLine(meta.subject || '(no subject)');
    const snippet = oneLine(meta.snippet || '');
    const body = settings.showPreview && snippet ? `${subject}\n${snippet}` : subject;
    // A council brokerage briefing has a response deadline: say so, so it stands out from the rest of the inbox.
    const briefing = looksLikeBriefingEmail({ from: meta.from, subject, snippet }) ? readBriefingEmail(subject, snippet) : null;
    const title = briefing ? `Brokerage briefing${briefing.urgency ? ` · ${briefing.urgency.toUpperCase()}` : ''}` : sender;
    const text = briefing ? `${subject}${briefing.deadline ? `\nReply by ${briefing.deadline} — open it to draft the offer.` : '\nOpen it to draft the offer.'}` : body;
    const input: NotificationInput = {
      type: 'new_mail',
      title,
      body: text.length > 500 ? text.slice(0, 499) + '…' : text,
      messageId: row.id,
      threadId: row.thread_id,
      accountId: row.account_id,
    };
    if (settings.calendarSuggestions) input.event = events.get(row.id) ?? null;
    try {
      created.push(notify(userId, input));
    } catch (err) {
      console.error('[notifications] could not store notification', err);
    }
  }
  if (created.length === 0 || !settings.push) return;

  // Native apps: one data-only ping per batch; the app fetches the notification itself (nothing readable goes via Google).
  const latest = created[created.length - 1];
  sendFcmToUser(userId, {
    type: 'mail',
    count: String(created.length),
    notificationId: latest.id,
    threadId: latest.threadId ?? '',
  }).catch((err) => console.error('[notifications] fcm failed', err));

  try {
    if (created.length <= PUSH_BATCH_THRESHOLD) {
      for (const n of created) {
        await sendPushToUser(userId, {
          title: n.title,
          body: n.body,
          tag: n.threadId,
          data: { url: threadUrl(n.threadId), notificationId: n.id, event: n.event ?? null, messageId: n.messageId },
        });
      }
    } else {
      const names = [...new Set(created.map((n) => n.title))];
      const shown = names.slice(0, 3).join(', ');
      const more = names.length - 3;
      const payload: PushPayload = {
        title: `${created.length} new emails`,
        body: more > 0 ? `From ${shown} and ${more} other${more === 1 ? '' : 's'}` : `From ${shown}`,
        tag: `auramail-batch-${accountId}`,
        data: { url: '/mail/unified/inbox', event: null },
      };
      await sendPushToUser(userId, payload);
    }
  } catch (err) {
    console.error('[notifications] push failed', err);
  }
}

/* ───────────── send:failed ───────────── */

export async function handleSendFailed({ userId, accountId, outboxId, error, subject }: BusEvents['send:failed']) {
  const settings = getSettings(userId).notifications;
  const title = 'Message not sent';
  const body = `“${oneLine(subject || '(no subject)')}” could not be sent: ${oneLine(error || 'unknown error')}`.slice(0, 500);
  // Failures are always recorded in-app (the user must know); push follows the user's push preference.
  const n = notify(userId, { type: 'send_failed', title, body, accountId });
  if (settings.enabled && settings.push) {
    sendFcmToUser(userId, { type: 'send_failed', notificationId: n.id }).catch((err) => console.error('[notifications] fcm failed', err));
    await sendPushToUser(userId, {
      title,
      body: n.body,
      tag: `auramail-send-failed-${outboxId}`,
      data: { url: '/mail/unified/sent', notificationId: n.id, event: null },
    }).catch((err) => console.error('[notifications] push failed', err));
  }
}
