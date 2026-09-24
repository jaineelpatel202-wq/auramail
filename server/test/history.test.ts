import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '../src/db';
import { getAccount, updateAccount } from '../src/services/accounts';
import { planBackfill } from '../src/services/mail/sync';
import { foldersNeedingHistory, resetFolderHistory } from '../src/services/store';
import { statusFor } from '../src/services/mail/status';
import { makeUser } from './fixtures';

const none = { has: () => false };
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** Run the walk to completion the way the sync loop does, and report every UID it asked for. */
function walk(server: number[], startCursor: number, limit: number, have = new Set<number>()) {
  const fetched: number[] = [];
  let cursor = startCursor;
  for (let pass = 0; pass < 1000; pass++) {
    const step = planBackfill(server, cursor, have, limit);
    for (const u of step.take) {
      fetched.push(u);
      have.add(u);
    }
    assert.ok(step.nextCursor < cursor, `pass ${pass}: the cursor must move down (${step.nextCursor} vs ${cursor})`);
    cursor = step.nextCursor;
    if (step.done) return { fetched, passes: pass + 1 };
  }
  assert.fail('the history walk never finished');
}

test('the walk takes the newest history first and hands the rest to the next pass', () => {
  const step = planBackfill(range(1, 1000), 1001, none, 400);
  assert.equal(step.take.length, 400);
  assert.equal(step.take[0], 601, 'newest first');
  assert.equal(step.take.at(-1), 1000);
  assert.equal(step.nextCursor, 601, 'the next pass starts below what this one took');
  assert.equal(step.done, false);
});

test('a mailbox bigger than one pass is downloaded completely, once each', () => {
  const server = range(1, 4321);
  const { fetched, passes } = walk(server, 4322, 500);
  assert.equal(fetched.length, 4321, 'every message arrived');
  assert.equal(new Set(fetched).size, 4321, 'and none of them twice');
  assert.deepEqual([...fetched].sort((a, b) => a - b), server);
  assert.equal(passes, 9);
});

test('messages already stored are skipped, and a folder with nothing older is finished immediately', () => {
  const have = new Set(range(900, 1000));
  const step = planBackfill(range(1, 1000), 1001, have, 500);
  assert.ok(!step.take.some((u) => have.has(u)), 'nothing is downloaded twice');
  assert.equal(step.take.at(-1), 899);

  const empty = planBackfill([], 1001, none, 500);
  assert.deepEqual(empty.take, []);
  assert.equal(empty.done, true);
  assert.equal(empty.nextCursor, 1);
});

test('the walk ignores UIDs at or above the cursor, and gaps in the UID space', () => {
  const step = planBackfill([5, 40, 41, 900, 1200, 1200], 100, none, 500);
  assert.deepEqual(step.take, [5, 40, 41], 'only what is below the cursor, de-duplicated');
  assert.equal(step.done, true);
});

test('a server that answers every search with the whole mailbox still terminates', () => {
  // Servers that reject SEARCH make AuraMail list every UID instead: the walk must not loop on that.
  const { fetched } = walk(range(1, 2000), 2001, 300);
  assert.equal(fetched.length, 2000);
});

test('changing the sync window asks the folders for their history again', async () => {
  const { userId, accountId, folderId } = await makeUser('history@example.com');
  const finished = () => db.prepare<[string], { backfill_done: number }>('SELECT backfill_done FROM folders WHERE id = ?').get(folderId)!.backfill_done;
  db.prepare('UPDATE folders SET backfill_done = 1, backfill_uid = 500, last_synced_at = ? WHERE id = ?').run(Date.now(), folderId);
  assert.equal(finished(), 1);

  updateAccount(userId, accountId, { color: '#112233' });
  assert.equal(finished(), 1, 'an unrelated edit leaves the history alone');

  updateAccount(userId, accountId, { syncDays: 365 });
  assert.equal(finished(), 0, 'a wider window means there may be more to fetch');
  assert.equal(
    db.prepare<[string], { backfill_uid: number }>('SELECT backfill_uid FROM folders WHERE id = ?').get(folderId)!.backfill_uid,
    500,
    'the walk resumes where it stopped instead of starting over',
  );

  // "Download all mail" is syncDays 0
  updateAccount(userId, accountId, { syncDays: 0 });
  assert.equal(getAccount(userId, accountId)!.syncDays, 0);
});

