/** OWNER: Agent C (AI, search, attachments). Subscribe to bus 'message:stored' and maintain the blind search index. */
import { bus } from '../../lib/bus';
import { db } from '../../db';
import { backfillIndex, enqueueIndex } from './indexer';

export { searchMessages, parseSearchQuery, executeSearch, intersectGroups, intersectTokens, groupIds, postingIds, tokenCount, phraseKey } from './query';
export { indexMessageNow, enqueueIndex } from './indexer';

let started = false;
let backfillRunning = false;

async function runBackfill(reason: string) {
  if (backfillRunning) return;
  backfillRunning = true;
  const t0 = Date.now();
  try {
    const n = await backfillIndex();
    if (n > 0) console.log(`[search] indexed ${n} message(s) (${reason}) in ${Date.now() - t0}ms`);
  } catch (err) {
    console.error('[search] backfill failed', err);
  } finally {
    backfillRunning = false;
  }
}

export async function startSearch(): Promise<void> {
  if (started) return;
  started = true;

  bus.on('message:stored', ({ userId, messageId }) => {
    enqueueIndex(userId, messageId);
  });

  bus.on('user:deleted', ({ userId }) => {
    db.prepare('DELETE FROM search_index WHERE user_id = ?').run(userId);
  });

  bus.on('data:flushed', ({ userId, scope }) => {
    if (scope === 'mail' || scope === 'everything') {
      // messages are gone (trigger removes their rows) — drop any orphans too
      db.prepare('DELETE FROM search_index WHERE user_id = ? AND message_id NOT IN (SELECT id FROM messages WHERE user_id = ?)').run(userId, userId);
    }
  });

  // Catch up in the background: messages stored before this process started, and bodies fetched later on demand.
  setTimeout(() => void runBackfill('startup'), 1500).unref();
  setInterval(() => void runBackfill('periodic'), 5 * 60_000).unref();
}
