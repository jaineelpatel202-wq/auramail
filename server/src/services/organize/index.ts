/**
 * Outlook-style organising: the background half. A timer wakes snoozed conversations and fires flag and task
 * reminders; new arrivals are checked against Blocked senders and ignored conversations, and answered by the
 * automatic reply while you are away.
 */
import type { MailCategory, SpecialUse } from '@shared/types';
import { db, placeholders } from '../../db';
import { bus, type BusEvents } from '../../lib/bus';
import { publish } from '../../realtime/hub';
import { applyMessageAction } from '../mail/operations';
import { decodeMeta, hashAddress } from '../store';
import { getSettings } from '../settings';
import { enqueueSend } from '../outbound';
import { notify } from '../notifications';
import { isNoReplyAddress } from '../rules/text';
import { getOwnAddresses } from '../contacts';
import { isBlocked } from './actions';
import { takeDueReminders, takeDueSnoozes } from './threadState';
import { takeDueTasks } from './tasks';

const TICK_MS = 30_000;
let timer: NodeJS.Timeout | null = null;

export function startOrganize() {
  bus.on('mail:arrived', handleArrivals);
  bus.on('user:deleted', ({ userId }) => {
    db.prepare('DELETE FROM thread_state WHERE user_id = ?').run(userId);
  });
  bus.on('data:flushed', ({ userId, scope }) => {
    if (scope === 'everything' || scope === 'mail') db.prepare('DELETE FROM thread_state WHERE user_id = ?').run(userId);
  });
  if (!timer) {
    timer = setInterval(() => void tick().catch((err) => console.error('[organize] tick failed', err)), TICK_MS);
    timer.unref();
    setTimeout(() => void tick().catch(() => {}), 5_000).unref();
  }
}

function subjectOfThread(userId: string, threadId: string): { subject: string; latestId: string | null; latestInboxId: string | null } {
  const rows = db
    .prepare<[string, string], { id: string; meta_enc: string; special_use: SpecialUse | null }>(
      `SELECT m.id, m.meta_enc, f.special_use FROM messages m JOIN folders f ON f.id = m.folder_id
       WHERE m.user_id = ? AND m.thread_id = ? ORDER BY m.date DESC LIMIT 20`,
    )
    .all(userId, threadId);
  if (!rows.length) return { subject: '', latestId: null, latestInboxId: null };
  return {
    subject: decodeMeta(userId, rows[0]).subject,
    latestId: rows[0].id,
    latestInboxId: rows.find((r) => r.special_use === 'inbox')?.id ?? null,
  };
}