test('status reports folders whose history is still coming, and only once they have synced', async () => {
  const { userId, accountId, folderId } = await makeUser('pending@example.com');
  assert.equal(statusFor(userId, accountId)!.sync.historyPending, 0, 'a folder that never synced says nothing about its history');

  db.prepare('UPDATE folders SET last_synced_at = ?, backfill_done = 0 WHERE id = ?').run(Date.now(), folderId);
  assert.equal(statusFor(userId, accountId)!.sync.historyPending, 1);

  db.prepare('UPDATE folders SET backfill_done = 1 WHERE id = ?').run(folderId);
  assert.equal(statusFor(userId, accountId)!.sync.historyPending, 0);

  resetFolderHistory(userId, accountId);
  assert.equal(statusFor(userId, accountId)!.sync.historyPending, 1);

  // Gmail's All Mail is never synced on its own — it must not hold the count open forever.
  db.prepare("UPDATE folders SET special_use = 'all' WHERE id = ?").run(folderId);
  assert.equal(statusFor(userId, accountId)!.sync.historyPending, 0);
  db.prepare("UPDATE folders SET special_use = 'inbox', selectable = 0 WHERE id = ?").run(folderId);
  assert.equal(statusFor(userId, accountId)!.sync.historyPending, 0, 'and neither do folders that cannot be opened');
});

test('only folders that have synced and still owe history are offered to the background walk', async () => {
  const { userId, accountId, folderId } = await makeUser('bg@example.com');
  const mark = (sql: string, ...args: (string | number | null)[]) => db.prepare(sql).run(...args, folderId);

  assert.deepEqual(foldersNeedingHistory(userId, accountId), [], 'a folder that never synced has nothing to walk');

  mark('UPDATE folders SET last_synced_at = ?, backfill_done = 0 WHERE id = ?', Date.now());
  assert.deepEqual(foldersNeedingHistory(userId, accountId), [folderId]);

  mark('UPDATE folders SET backfill_done = 1 WHERE id = ?');
  assert.deepEqual(foldersNeedingHistory(userId, accountId), [], 'finished folders drop out');

  // Gmail's All Mail is never synced on its own, and an unselectable folder cannot be opened at all.
  mark("UPDATE folders SET backfill_done = 0, special_use = 'all' WHERE id = ?");
  assert.deepEqual(foldersNeedingHistory(userId, accountId), []);
  mark("UPDATE folders SET special_use = 'inbox', selectable = 0 WHERE id = ?");
  assert.deepEqual(foldersNeedingHistory(userId, accountId), []);
  mark('UPDATE folders SET selectable = 1 WHERE id = ?');
  assert.deepEqual(foldersNeedingHistory(userId, accountId), [folderId]);
});

test('the walk stops between slices as soon as new mail is waiting', () => {
  // planBackfill is pure, so the yield rule is checked the way the sync loop applies it: decide, ingest, then
  // ask whether to carry on. What matters is that a yield never loses the cursor.
  const server = range(1, 3000);
  let newMailWaiting = false;
  const have = new Set<number>();
  let cursor = 3001;
  let slices = 0;
  while (true) {
    const step = planBackfill(server, cursor, have, 500);
    step.take.forEach((u) => have.add(u));
    cursor = step.nextCursor;
    slices++;
    if (step.done) break;
    if (newMailWaiting) break;
    if (slices === 2) newMailWaiting = true; // new mail arrives mid-walk
  }
  assert.equal(slices, 3, 'it finished the slice in hand, then gave way');
  assert.ok(have.size < 3000, 'and left the rest for later');

  // Resuming from the saved cursor picks up exactly where it stopped, with nothing fetched twice.
  const before = have.size;
  while (true) {
    const step = planBackfill(server, cursor, have, 500);
    for (const u of step.take) {
      assert.ok(!have.has(u), `uid ${u} was already downloaded`);
      have.add(u);
    }
    cursor = step.nextCursor;
    if (step.done) break;
  }
  assert.equal(have.size, 3000, 'everything arrives in the end');
  assert.ok(have.size > before);
});
