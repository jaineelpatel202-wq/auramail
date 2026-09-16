/**
 * Blind-index maintenance: message rows → HMAC'd tokens in `search_index`.
 * Indexing is queued and drained in small batches so a large initial sync never blocks the event loop.
 */
import { db, tx } from '../../db';
import { searchToken, tryDecryptJson } from '../../crypto/cipher';
import { decodeMeta, type MessageRow, type StoredBody } from '../store';
import { bodyText } from '../ai/text';
import { MARKER_BODY, MARKER_HEAD, messageTokens } from './tokenize';

const queue = new Map<string, string>(); // messageId → userId
let draining = false;
const BATCH = 40;

const insertStmt = () => db.prepare('INSERT OR IGNORE INTO search_index (user_id, token, message_id) VALUES (?, ?, ?)');

/** Index one message synchronously. Returns number of tokens written (0 when the message is gone). */
export function indexMessageNow(userId: string, messageId: string): number {
  const row = db
    .prepare<[string, string], Pick<MessageRow, 'id' | 'meta_enc' | 'body_enc'>>('SELECT id, meta_enc, body_enc FROM messages WHERE id = ? AND user_id = ?')
    .get(messageId, userId);
  if (!row) return 0;
  const meta = decodeMeta(userId, row);
  const body = row.body_enc ? tryDecryptJson<StoredBody>(userId, row.body_enc, { html: null, text: null }) : null;
  const tokens = messageTokens({
    subject: meta.subject,
    from: meta.from,
    to: meta.to,
    cc: meta.cc,
    bcc: meta.bcc,
    attachments: meta.attachments,
    bodyText: body ? bodyText(body) : null,
  });
  const stmt = insertStmt();
  tx(() => {
    for (const t of tokens) stmt.run(userId, searchToken(userId, t), messageId);
  });
  return tokens.size;
}

export function enqueueIndex(userId: string, messageId: string) {
  queue.set(messageId, userId);
  if (!draining) {
    draining = true;
    setImmediate(drain);
  }
}

function drain() {
  try {
    let n = 0;
    for (const [messageId, userId] of queue) {
      queue.delete(messageId);
      try {
        indexMessageNow(userId, messageId);
      } catch (err) {
        console.error('[search] index failed', messageId, (err as Error).message);
      }
      if (++n >= BATCH) break;
    }
  } finally {
    if (queue.size > 0) setImmediate(drain);
    else draining = false;
  }
}

export function pendingIndexCount() {
  return queue.size;
}

const yieldLoop = () => new Promise<void>((r) => setImmediate(r));

/**
 * Index messages that have no index rows yet, or whose body arrived after the header-only index.
 * Runs per user, batch by batch, yielding to the event loop between batches.
 */
export async function backfillIndex(): Promise<number> {
  let total = 0;
  const users = db.prepare<[], { user_id: string }>('SELECT DISTINCT user_id FROM messages').all();
  for (const { user_id: userId } of users) {
    let head: Buffer;
    let bodyMarker: Buffer;
    try {
      head = searchToken(userId, MARKER_HEAD);
      bodyMarker = searchToken(userId, MARKER_BODY);
    } catch {
      continue; // user without keys (deleted concurrently)
    }
    const missingStmt = db.prepare<[string, Buffer, string, Buffer, number], { id: string }>(
      `SELECT m.id FROM messages m
       WHERE m.user_id = ?
         AND (NOT EXISTS (SELECT 1 FROM search_index s WHERE s.user_id = m.user_id AND s.token = ? AND s.message_id = m.id)
              OR (m.body_enc IS NOT NULL AND NOT EXISTS (SELECT 1 FROM search_index s WHERE s.user_id = ? AND s.token = ? AND s.message_id = m.id)))
       LIMIT ?`,
    );
    const failed = new Set<string>();
    for (;;) {
      const ids = missingStmt.all(userId, head, userId, bodyMarker, 200 + failed.size).map((r) => r.id).filter((id) => !failed.has(id));
      if (ids.length === 0) break;
      for (const id of ids) {
        try {
          if (indexMessageNow(userId, id) === 0) failed.add(id);
          else total++;
        } catch (err) {
          failed.add(id);
          console.error('[search] backfill failed', id, (err as Error).message);
        }
      }
      await yieldLoop();
    }
  }
  return total;
}
