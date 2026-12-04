/**
 * Per-conversation state that Outlook has and IMAP does not: pinned, snoozed, ignored, a flag's due date and
 * reminder. Kept in AuraMail only (never synced to the mail server), keyed by conversation.
 */
import type { ThreadState, ThreadStatePatch } from '@shared/types';
import { db, placeholders, tx } from '../../db';

interface Row {
  thread_id: string;
  pinned_at: number | null;
  snoozed_until: number | null;
  ignored: number;
  due_at: number | null;
  reminder_at: number | null;
}

/** SQL for the conversations snoozed right now. Binds (userId, now). */
export const SNOOZED_THREADS = 'SELECT thread_id FROM thread_state WHERE user_id = ? AND snoozed_until > ?';
/** SQL for the pinned conversations. Binds (userId). */
export const PINNED_THREADS = 'SELECT thread_id FROM thread_state WHERE user_id = ? AND pinned_at IS NOT NULL';

export function hasSnoozed(userId: string): boolean {
  return !!db.prepare('SELECT 1 FROM thread_state WHERE user_id = ? AND snoozed_until > ? LIMIT 1').get(userId, Date.now());
}

export function hasPinned(userId: string): boolean {
  return !!db.prepare('SELECT 1 FROM thread_state WHERE user_id = ? AND pinned_at IS NOT NULL LIMIT 1').get(userId);
}

function toState(r: Row, now: number): ThreadState {
  return {
    pinned: r.pinned_at != null,
    snoozedUntil: r.snoozed_until && r.snoozed_until > now ? r.snoozed_until : null,
    ignored: !!r.ignored,
    dueAt: r.due_at,
    reminderAt: r.reminder_at,
  };
}

export function getThreadStates(userId: string, threadIds: string[]): Map<string, ThreadState> {
  const out = new Map<string, ThreadState>();
  const ids = [...new Set(threadIds)];
  const now = Date.now();
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    const rows = db
      .prepare<string[], Row>(
        `SELECT thread_id, pinned_at, snoozed_until, ignored, due_at, reminder_at FROM thread_state
         WHERE user_id = ? AND thread_id IN (${placeholders(chunk.length)})`,
      )
      .all(userId, ...chunk);
    for (const r of rows) out.set(r.thread_id, toState(r, now));
  }
  return out;
}

/** Adds `state` to list items whose conversation has any. */
export function attachThreadStates<T extends { state?: ThreadState }>(userId: string, items: T[], threadOf: (item: T) => string): T[] {
  if (!items.length) return items;
  const states = getThreadStates(userId, items.map(threadOf));
  if (!states.size) return items;
  for (const item of items) {
    const st = states.get(threadOf(item));
    if (st) item.state = st;
  }
  return items;
}

export function isIgnoredThread(userId: string, threadId: string): boolean {
  return !!db.prepare('SELECT 1 FROM thread_state WHERE user_id = ? AND thread_id = ? AND ignored = 1').get(userId, threadId);
}

/** Apply a patch to each conversation; rows left with no state are removed. */
export function patchThreadStates(userId: string, patch: ThreadStatePatch): void {
  const now = Date.now();
  const ids = [...new Set(patch.threadIds)];
  tx(() => {
    for (const threadId of ids) {
      const owns = db.prepare('SELECT 1 FROM messages WHERE user_id = ? AND thread_id = ? LIMIT 1').get(userId, threadId);
      if (!owns) continue;
      const cur = db
        .prepare<[string, string], Row & { reminded: number }>(
          'SELECT thread_id, pinned_at, snoozed_until, ignored, due_at, reminder_at, reminded FROM thread_state WHERE user_id = ? AND thread_id = ?',
        )
        .get(userId, threadId);
      const next = {
        pinned_at: patch.pinned === undefined ? (cur?.pinned_at ?? null) : patch.pinned ? (cur?.pinned_at ?? now) : null,
        snoozed_until: patch.snoozedUntil === undefined ? (cur?.snoozed_until ?? null) : patch.snoozedUntil,
        ignored: patch.ignored === undefined ? (cur?.ignored ?? 0) : patch.ignored ? 1 : 0,
        due_at: patch.dueAt === undefined ? (cur?.due_at ?? null) : patch.dueAt,
        reminder_at: patch.reminderAt === undefined ? (cur?.reminder_at ?? null) : patch.reminderAt,
        reminded: patch.reminderAt === undefined ? (cur?.reminded ?? 0) : 0,
      };
      const empty = next.pinned_at == null && next.snoozed_until == null && !next.ignored && next.due_at == null && next.reminder_at == null;
      if (empty) {
        db.prepare('DELETE FROM thread_state WHERE user_id = ? AND thread_id = ?').run(userId, threadId);
        continue;
      }
      db.prepare(
        `INSERT INTO thread_state (user_id, thread_id, pinned_at, snoozed_until, ignored, due_at, reminder_at, reminded, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, thread_id) DO UPDATE SET pinned_at = excluded.pinned_at, snoozed_until = excluded.snoozed_until,
           ignored = excluded.ignored, due_at = excluded.due_at, reminder_at = excluded.reminder_at, reminded = excluded.reminded,
           updated_at = excluded.updated_at`,
      ).run(userId, threadId, next.pinned_at, next.snoozed_until, next.ignored, next.due_at, next.reminder_at, next.reminded, now);
    }
  });
}

/** Snoozes whose time has come. Cleared as they are returned. */
export function takeDueSnoozes(now = Date.now()): { userId: string; threadId: string }[] {
  const rows = db
    .prepare<[number], { user_id: string; thread_id: string }>('SELECT user_id, thread_id FROM thread_state WHERE snoozed_until IS NOT NULL AND snoozed_until <= ? LIMIT 500')
    .all(now);
  if (!rows.length) return [];
  tx(() => {
    for (const r of rows) {
      db.prepare('UPDATE thread_state SET snoozed_until = NULL, updated_at = ? WHERE user_id = ? AND thread_id = ?').run(now, r.user_id, r.thread_id);
    }
    db.prepare(
      'DELETE FROM thread_state WHERE pinned_at IS NULL AND snoozed_until IS NULL AND ignored = 0 AND due_at IS NULL AND reminder_at IS NULL',
    ).run();
  });
  return rows.map((r) => ({ userId: r.user_id, threadId: r.thread_id }));
}

/** Flag reminders whose time has come. Marked reminded as they are returned. */
export function takeDueReminders(now = Date.now()): { userId: string; threadId: string; dueAt: number | null }[] {
  const rows = db
    .prepare<[number], { user_id: string; thread_id: string; due_at: number | null }>(
      'SELECT user_id, thread_id, due_at FROM thread_state WHERE reminder_at IS NOT NULL AND reminded = 0 AND reminder_at <= ? LIMIT 500',
    )
    .all(now);
  for (const r of rows) db.prepare('UPDATE thread_state SET reminded = 1 WHERE user_id = ? AND thread_id = ?').run(r.user_id, r.thread_id);
  return rows.map((r) => ({ userId: r.user_id, threadId: r.thread_id, dueAt: r.due_at }));
}
