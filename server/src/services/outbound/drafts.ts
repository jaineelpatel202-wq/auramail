/**
 * OWNER: Agent B. Local drafts (encrypted Partial<SendRequest>).
 */
import type { Draft, SendRequest } from '@shared/types';
import { db } from '../../db';
import { encryptJson, tryDecryptJson } from '../../crypto/cipher';
import { newId } from '../../lib/ids';
import { HttpError } from '../../lib/http';
import { getAccount } from '../accounts';

interface DraftRow {
  id: string;
  user_id: string;
  account_id: string | null;
  data_enc: string;
  created_at: number;
  updated_at: number;
}

function toDraft(userId: string, row: DraftRow): Draft {
  return {
    id: row.id,
    accountId: row.account_id,
    request: tryDecryptJson<Partial<SendRequest>>(userId, row.data_enc, {}),
    updatedAt: row.updated_at,
  };
}

function checkAccount(userId: string, accountId: string | null | undefined): string | null {
  if (!accountId) return null;
  if (!getAccount(userId, accountId)) throw new HttpError(404, 'Account not found');
  return accountId;
}

export function listDrafts(userId: string): Draft[] {
  return db
    .prepare<[string], DraftRow>('SELECT * FROM drafts WHERE user_id = ? ORDER BY updated_at DESC')
    .all(userId)
    .map((r) => toDraft(userId, r));
}

export function getDraft(userId: string, id: string): Draft | null {
  const row = db.prepare<[string, string], DraftRow>('SELECT * FROM drafts WHERE id = ? AND user_id = ?').get(id, userId);
  return row ? toDraft(userId, row) : null;
}

export function createDraft(userId: string, accountId: string | null | undefined, request: Partial<SendRequest>): Draft {
  const acc = checkAccount(userId, accountId);
  const id = newId();
  const ts = Date.now();
  db.prepare('INSERT INTO drafts (id, user_id, account_id, data_enc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    userId,
    acc,
    encryptJson(userId, { ...request, draftId: id }),
    ts,
    ts,
  );
  return getDraft(userId, id)!;
}

export function updateDraft(userId: string, id: string, accountId: string | null | undefined, request: Partial<SendRequest>): Draft {
  const acc = checkAccount(userId, accountId);
  const r = db
    .prepare('UPDATE drafts SET account_id = ?, data_enc = ?, updated_at = ? WHERE id = ? AND user_id = ?')
    .run(acc, encryptJson(userId, { ...request, draftId: id }), Date.now(), id, userId);
  if (r.changes === 0) throw new HttpError(404, 'Draft not found');
  return getDraft(userId, id)!;
}

export function deleteDraft(userId: string, id: string): boolean {
  return db.prepare('DELETE FROM drafts WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
}
