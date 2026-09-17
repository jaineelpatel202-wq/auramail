import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DeepPartial, UserSettings } from '@shared/types';
import { getSettings, updateSettings } from '../src/services/settings';
import { makeUser } from './fixtures';

test('reading opens beside the list and favourites start with the built-in mailboxes', async () => {
  const { userId } = await makeUser();
  const s = getSettings(userId);
  assert.equal(s.reading.openMode, 'split');
  assert.deepEqual(
    s.sidebar.favorites.map((f) => (f.kind === 'mailbox' ? f.mailbox : f.kind)),
    ['inbox', 'flagged', 'drafts', 'sent', 'junk', 'archive', 'trash'],
  );
});

test('favourites are validated and de-duplicated; unknown open modes fall back', async () => {
  const { userId } = await makeUser();
  const patch = {
    reading: { openMode: 'fullscreen' },
    sidebar: {
      favorites: [
        { kind: 'folder', folderId: 'abc123' },
        { kind: 'folder', folderId: 'abc123' },
        { kind: 'bogus' },
        { kind: 'mailbox', mailbox: 'nope' },
        { kind: 'label', labelId: 'has spaces' },
        { kind: 'label', labelId: 'lbl_1' },
        { kind: 'mailbox', mailbox: 'sent' },
      ],
    },
  } as unknown as DeepPartial<UserSettings>;
  const next = updateSettings(userId, patch);
  assert.equal(next.reading.openMode, 'fullscreen');
  assert.deepEqual(next.sidebar.favorites, [
    { kind: 'folder', folderId: 'abc123' },
    { kind: 'label', labelId: 'lbl_1' },
    { kind: 'mailbox', mailbox: 'sent' },
  ]);
  assert.equal(updateSettings(userId, { reading: { openMode: 'sideways' } } as unknown as DeepPartial<UserSettings>).reading.openMode, 'split');
});
