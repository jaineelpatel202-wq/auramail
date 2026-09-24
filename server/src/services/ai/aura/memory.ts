/**
 * AuraAI memory, stored encrypted in ai_memory:
 *   note    — facts you told AuraAI ("I'm out on Fridays", "our office is at …"), optionally for one account
 *   lesson  — teacher → student: an AI draft (Gemma or another model) that you edited and SENT. The version you sent
 *             is kept with the email it answered, so AuraAI reuses it for similar mail even when no model is loaded.
 *   pending — an AI draft waiting to see whether you send it (dropped after PENDING_TTL_MS)
 */
import type { AuraLesson, AuraNote, AuraStats } from '@shared/types';
import { db } from '../../../db';
import { encryptJson, tryDecryptJson } from '../../../crypto/cipher';
import { newId } from '../../../lib/ids';
import { HttpError } from '../../../lib/http';
import type { MessageRow, StoredBody } from '../../store';
import { getSettings } from '../../settings';
import { bodyText, capText, contentTokens, stripQuotedAndSignature } from '../text';
import { deleteVectors, forgetVectors, indexMissing, loadVectors } from './vectors';

const MAX_NOTES = 200;
const MAX_LESSONS = 500;
const MAX_PENDING = 30;
const PENDING_TTL_MS = 48 * 3_600_000;
/** How much of an AI draft must survive into the sent mail for it to count as a lesson */
const LESSON_MIN_OVERLAP = 0.45;

interface NoteData {
  text: string;
}

export interface LessonData {
  mode: 'reply' | 'replyAll' | 'forward' | 'new';
  /** message the draft answered (reply/forward) */
  replyTo?: string;
  /** keyed hash of that message's Message-ID, matched against the sent mail's In-Reply-To */
  replyToHash?: string;
  subject: string;
  from: string;
  fromAddress: string;
  incomingText: string;
  instruction?: string;
  /** the model's draft (pending) or the text the user actually sent (lesson) */
  text: string;
  model: string;
}

interface Row {
  id: string;
  account_id: string | null;
  data_enc: string;
  created_at: number;
}

function rows(userId: string, kind: string, limit = 1000): Row[] {
  return db
    .prepare<[string, string, number], Row>('SELECT id, account_id, data_enc, created_at FROM ai_memory WHERE user_id = ? AND kind = ? ORDER BY created_at DESC LIMIT ?')
    .all(userId, kind, limit);
}

function insert(userId: string, kind: string, accountId: string | null, data: unknown): string {
  const id = newId();
  const now = Date.now();
  db.prepare('INSERT INTO ai_memory (id, user_id, kind, account_id, data_enc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    id,
    userId,
    kind,
    accountId,
    encryptJson(userId, data),
    now,
    now,
  );
  return id;
}

function prune(userId: string, kind: string, keep: number) {
  const old = db
    .prepare<[string, string, number], { id: string }>('SELECT id FROM ai_memory WHERE user_id = ? AND kind = ? ORDER BY created_at DESC LIMIT -1 OFFSET ?')
    .all(userId, kind, keep);
  if (!old.length) return;
  const del = db.prepare('DELETE FROM ai_memory WHERE id = ? AND user_id = ?');
  for (const r of old) del.run(r.id, userId);
  deleteVectors(userId, old.map((r) => `mem:${r.id}`));
}

function accountOwned(userId: string, accountId: string): boolean {
  return !!db.prepare<[string, string], { x: number }>('SELECT 1 AS x FROM accounts WHERE id = ? AND user_id = ?').get(accountId, userId);
}

/* ───────────── Notes ───────────── */

export function listNotes(userId: string): AuraNote[] {
  return rows(userId, 'note', MAX_NOTES).map((r) => ({
    id: r.id,
    text: tryDecryptJson<NoteData>(userId, r.data_enc, { text: '' }).text,
    accountId: r.account_id,
    createdAt: r.created_at,
  }));
}

