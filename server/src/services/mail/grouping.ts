/**
 * One-time regrouping of mail stored before conversations grouped by subject + participant (see store.resolveThread).
 *  1. Fill message_addresses for existing messages.
 *  2. Merge conversations that share a normalized subject and a participant (not the user's own addresses)
 *     with emails no more than GROUPING_WINDOW_MS apart — within one linked account only.
 *  3. Split conversations that earlier grouping mixed across linked accounts, so each account keeps its own.
 * Idempotent and batched, so it can run in the background after the server starts and simply re-runs if the
 * process stops before it finishes.
 */
import { db, tx } from '../../db';
import { newId } from '../../lib/ids';
import { publish } from '../../realtime/hub';
import { getAppConfig, setAppConfig } from '../platform/appConfig';
import { decodeMeta, GROUPING_WINDOW_MS, groupsBySubject, ownAddressHashes, participantHashes } from '../store';

const DONE_KEY = 'jobs.conversationGrouping.v1';
const SPLIT_DONE_KEY = 'jobs.conversationAccountSplit.v1';
const BATCH = 300;
const yieldToServer = () => new Promise<void>((resolve) => setImmediate(resolve));

export function startConversationRegrouping() {
  void (async () => {
    if (!getAppConfig<boolean>(DONE_KEY)) await runConversationRegrouping();
    if (!getAppConfig<boolean>(SPLIT_DONE_KEY)) await runAccountSplit();
  })().catch((err) => console.error('[grouping] regrouping failed', err));
}

/** Give every linked account its own conversations again (they were once grouped across accounts). */
export async function runAccountSplit(): Promise<number> {
  let split = 0;
  for (const { id: userId } of db.prepare<[], { id: string }>('SELECT id FROM users').all()) {
    const n = splitConversationsByAccount(userId);
    if (n > 0) publish(userId, { type: 'mail:updated' });
    split += n;
    await yieldToServer();
  }
  setAppConfig(SPLIT_DONE_KEY, true);
  if (split > 0) console.log(`[grouping] separated ${split} conversation(s) that mixed linked accounts`);
  return split;
}

/**
 * Conversations holding mail from more than one linked account are split: the account with the oldest email keeps
 * the conversation id, every other account's emails move together into a new conversation of their own.
 * Returns how many conversations were split.
 */
export function splitConversationsByAccount(userId: string): number {
  const mixed = db
    .prepare<[string], { thread_id: string }>('SELECT thread_id FROM messages WHERE user_id = ? GROUP BY thread_id HAVING COUNT(DISTINCT account_id) > 1')
    .all(userId);
  if (mixed.length === 0) return 0;
  const accountsOf = db.prepare<[string, string], { account_id: string }>(
    'SELECT account_id FROM messages WHERE user_id = ? AND thread_id = ? GROUP BY account_id ORDER BY MIN(date), account_id',
  );
  // `+account_id`: stay on the conversation index instead of scanning the account's whole mailbox per update.
  const move = db.prepare('UPDATE messages SET thread_id = ? WHERE user_id = ? AND thread_id = ? AND +account_id = ?');
  tx(() => {
    for (const { thread_id } of mixed) {
      const [, ...others] = accountsOf.all(userId, thread_id);
      for (const { account_id } of others) move.run(newId(), userId, thread_id, account_id);
    }
  });
  return mixed.length;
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

  type Row = { account_id: string; thread_id: string; subject_hash: string; addr_hash: string; date: number };
  let prev: Row | undefined;
  const rows = db
    .prepare<[string], Row>(
      `SELECT m.account_id, m.thread_id, m.subject_hash, a.addr_hash, m.date
       FROM messages m JOIN message_addresses a ON a.message_id = m.id
       WHERE m.user_id = ? AND m.subject_hash IS NOT NULL
       ORDER BY m.account_id, m.subject_hash, a.addr_hash, m.date`,
    )
    .iterate(userId);
  for (const row of rows) {
    if (own.has(row.addr_hash)) continue;
    // Conversations never span linked accounts.
    if (
      prev &&
      prev.account_id === row.account_id &&
      prev.subject_hash === row.subject_hash &&
      prev.addr_hash === row.addr_hash &&
      row.date - prev.date <= GROUPING_WINDOW_MS
    ) {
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
