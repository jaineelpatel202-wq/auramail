import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Lane, smtpLane } from '../src/services/outbound/lane';

/**
 * A send never stacks behind the periodic SMTP checks.
 *
 * Three accounts on one server checked SMTP at the same instant and each took three times as long as one alone;
 * a send that landed among them waited past its connection timeout and came back as "Retrying". The lane runs one
 * conversation per server at a time, and a send goes ahead of any check still waiting.
 */

function job(lane: Lane, log: string[], name: string, background = false) {
  let release!: () => void;
  const done = new Promise<void>((r) => (release = r));
  const run = lane.run(async () => {
    log.push(`start ${name}`);
    await done;
    log.push(`end ${name}`);
  }, { background });
  return { release, run };
}

const tick = () => new Promise((r) => setTimeout(r, 2));

test('one conversation at a time, and a send goes ahead of waiting checks', async () => {
  const lane = new Lane();
  const log: string[] = [];
  const check1 = job(lane, log, 'check1', true);
  const check2 = job(lane, log, 'check2', true);
  const check3 = job(lane, log, 'check3', true);
  await tick();
  assert.deepEqual(log, ['start check1'], 'the other checks wait their turn');

  const send = job(lane, log, 'send');
  await tick();
  assert.equal(lane.waiting, 3);

  check1.release();
  await check1.run;
  await tick();
  assert.deepEqual(log.slice(-2), ['end check1', 'start send'], 'the send is next, not the checks queued before it');

  send.release();
  await send.run;
  await tick();
  assert.equal(log[log.length - 1], 'start check2', 'then the checks resume in order');
  check2.release();
  await check2.run;
  await tick();
  check3.release();
  await check3.run;
  assert.deepEqual(log.filter((l) => l.startsWith('start')), ['start check1', 'start send', 'start check2', 'start check3']);
});

test('nothing slips in between one conversation ending and the next starting', async () => {
  const lane = new Lane();
  const log: string[] = [];
  const a = job(lane, log, 'a');
  const b = job(lane, log, 'b');
  await tick();
  a.release();
  await a.run;
  // Synchronously after `a` finished: `b` must already own the lane.
  const c = job(lane, log, 'c');
  await tick();
  assert.deepEqual(log, ['start a', 'end a', 'start b']);
  b.release();
  await b.run;
  await tick();
  assert.equal(log[log.length - 1], 'start c');
  c.release();
  await c.run;
});

test('the lane is per server, case-insensitively', () => {
  assert.equal(smtpLane('smtp.hosts.co.uk'), smtpLane('SMTP.hosts.co.uk '));
  assert.notEqual(smtpLane('smtp.hosts.co.uk'), smtpLane('smtp.gmail.com'));
});