export function addNote(userId: string, text: string, accountId: string | null): AuraNote {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) throw new HttpError(400, 'Write something for AuraAI to remember');
  if (accountId && !accountOwned(userId, accountId)) throw new HttpError(404, 'Account not found');
  const count = db.prepare<[string], { n: number }>("SELECT COUNT(*) AS n FROM ai_memory WHERE user_id = ? AND kind = 'note'").get(userId)?.n ?? 0;
  if (count >= MAX_NOTES) throw new HttpError(400, `AuraAI can remember up to ${MAX_NOTES} notes — delete some first`);
  const id = insert(userId, 'note', accountId, { text: clean } satisfies NoteData);
  indexMissing(userId, [{ key: `mem:${id}`, text: clean }]);
  return { id, text: clean, accountId, createdAt: Date.now() };
}

export function deleteMemory(userId: string, id: string, kind: 'note' | 'lesson') {
  const res = db.prepare('DELETE FROM ai_memory WHERE id = ? AND user_id = ? AND kind = ?').run(id, userId, kind);
  if (!res.changes) throw new HttpError(404, kind === 'note' ? 'Note not found' : 'Lesson not found');
  deleteVectors(userId, [`mem:${id}`]);
}

/** Notes that apply to an account (its own plus the ones for every account); no account = all notes. */
export function notesFor(userId: string, accountId: string | null | undefined): AuraNote[] {
  return listNotes(userId).filter((n) => !accountId || !n.accountId || n.accountId === accountId);
}

/* ───────────── Lessons (teacher → student) ───────────── */

export interface StoredLesson extends LessonData {
  id: string;
  accountId: string;
  createdAt: number;
}

export function allLessons(userId: string): StoredLesson[] {
  return rows(userId, 'lesson', MAX_LESSONS)
    .map((r) => {
      const d = tryDecryptJson<LessonData | null>(userId, r.data_enc, null);
      return d && r.account_id ? { ...d, id: r.id, accountId: r.account_id, createdAt: r.created_at } : null;
    })
    .filter((x): x is StoredLesson => !!x);
}

export function listLessons(userId: string, limit = 50): AuraLesson[] {
  return allLessons(userId)
    .slice(0, limit)
    .map((l) => ({ id: l.id, accountId: l.accountId, subject: l.subject, from: l.from, text: l.text, model: l.model, createdAt: l.createdAt }));
}

/** Text used to match a lesson against new mail: what it answered, or what was asked for. */
export function lessonKeyText(l: Pick<LessonData, 'subject' | 'incomingText' | 'instruction'>): string {
  return `${l.subject}\n${l.incomingText || l.instruction || ''}`.slice(0, 2000);
}

/** Remember an AI draft; if it's sent (mostly as written or edited), it becomes a lesson. */
export function rememberDraft(userId: string, accountId: string | null, data: LessonData) {
  if (!accountId || !getSettings(userId).ai.auraLessons || !data.text.trim()) return;
  // One pending draft per message answered. Without this, clicking through the suggestions on a single email
  // inserts one row per click and the 30-row cap quietly evicts genuine drafts waiting to become lessons.
  if (data.replyTo) {
    for (const r of rows(userId, 'pending', MAX_PENDING)) {
      if (r.account_id !== accountId) continue;
      const prev = tryDecryptJson<LessonData | null>(userId, r.data_enc, null);
      if (prev?.replyTo === data.replyTo) db.prepare('DELETE FROM ai_memory WHERE id = ? AND user_id = ?').run(r.id, userId);
    }
  }
  insert(userId, 'pending', accountId, data);
  prune(userId, 'pending', MAX_PENDING);
}

function tokenSet(s: string) {
  return new Set(contentTokens(s));
}

/** How much of the draft's vocabulary made it into the sent text (0–1). */
export function overlap(draft: string, sent: string): number {
  const a = tokenSet(draft);
  if (!a.size) return 0;
  const b = tokenSet(sent);
  let hit = 0;
  for (const t of a) if (b.has(t)) hit++;
  return hit / a.size;
}

