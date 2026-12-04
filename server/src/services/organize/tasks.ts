/** To Do: tasks of your own, optionally made from an email. Title and notes are encrypted like everything else. */
import type { MailTask, MailTaskInput, MailTaskPatch } from '@shared/types';
import { db } from '../../db';
import { encryptJson, tryDecryptJson } from '../../crypto/cipher';
import { newId } from '../../lib/ids';
import { HttpError } from '../../lib/http';
import { getMessageRow } from '../store';

interface Row {
  id: string;
  user_id: string;
  data_enc: string;
  message_id: string | null;
  thread_id: string | null;
  due_at: number | null;
  done_at: number | null;
  created_at: number;
}
interface Data { title: string; notes: string; important: boolean }

function toTask(userId: string, r: Row): MailTask {
  const d = tryDecryptJson<Data>(userId, r.data_enc, { title: '', notes: '', important: false });
  return {
    id: r.id,
    title: d.title,
    notes: d.notes,
    important: !!d.important,
    dueAt: r.due_at,
    done: r.done_at != null,
    doneAt: r.done_at,
    messageId: r.message_id,
    threadId: r.thread_id,
    createdAt: r.created_at,
  };
}

export function listTasks(userId: string): MailTask[] {
  return db
    .prepare<[string], Row>(
      `SELECT * FROM tasks WHERE user_id = ?
       ORDER BY done_at IS NOT NULL, CASE WHEN done_at IS NULL THEN COALESCE(due_at, 9e15) ELSE -done_at END, created_at DESC LIMIT 2000`,
    )
    .all(userId)
    .map((r) => toTask(userId, r));
}

function getRow(userId: string, id: string): Row {
  const r = db.prepare<[string, string], Row>('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(id, userId);
  if (!r) throw new HttpError(404, 'Task not found');
  return r;
}

export function createTask(userId: string, input: MailTaskInput): MailTask {
  let threadId = input.threadId ?? null;
  const messageId = input.messageId ?? null;
  if (messageId) {
    const m = getMessageRow(userId, messageId);
    if (!m) throw new HttpError(404, 'Message not found');
    threadId = m.thread_id;
  } else threadId = null;
  const id = newId();
  const ts = Date.now();
  const data: Data = { title: input.title.trim(), notes: input.notes ?? '', important: !!input.important };
  db.prepare(
    'INSERT INTO tasks (id, user_id, data_enc, message_id, thread_id, due_at, done_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)',
  ).run(id, userId, encryptJson(userId, data), messageId, threadId, input.dueAt ?? null, ts, ts);
  return toTask(userId, getRow(userId, id));
}

export function updateTask(userId: string, id: string, patch: MailTaskPatch): MailTask {
  const row = getRow(userId, id);
  const cur = toTask(userId, row);
  const data: Data = {
    title: patch.title !== undefined ? patch.title.trim() : cur.title,
    notes: patch.notes !== undefined ? patch.notes : cur.notes,
    important: patch.important !== undefined ? patch.important : cur.important,
  };
  const dueAt = patch.dueAt !== undefined ? patch.dueAt : row.due_at;
  const doneAt = patch.done === undefined ? row.done_at : patch.done ? (row.done_at ?? Date.now()) : null;
  db.prepare('UPDATE tasks SET data_enc = ?, due_at = ?, done_at = ?, reminded = CASE WHEN ? THEN 0 ELSE reminded END, updated_at = ? WHERE id = ? AND user_id = ?').run(
    encryptJson(userId, data),
    dueAt,
    doneAt,
    patch.dueAt !== undefined ? 1 : 0,
    Date.now(),
    id,
    userId,
  );
  return toTask(userId, getRow(userId, id));
}

export function deleteTask(userId: string, id: string) {
  getRow(userId, id);
  db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?').run(id, userId);
}

/** Open tasks whose due time has passed and that have not been announced yet. */
export function takeDueTasks(now = Date.now()): { userId: string; task: MailTask }[] {
  const rows = db.prepare<[number], Row>('SELECT * FROM tasks WHERE done_at IS NULL AND reminded = 0 AND due_at IS NOT NULL AND due_at <= ? LIMIT 200').all(now);
  for (const r of rows) db.prepare('UPDATE tasks SET reminded = 1 WHERE id = ?').run(r.id);
  return rows.map((r) => ({ userId: r.user_id, task: toTask(r.user_id, r) }));
}