export async function tick(now = Date.now()) {
  for (const { userId, threadId } of takeDueSnoozes(now)) {
    const t = subjectOfThread(userId, threadId);
    // Back in the inbox as unread, the way Outlook returns a snoozed email.
    if (t.latestInboxId) await applyMessageAction(userId, { action: 'unread', messageIds: [t.latestInboxId] }).catch(() => {});
    publish(userId, { type: 'mail:updated' });
    notify(userId, { type: 'system', title: 'Snoozed email is back', body: t.subject || '(no subject)', threadId, messageId: t.latestId ?? undefined });
  }
  for (const { userId, threadId, dueAt } of takeDueReminders(now)) {
    const t = subjectOfThread(userId, threadId);
    if (!t.latestId) continue;
    const due = dueAt ? ` · due ${new Date(dueAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : '';
    notify(userId, { type: 'system', title: `Reminder: follow up${due}`, body: t.subject || '(no subject)', threadId, messageId: t.latestId });
  }
  for (const { userId, task } of takeDueTasks(now)) {
    notify(userId, { type: 'system', title: 'Task due', body: task.title, threadId: task.threadId ?? undefined, messageId: task.messageId ?? undefined });
  }
}

interface ArrivedRow {
  id: string;
  thread_id: string;
  account_id: string;
  is_outgoing: number;
  is_spam: number;
  is_draft: number;
  category: MailCategory;
  date: number;
  meta_enc: string;
}

/** Bulk mail, mailing lists, other robots and our own answers never get an automatic reply. */
function isAutomated(meta: ReturnType<typeof decodeMeta>): boolean {
  const h = meta.headers;
  const auto = (h['auto-submitted'] ?? '').toLowerCase();
  const precedence = (h['precedence'] ?? '').toLowerCase();
  return (
    (auto !== '' && auto !== 'no') ||
    ['bulk', 'list', 'junk', 'auto_reply'].includes(precedence) ||
    !!h['list-id'] ||
    !!h['list-unsubscribe'] ||
    isNoReplyAddress(meta.from.address)
  );
}

export async function handleArrivals({ userId, accountId, folderId, messageIds }: BusEvents['mail:arrived']) {
  if (!messageIds.length) return;
  const folder = db.prepare<[string, string], { special_use: SpecialUse | null }>('SELECT special_use FROM folders WHERE id = ? AND user_id = ?').get(folderId, userId);
  if (!folder || folder.special_use === 'trash' || folder.special_use === 'junk' || folder.special_use === 'sent') return;
  const rows: ArrivedRow[] = [];
  for (let i = 0; i < messageIds.length; i += 500) {
    const chunk = messageIds.slice(i, i + 500);
    rows.push(
      ...db
        .prepare<string[], ArrivedRow>(
          `SELECT id, thread_id, account_id, is_outgoing, is_spam, is_draft, category, date, meta_enc FROM messages
           WHERE user_id = ? AND id IN (${placeholders(chunk.length)})`,
        )
        .all(userId, ...chunk),
    );
  }
  const settings = getSettings(userId);
  const toJunk: string[] = [];
  const toTrash: string[] = [];
  const answer: { row: ArrivedRow; meta: ReturnType<typeof decodeMeta> }[] = [];
  const ignored = new Set(
    rows.length
      ? db
          .prepare<string[], { thread_id: string }>(
            `SELECT thread_id FROM thread_state WHERE user_id = ? AND ignored = 1 AND thread_id IN (${placeholders(Math.min(rows.length, 900))})`,
          )
          .all(userId, ...[...new Set(rows.map((r) => r.thread_id))].slice(0, 900))
          .map((r) => r.thread_id)
      : [],
  );
  for (const row of rows) {
    if (row.is_outgoing || row.is_draft) continue;
    const meta = decodeMeta(userId, row);
    if (ignored.has(row.thread_id)) {
      toTrash.push(row.id);
      continue;
    }
    if (!row.is_spam && settings.blockedSenders.length && isBlocked(settings.blockedSenders, meta.from.address)) {
      toJunk.push(row.id);
      continue;
    }
    if (folder.special_use === 'inbox' && !row.is_spam) answer.push({ row, meta });
  }
  if (toTrash.length) await applyMessageAction(userId, { action: 'trash', messageIds: toTrash }).catch((e) => console.warn('[organize] ignore failed', (e as Error).message));
  if (toJunk.length) await applyMessageAction(userId, { action: 'spam', messageIds: toJunk }).catch((e) => console.warn('[organize] block failed', (e as Error).message));
  if (answer.length) await autoReply(userId, accountId, answer);
}

function autoReplyActive(userId: string, accountId: string, now: number): boolean {
  const ar = getSettings(userId).autoReply;
  if (!ar.enabled || !ar.html.trim()) return false;
  if (ar.accountIds.length && !ar.accountIds.includes(accountId)) return false;
  if (ar.scheduled) {
    if (ar.startAt && now < ar.startAt) return false;
    if (ar.endAt && now > ar.endAt) return false;
  }
  return true;
}

/** Once per sender per mailbox for each stretch away (or every four days on an open-ended reply). */
async function autoReply(userId: string, accountId: string, items: { row: ArrivedRow; meta: ReturnType<typeof decodeMeta> }[]) {
  const now = Date.now();
  if (!autoReplyActive(userId, accountId, now)) return;
  const ar = getSettings(userId).autoReply;
  const own = getOwnAddresses(userId);
  const since = Math.max(ar.scheduled && ar.startAt ? ar.startAt : 0, now - 4 * 86_400_000);
  for (const { row, meta } of items) {
    // Only mail that has just arrived: a first sync of an old mailbox must not answer last month's email.
    if (row.date < now - 2 * 86_400_000) continue;
    const from = meta.from.address.trim().toLowerCase();
    if (!from || own.has(from) || isAutomated(meta)) continue;
    const hash = hashAddress(userId, from);
    if (ar.contactsOnly && !db.prepare('SELECT 1 FROM contacts WHERE user_id = ? AND email_hash = ? AND (sent_count > 0 OR source <> ?)').get(userId, hash, 'auto')) continue;
    const last = db
      .prepare<[string, string, string], { sent_at: number }>('SELECT sent_at FROM auto_replies WHERE user_id = ? AND account_id = ? AND sender_hash = ?')
      .get(userId, accountId, hash);
    if (last && last.sent_at >= since) continue;
    db.prepare(
      `INSERT INTO auto_replies (user_id, account_id, sender_hash, sent_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, account_id, sender_hash) DO UPDATE SET sent_at = excluded.sent_at`,
    ).run(userId, accountId, hash, now);
    const subject = ar.subject.trim() || `Automatic reply: ${meta.subject}`;
    try {
      await enqueueSend(
        userId,
        {
          accountId,
          to: [{ name: meta.from.name, address: meta.from.address }],
          cc: [],
          bcc: [],
          subject: /^(re|automatic reply)\s*:/i.test(subject) ? subject : `${subject}: ${meta.subject || ''}`.replace(/:\s*$/, ''),
          html: ar.html,
          mode: 'new',
          relatedMessageId: row.id,
          attachments: [],
        },
        { immediate: true, markRead: false, autoReply: true },
      );
    } catch (err) {
      console.warn('[organize] automatic reply failed', (err as Error).message);
    }
  }
}