/**
 * Called for every outgoing message: if it matches a pending AI draft (same account, same message replied to, or
 * the same text), store what was SENT as a lesson — the user's edits are the correction the student learns from.
 */
export function learnFromSent(userId: string, row: Pick<MessageRow, 'id' | 'account_id' | 'in_reply_to_hash' | 'meta_enc' | 'body_enc'>): string | null {
  if (!getSettings(userId).ai.auraLessons) return null;
  db.prepare("DELETE FROM ai_memory WHERE user_id = ? AND kind = 'pending' AND created_at < ?").run(userId, Date.now() - PENDING_TTL_MS);
  const pending = rows(userId, 'pending', MAX_PENDING).filter((r) => r.account_id === row.account_id);
  if (!pending.length) return null;
  const body = tryDecryptJson<StoredBody | null>(userId, row.body_enc, null);
  const sent = body ? stripQuotedAndSignature(bodyText(body)).trim() : '';
  if (!sent) return null;
  let best: { r: Row; d: LessonData; score: number } | null = null;
  for (const r of pending) {
    const d = tryDecryptJson<LessonData | null>(userId, r.data_enc, null);
    if (!d) continue;
    let score = overlap(d.text, sent);
    if (d.replyToHash && d.replyToHash === row.in_reply_to_hash) score += 0.15;
    if (!best || score > best.score) best = { r, d, score };
  }
  if (!best || best.score < LESSON_MIN_OVERLAP) return null;
  db.prepare('DELETE FROM ai_memory WHERE id = ? AND user_id = ?').run(best.r.id, userId);
  const lesson: LessonData = { ...best.d, text: capText(sent, 2000) };
  const id = insert(userId, 'lesson', row.account_id, lesson);
  prune(userId, 'lesson', MAX_LESSONS);
  indexMissing(userId, [{ key: `mem:${id}`, text: lessonKeyText(lesson) }]);
  return id;
}

/* ───────────── Stats & housekeeping ───────────── */

export function countMemory(userId: string, kind: 'note' | 'lesson' | 'pending'): number {
  return db.prepare<[string, string], { n: number }>('SELECT COUNT(*) AS n FROM ai_memory WHERE user_id = ? AND kind = ?').get(userId, kind)?.n ?? 0;
}

export function auraStats(userId: string): AuraStats {
  const count = (kind: 'note' | 'lesson') => countMemory(userId, kind);
  let embeddedReplies = 0;
  let replies = 0;
  try {
    for (const k of loadVectors(userId).keys()) if (k.startsWith('pair:')) embeddedReplies++;
    const profile = db.prepare<[string], { data_enc: string }>("SELECT data_enc FROM ai_profiles WHERE user_id = ? AND scope = ''").get(userId);
    replies = profile ? (tryDecryptJson<{ pairs?: unknown[] } | null>(userId, profile.data_enc, null)?.pairs?.length ?? 0) : 0;
  } catch {
    /* stats are best-effort */
  }
  return { notes: count('note'), lessons: count('lesson'), embeddedReplies, replies };
}

export function forgetAura(userId: string, what: 'lessons' | 'vectors' | 'all') {
  if (what === 'lessons' || what === 'all') {
    const ids = db.prepare<[string], { id: string }>("SELECT id FROM ai_memory WHERE user_id = ? AND kind IN ('lesson', 'pending')").all(userId);
    db.prepare("DELETE FROM ai_memory WHERE user_id = ? AND kind IN ('lesson', 'pending')").run(userId);
    deleteVectors(userId, ids.map((r) => `mem:${r.id}`));
  }
  if (what === 'all') db.prepare("DELETE FROM ai_memory WHERE user_id = ? AND kind = 'note'").run(userId);
  if (what === 'vectors' || what === 'all') {
    db.prepare('DELETE FROM ai_vectors WHERE user_id = ?').run(userId);
    forgetVectors(userId);
  }
}
