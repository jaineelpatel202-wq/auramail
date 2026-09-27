/**
 * Blind-index maintenance: message rows → HMAC'd tokens in `search_index`.
 * Indexing is queued and drained in batches (one transaction per batch — far fewer WAL commits/checkpoints
 * than one per message) so a large initial sync never blocks the event loop for long.
 */
import { db, tx } from '../../db';
import { searchToken, tryDecryptJson } from '../../crypto/cipher';
import { decodeMeta, type MessageRow, type StoredBody } from '../store';
import { bodyText, stripQuotedAndSignature } from '../ai/text';
import { MARKER_BODY, MARKER_HEAD, messageTokens } from './tokenize';

const queue = new Map<string, string>(); // messageId → userId
let draining = false;
/*
 * Messages tokenised per drain, before the event loop gets a turn.
 *
 * Tokenising decrypts a body, splits it into words and HMACs every distinct one, so a long email is thousands of
 * hashes. This used to be 50 messages at a time — tens of thousands of hashes in one uninterruptible run on the
 * single thread that also answers every HTTP request. `drain` already yields between batches; the batch was
 * simply too big for that to be often enough on a modest host.
 */
const BATCH = 12;

/** Tokens (HMAC'd with the user's search key via `searchToken`) for one stored message, or null when it no longer exists. */
function hashedTokensFor(userId: string, messageId: string): Buffer[] | null {
  const row = db
    .prepare<[string, string], Pick<MessageRow, 'id' | 'meta_enc' | 'body_enc'>>('SELECT id, meta_enc, body_enc FROM messages WHERE id = ? AND user_id = ?')
    .get(messageId, userId);
  if (!row) return null;
  const meta = decodeMeta(userId, row);
  const body = row.body_enc ? tryDecryptJson<StoredBody>(userId, row.body_enc, { html: null, text: null }) : null;
  const tokens = messageTokens({
    subject: meta.subject,
    from: meta.from,
    to: meta.to,
    cc: meta.cc,
    bcc: meta.bcc,
    attachments: meta.attachments,
    // Quoted reply history is indexed with the original message; skipping it keeps the index lean on long threads
    bodyText: body ? stripQuotedAndSignature(bodyText(body)) : null,
  });
  const hashed: Buffer[] = [];
  for (const t of tokens) hashed.push(searchToken(userId, t));
  return hashed;
}

/** Index several messages of one user in a single transaction. Returns how many were indexed. */
export function indexMessagesNow(userId: string, messageIds: string[]): number {
  const work: { id: string; tokens: Buffer[] }[] = [];
  for (const id of messageIds) {
    try {
      const tokens = hashedTokensFor(userId, id);
      if (tokens) work.push({ id, tokens });
    } catch (err) {
      console.error('[search] tokenize failed', id, (err as Error).message);
    }
  }
  if (work.length === 0) return 0;
  const del = db.prepare('DELETE FROM search_index WHERE message_id = ?');
  const ins = db.prepare('INSERT OR IGNORE INTO search_index (user_id, token, message_id) VALUES (?, ?, ?)');
  tx(() => {
    for (const w of work) {
      // re-indexing (body fetched later, tokenizer upgrade) replaces the previous token set
      del.run(w.id);
      for (const t of w.tokens) ins.run(userId, t, w.id);
    }
  });
  return work.length;
}

/** Index one message synchronously. Returns 1 when indexed, 0 when the message is gone. */
export function indexMessageNow(userId: string, messageId: string): number {
  return indexMessagesNow(userId, [messageId]);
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
    const byUser = new Map<string, string[]>();
    let n = 0;
    for (const [messageId, userId] of queue) {
      queue.delete(messageId);
      let list = byUser.get(userId);
      if (!list) byUser.set(userId, (list = []));
      list.push(messageId);
      if (++n >= BATCH) break;
    }
    for (const [userId, ids] of byUser) {
      try {
        indexMessagesNow(userId, ids);
      } catch (err) {
        console.error('[search] index batch failed', (err as Error).message);
      }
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
    // Walk messages in id order with a cursor so each row is checked once (no quadratic re-scans)
    const scanStmt = db.prepare<[string, string, number], { id: string; has_body: number }>(
      'SELECT id, body_enc IS NOT NULL AS has_body FROM messages WHERE user_id = ? AND id > ? ORDER BY id LIMIT ?',
    );
    const markerStmt = db.prepare<[string, Buffer, string], { x: number }>('SELECT 1 AS x FROM search_index WHERE user_id = ? AND token = ? AND message_id = ?');
    let cursor = '';
    let pending: string[] = [];
    const flush = async () => {
      if (!pending.length) return;
      total += indexMessagesNow(userId, pending);
      pending = [];
      await yieldLoop();
    };
    for (;;) {
      const batch = scanStmt.all(userId, cursor, 500);
      if (batch.length === 0) break;
      cursor = batch[batch.length - 1].id;
      for (const row of batch) {
        const indexed = !!markerStmt.get(userId, head, row.id);
        const bodyIndexed = !row.has_body || !!markerStmt.get(userId, bodyMarker, row.id);
        if (indexed && bodyIndexed) continue;
        pending.push(row.id);
        if (pending.length >= BATCH) await flush();
      }
      await flush();
      await yieldLoop();
    }
  }
  return total;
}
