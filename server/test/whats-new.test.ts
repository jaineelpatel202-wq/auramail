import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CURRENT_RELEASE, RELEASES } from '../../shared/whatsNew';
import { forgetSettings, getSettings, updateSettings } from '../src/services/settings';
import { makeUser } from './fixtures';

test('releases are well formed and the newest is current', () => {
  assert.ok(CURRENT_RELEASE);
  assert.equal(CURRENT_RELEASE, RELEASES[0]);
  const ids = RELEASES.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const r of RELEASES) {
    assert.ok(r.items.length > 0 && r.items.length <= 6, `${r.id} needs a short list`);
    assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test('"I understand" is recorded per user and survives a reload', async () => {
  const a = await makeUser('wn-a@example.com');
  const b = await makeUser('wn-b@example.com');
  assert.equal(getSettings(a.userId).whatsNew.acknowledged, '');
  updateSettings(a.userId, { whatsNew: { acknowledged: CURRENT_RELEASE!.id, acknowledgedAt: 123 } });
  forgetSettings(a.userId);
  assert.equal(getSettings(a.userId).whatsNew.acknowledged, CURRENT_RELEASE!.id);
  assert.equal(getSettings(a.userId).whatsNew.acknowledgedAt, 123);
  assert.equal(getSettings(b.userId).whatsNew.acknowledged, '', 'another user still sees it');
});
