import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ImapFlow } from 'imapflow';
import { ImapPool } from '../src/services/mail/pool';

/**
 * A person's click must not queue behind the sync.
 *
 * Each account gets two connections. The sync of new mail holds one for its whole walk over every folder; the walk
 * back through history takes the other the moment the sync is done. Both are retriggered by every push from the
 * server, so on a busy mailbox they are rarely both free — and a request to open an attachment, which took the next
 * place in the same queue, sat behind them for over a minute. The host's proxy gives up at sixty seconds.
 *
 * So background work may hold at most one connection: the other is always within one interactive request of free.
 */

function fakeClient(): ImapFlow {
  return { usable: true, noop: async () => undefined } as unknown as ImapFlow;
}

class TestPool extends ImapPool {
  opened = 0;
  protected override async open(): Promise<ImapFlow> {
    this.opened++;
    return fakeClient();
  }
}

const tick = () => new Promise((r) => setTimeout(r, 5));

/** A lease that reports whether it has been granted yet. */
function hold(pool: ImapPool, opts?: { background: boolean }) {
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  const state = { granted: false, done: false, release };
  const run = pool.use(async () => {
    state.granted = true;
    await released;
  }, opts);
  void run.finally(() => (state.done = true));
  return { ...state, run, get granted() { return state.granted; }, get done() { return state.done; } };
}

test('a second background lease waits while the first is held, so one connection stays free for people', async () => {
  const pool = new TestPool('u', 'a');
  const sync = hold(pool, { background: true });
  const history = hold(pool, { background: true });
  await tick();
  assert.equal(sync.granted, true, 'the sync gets a connection');
  assert.equal(history.granted, false, 'the history walk waits: it would have taken the last connection');

  const click = hold(pool);
  await tick();
  assert.equal(click.granted, true, 'the click gets the free connection at once');
  assert.equal(pool.opened, 2);

  click.release();
  await click.run;
  await tick();
  assert.equal(history.granted, false, 'still waiting: the sync holds the one background slot');

  sync.release();
  await sync.run;
  await tick();
  assert.equal(history.granted, true, 'and runs once the sync has let go');
  history.release();
  await history.run;
});

test('a click that arrives while both connections are held is served before a queued background lease', async () => {
  const pool = new TestPool('u', 'a');
  const sync = hold(pool, { background: true });
  const first = hold(pool);
  await tick();
  assert.equal(first.granted, true);
  const nextSync = hold(pool, { background: true });
  const click = hold(pool);
  await tick();
  assert.equal(click.granted, false, 'both connections are busy');

  first.release();
  await first.run;
  await tick();
  assert.equal(click.granted, true, 'the connection goes to the person, not the queued sync');
  assert.equal(nextSync.granted, false);

  click.release();
  await click.run;
  sync.release();
  await sync.run;
  await tick();
  assert.equal(nextSync.granted, true, 'the queued sync runs when a background slot and a connection are both free');
  nextSync.release();
  await nextSync.run;
});

test('without any background work, two interactive requests use both connections', async () => {
  const pool = new TestPool('u', 'a');
  const a = hold(pool);
  const b = hold(pool);
  await tick();
  assert.equal(a.granted, true);
  assert.equal(b.granted, true);
  a.release();
  b.release();
  await Promise.all([a.run, b.run]);
});
