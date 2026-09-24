import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapLimit } from '../src/services/mail/util';
import { getSettings, updateSettings } from '../src/services/settings';
import { makeUser } from './fixtures';

test('mapLimit runs several at once but never more than the limit, and visits every item', async () => {
  const items = Array.from({ length: 25 }, (_, i) => i);
  let inFlight = 0;
  let peak = 0;
  const seen: number[] = [];
  await mapLimit(items, 4, async (n) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 1));
    seen.push(n);
    inFlight--;
  });
  assert.equal(seen.length, items.length);
  assert.deepEqual([...seen].sort((a, b) => a - b), items);
  assert.equal(peak, 4, 'exactly the limit, so a slow message cannot stall the rest or flood memory');
  assert.equal(inFlight, 0);
});

test('mapLimit still works for one item, an empty list, and a limit of one', async () => {
  const order: number[] = [];
  await mapLimit([], 4, async () => order.push(-1));
  assert.deepEqual(order, []);
  await mapLimit([7], 4, async (n) => void order.push(n));
  assert.deepEqual(order, [7]);
  await mapLimit([1, 2, 3], 1, async (n) => {
    await new Promise((r) => setTimeout(r, 3 - n));
    order.push(n);
  });
  assert.deepEqual(order, [7, 1, 2, 3], 'a limit of one stays strictly in order');
});

test('a failure in one item does not lose the others', async () => {
  const done: number[] = [];
  await assert.rejects(
    mapLimit([1, 2, 3, 4], 2, async (n) => {
      if (n === 2) throw new Error('boom');
      done.push(n);
    }),
    /boom/,
  );
  assert.ok(done.includes(1), 'work already finished is kept');
});

test('the new reading and appearance settings have safe defaults and reject anything else', async () => {
  const { userId } = await makeUser('prefs@example.com');
  const initial = getSettings(userId);
  assert.equal(initial.reading.threadOrder, 'newest', 'the latest reply is on top unless asked otherwise');
  assert.equal(initial.appearance.surface, 'glass');

  const changed = updateSettings(userId, { reading: { threadOrder: 'oldest' }, appearance: { surface: 'solid' } });
  assert.equal(changed.reading.threadOrder, 'oldest');
  assert.equal(changed.appearance.surface, 'solid');

  const junk = updateSettings(userId, {
    reading: { threadOrder: 'sideways' as 'newest' },
    appearance: { surface: 'hologram' as 'glass' },
  });
  assert.equal(junk.reading.threadOrder, 'newest');
  assert.equal(junk.appearance.surface, 'glass');
});
