/** OWNER: Agent D (platform). Persistence for in-app notifications (payload encrypted with the owner's key). */
import type { AppNotification, CalendarEventDraft } from '@shared/types';
import { db } from '../../db';
import { encryptJson, tryDecryptJson } from '../../crypto/cipher';
import { newId } from '../../lib/ids';

export const MAX_NOTIFICATIONS_PER_USER = 500;
const LIST_LIMIT = 100;

interface NotificationRow {
  id: string;
  user_id: string;
  type: AppNotification['type'];
  message_id: string | null;
  is_read: number;
  data_enc: string;
  created_at: number;
}

interface NotificationData {
  title: string;
  body: string;
  threadId?: string;
  accountId?: string;
  event?: CalendarEventDraft | null;
}

export type NotificationInput = Omit<AppNotification, 'id' | 'isRead' | 'createdAt'>;

function rowToNotification(userId: string, row: NotificationRow): AppNotification {
  const data = tryDecryptJson<NotificationData>(userId, row.data_enc, { title: 'Notification', body: '' });
  const n: AppNotification = {
    id: row.id,
    type: row.type,
    title: data.title,
    body: data.body,
    isRead: !!row.is_read,
    createdAt: row.created_at,
  };
  if (row.message_id) n.messageId = row.message_id;
  if (data.threadId) n.threadId = data.threadId;
  if (data.accountId) n.accountId = data.accountId;
  if (data.event !== undefined) n.event = data.event;
  return n;
}

export function insertNotification(userId: string, input: NotificationInput): AppNotification {
  const id = newId();
  const createdAt = Date.now();
  const data: NotificationData = { title: input.title, body: input.body };
  if (input.threadId) data.threadId = input.threadId;
  if (input.accountId) data.accountId = input.accountId;
  if (input.event !== undefined) data.event = input.event;
  db.prepare(
    'INSERT INTO notifications (id, user_id, type, message_id, is_read, data_enc, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)',
  ).run(id, userId, input.type, input.messageId ?? null, encryptJson(userId, data), createdAt);
  return { ...input, id, isRead: false, createdAt };
}

/** Keep only the newest MAX_NOTIFICATIONS_PER_USER rows. */
export function trimNotifications(userId: string) {
  db.prepare(
    `DELETE FROM notifications WHERE user_id = ? AND rowid NOT IN (
       SELECT rowid FROM notifications WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?
     )`,
  ).run(userId, userId, MAX_NOTIFICATIONS_PER_USER);
}

export function listNotifications(userId: string, unreadOnly = false, limit = LIST_LIMIT): AppNotification[] {
  const rows = db
    .prepare<[string, number], NotificationRow>(
      `SELECT * FROM notifications WHERE user_id = ? ${unreadOnly ? 'AND is_read = 0' : ''}
       ORDER BY created_at DESC, rowid DESC LIMIT ?`,
    )
    .all(userId, limit);
  return rows.map((r) => rowToNotification(userId, r));
}

export function markNotificationRead(userId: string, id: string): boolean {
  return db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
}

export function markAllNotificationsRead(userId: string): number {
  return db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ? AND is_read = 0').run(userId).changes;
}

export function clearNotifications(userId: string): number {
  return db.prepare('DELETE FROM notifications WHERE user_id = ?').run(userId).changes;
}
