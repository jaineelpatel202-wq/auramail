import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '../src/db';
import { applyMessageAction } from '../src/services/mail/operations';
import { refreshFolderCounts } from '../src/services/store';
import { addMail, makeUser } from './fixtures';

/**
 * An action hands back the folder counts it changed.
 *
 * Without them the client has to go and ask, and asking is a round trip it cannot hide behind an optimistic
 * update. Marking one email read used to cost four requests — the action, then the message list, the folder
 * badges and the open conversation — every one of them before the interface settled.
 */
test('an action returns the folder counts it changed', async () => {
  const ctx = await makeUser('counts@example.com');
  const a = addMail(ctx, { subject: 'One', from: 'x@example.com', date: Date.now() });
  addMail(ctx, { subject: 'Two', from: 'y@example.com', date: Date.now() });

  // The stored counts are refreshed when mail moves, not when a fixture inserts it directly.
  refreshFolderCounts([ctx.folderId]);
  const before = db.prepare<[string], { unread_count: number }>('SELECT unread_count FROM folders WHERE id = ?').get(ctx.folderId)!;
  assert.equal(before.unread_count, 2, 'both arrive unread');

  const result = await applyMessageAction(ctx.userId, { action: 'read', messageIds: [a.id] });
  assert.equal(result.affected, 1);

  const inbox = result.folders.find((f) => f.id === ctx.folderId);
  assert.ok(inbox, 'the touched folder must be in the result');
  assert.equal(inbox.unreadCount, 1, 'the client should not have to refetch to learn this');
  assert.equal(inbox.totalCount, 2);
});

test('the counts are the ones after the action, not before it', async () => {
  const ctx = await makeUser('after@example.com');
  const m = addMail(ctx, { subject: 'Only', from: 'x@example.com', date: Date.now() });

  const read = await applyMessageAction(ctx.userId, { action: 'read', messageIds: [m.id] });
  assert.equal(read.folders.find((f) => f.id === ctx.folderId)?.unreadCount, 0);

  const unread = await applyMessageAction(ctx.userId, { action: 'unread', messageIds: [m.id] });
  assert.equal(unread.folders.find((f) => f.id === ctx.folderId)?.unreadCount, 1);
});

test('an action that matches nothing still answers with counts', async () => {
  const ctx = await makeUser('nothing@example.com');
  addMail(ctx, { subject: 'Untouched', from: 'x@example.com', date: Date.now() });
  refreshFolderCounts([ctx.folderId]);

  // The client patches its badges from this response; an empty answer would leave them stale for no reason.
  const result = await applyMessageAction(ctx.userId, { action: 'read', messageIds: ['does-not-exist'] });
  assert.equal(result.affected, 0);
  assert.ok(result.folders.length > 0, 'counts come back even when nothing was affected');
  assert.equal(result.folders.find((f) => f.id === ctx.folderId)?.unreadCount, 1);
});

test('one user never sees another user’s folders in a result', async () => {
  const mine = await makeUser('mine@example.com');
  const theirs = await makeUser('theirs@example.com');
  const m = addMail(mine, { subject: 'Mine', from: 'x@example.com', date: Date.now() });

  const result = await applyMessageAction(mine.userId, { action: 'read', messageIds: [m.id] });
  assert.ok(!result.folders.some((f) => f.id === theirs.folderId), 'the result is scoped to one user');
});
