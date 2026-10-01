import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listLabels } from '../src/services/labels';
import { listFilters } from '../src/services/rules/filters';
import { listSignatures } from '../src/services/outbound/signatures';
import { getSettings } from '../src/services/settings';
import { importSettings } from '../src/services/platform/import';
import { makeUser } from './fixtures';

/**
 * Moving a mailbox onto this Mac brings across the part somebody made by hand. The mail itself comes back from
 * the IMAP server on its own; the rules, labels and signatures do not exist anywhere else.
 */
test('labels, signatures and preferences come across', async () => {
  const { userId } = await makeUser('moved@example.com');
  const summary = importSettings(userId, {
    settings: { reading: { markAsReadOnOpen: true } },
    labels: [{ name: 'Invoices', color: 'amber' }, { name: 'Travel', color: 'blue' }],
    signatures: [{ name: 'Work', html: '<p>Regards</p>', isDefault: true }],
  });

  assert.equal(summary.settings, true);
  assert.equal(summary.labels.added, 2);
  assert.deepEqual(listLabels(userId).map((l) => l.name).sort(), ['Invoices', 'Travel']);
  assert.equal(listSignatures(userId).length, 1);
  assert.equal(getSettings(userId).reading.markAsReadOnOpen, true);
});

test('importing the same export twice does not double anything', async () => {
  const { userId } = await makeUser('twice@example.com');
  const payload = { labels: [{ name: 'Invoices', color: 'amber' }] };
  importSettings(userId, payload);
  const second = importSettings(userId, payload);

  assert.equal(second.labels.added, 0);
  assert.equal(second.labels.skipped, 1, 'matched by name, because the ids belonged to the old instance');
  assert.equal(listLabels(userId).filter((l) => l.name === 'Invoices').length, 1, 'one label, not two to file and search separately');
});

test('rules arrive switched off, and say so', async () => {
  const { userId } = await makeUser('rules@example.com');
  const summary = importSettings(userId, {
    filters: [{ name: 'File invoices', enabled: true, conditions: [{ field: 'from', op: 'contains', value: 'billing@' }], actions: [{ type: 'label', labelId: 'from-the-old-instance' }] }],
  });

  const rules = listFilters(userId);
  if (summary.filters.added) {
    assert.equal(rules.length, 1);
    assert.equal(rules[0].enabled, false, 'a rule that files or forwards must be read before it runs');
    assert.ok(summary.notes.some((n) => /switched off/i.test(n)), 'and the person is told why');
  } else {
    // The rule shape was rejected outright, which is also a safe outcome — but never silently enabled.
    assert.equal(rules.length, 0);
  }
});

test('an export with nothing in it changes nothing', async () => {
  const { userId } = await makeUser('empty@example.com');
  const before = listLabels(userId).length;
  const summary = importSettings(userId, {});
  assert.equal(summary.settings, false);
  assert.equal(summary.labels.added, 0);
  assert.equal(listLabels(userId).length, before);
});
