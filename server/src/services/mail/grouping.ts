/**
 * One-time regrouping of mail stored before conversations grouped by subject + participant (see store.resolveThread).
 *  1. Fill message_addresses for existing messages.
 *  2. Merge conversations that share a normalized subject and a participant (not the user's own addresses)
 *     with emails no more than GROUPING_WINDOW_MS apart.
 * Idempotent and batched, so it can run in the background after the server starts and simply re-runs if the
 * process stops before it finishes.
 */
import { db, tx } from '../../db';
import { publish } from '../../realtime/hub';
import { getAppConfig, setAppConfig } from '../platform/appConfig';
import { decodeMeta, GROUPING_WINDOW_MS, groupsBySubject, ownAddressHashes, participantHashes } from '../store';

const DONE_KEY = 'jobs.conversationGrouping.v1';
const BATCH = 300;
const yieldToServer = () => new Promise<void>((resolve) => setImmediate(resolve));

export function startConversationRegrouping() {
  if (getAppConfig<boolean>(DONE_KEY)) return;
  runConversationRegrouping().catch((err) => console.error('[grouping] regrouping failed', err));
}

export async function runConversationRegrouping(): Promise<number> {
  let merged = 0;
  for (const { id: userId } of db.prepare<[], { id: string }>('SELECT id FROM users').all()) {
    await backfillAddresses(userId);
    const n = mergeConversations(userId);
    if (n > 0) publish(userId, { type: 'mail:updated' });
    merged += n;
    await yieldToServer();
  }
  setAppConfig(DONE_KEY, true);
  if (merged > 0) console.log(`[grouping] merged ${merged} conversation(s) by subject and participant`);
  return merged;
}

async function backfillAddresses(userId: string) {
  let after = '';
  for (;;) {
    const rows = db
      .prepare<[string, string, number], { id: string; meta_enc: string }>('SELECT id, meta_enc FROM messages WHERE user_id = ? AND id > ? ORDER BY id LIMIT ?')
      .all(userId, after, BATCH);
    if (rows.length === 0) return;
    tx(() => {
      const stmt = db.prepare('INSERT OR IGNORE INTO message_addresses (message_id, user_id, addr_hash) VALUES (?, ?, ?)');
      for (const row of rows) {
        const meta = decodeMeta(userId, row);
        if (!groupsBySubject(meta)) continue;
        for (const hash of participantHashes(userId, meta)) stmt.run(row.id, userId, hash);
      }
    });
    after = rows[rows.length - 1].id;
    await yieldToServer();
  }
}

/** Returns how many conversations were folded into another one. */
export function mergeConversations(userId: string): number {
  const own = ownAddressHashes(userId);
  const parent = new Map<string, string>();
  const find = (thread: string): string => {
    let root = thread;
    while (parent.has(root) && parent.get(root) !== root) root = parent.get(root)!;
    for (let t = thread; t !== root; ) {
      const next = parent.get(t)!;
      parent.set(t, root);
      t = next;
    }
    return root;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    // Keep the older conversation id (ids are time-prefixed).
    if (ra < rb) parent.set(rb, ra);
    else parent.set(ra, rb);
  };

  let prev: { thread_id: string; subject_hash: string; addr_hash: string; date: number } | undefined;
  const rows = db
    .prepare<[string], { thread_id: string; subject_hash: string; addr_hash: string; date: number }>(
      `SELECT m.thread_id, m.subject_hash, a.addr_hash, m.date
       FROM messages m JOIN message_addresses a ON a.message_id = m.id
       WHERE m.user_id = ? AND m.subject_hash IS NOT NULL
       ORDER BY m.subject_hash, a.addr_hash, m.date`,
    )
    .iterate(userId);
  for (const row of rows) {
    if (own.has(row.addr_hash)) continue;
    if (prev && prev.subject_hash === row.subject_hash && prev.addr_hash === row.addr_hash && row.date - prev.date <= GROUPING_WINDOW_MS) {
      union(prev.thread_id, row.thread_id);
    }
    prev = row;
  }

  const moves = [...parent.keys()].map((thread) => [thread, find(thread)] as const).filter(([thread, root]) => thread !== root);
  if (moves.length === 0) return 0;
  tx(() => {
    const stmt = db.prepare('UPDATE messages SET thread_id = ? WHERE user_id = ? AND thread_id = ?');
    for (const [thread, root] of moves) stmt.run(root, userId, thread);
  });
  return moves.length;
}
