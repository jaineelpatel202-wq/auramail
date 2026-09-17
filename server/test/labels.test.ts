import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '../src/db';
import { newId } from '../src/lib/ids';
import { createLabel, deleteLabel, listLabels, updateLabel } from '../src/services/labels';
import { listThreadSummaries } from '../src/services/mail/listing';
import { applyMessageAction } from '../src/services/mail/operations';
import { getMessageSummaries } from '../src/services/store';
import { encryptJson } from '../src/crypto/cipher';
import { folderPathHash } from '../src/services/store';
import { addMail, days, makeUser } from './fixtures';

const T0 = Date.UTC(2026, 1, 2);

test('create, rename, reject duplicates, delete', async () => {
  const { userId } = await makeUser();
  const label = createLabel(userId, { name: '  Clients ', color: 'blue' });
  assert.equal(label.name, 'Clients');
  assert.throws(() => createLabel(userId, { name: 'clients', color: 'rose' }), /already exists/);
  const renamed = updateLabel(userId, label.id, { name: 'Key clients', color: 'emerald' });
  assert.deepEqual([renamed.name, renamed.color], ['Key clients', 'emerald']);
  assert.throws(() => createLabel(userId, { name: 'x', color: 'neon' as never }), /colour/);
  deleteLabel(userId, label.id);
  assert.equal(listLabels(userId).length, 0);
});

test('label a conversation, list it, count unread, inherit on reply, unlabel', async () => {
  const ctx = await makeUser();
  const first = addMail(ctx, { subject: 'Project X', from: 'client@acme.com', date: T0, messageId: '<px-1@acme>' });
  const second = addMail(ctx, { subject: 'Project X', from: 'client@acme.com', date: T0 + days(1) });
  assert.equal(second.threadId, first.threadId);
  const other = addMail(ctx, { subject: 'Unrelated', from: 'someone@else.com', date: T0 });
  const label = createLabel(ctx.userId, { name: 'Project X', color: 'violet' });

  const res = await applyMessageAction(ctx.userId, { threadIds: [first.threadId], action: 'label', labelId: label.id });
  assert.equal(res.affected, 2);

  const view = listThreadSummaries(ctx.userId, { view: 'label', labelId: label.id });
  assert.equal(view.items.length, 1);
  assert.equal(view.items[0].threadId, first.threadId);
  assert.deepEqual(view.items[0].labelIds, [label.id]);
  assert.equal(listLabels(ctx.userId)[0].unreadCount, 2);
  assert.deepEqual(getMessageSummaries(ctx.userId, [other.id])[0].labelIds, []);

  const reply = addMail(ctx, { subject: 'Re: Project X', from: 'client@acme.com', date: T0 + days(2), inReplyTo: '<px-1@acme>' });
  assert.equal(reply.threadId, first.threadId);
  assert.deepEqual(getMessageSummaries(ctx.userId, [reply.id])[0].labelIds, [label.id]);

  await applyMessageAction(ctx.userId, { threadIds: [first.threadId], action: 'unlabel', labelId: label.id });
  assert.equal(listThreadSummaries(ctx.userId, { view: 'label', labelId: label.id }).items.length, 0);
});

test('labels follow an email into another folder copy', async () => {
  const ctx = await makeUser();
  const mail = addMail(ctx, { subject: 'Contract', from: 'legal@acme.com', date: T0, messageId: '<contract@acme>' });
  const label = createLabel(ctx.userId, { name: 'Legal', color: 'amber' });
  await applyMessageAction(ctx.userId, { messageIds: [mail.id], action: 'label', labelId: label.id });

  const archiveId = newId();
  db.prepare(
    'INSERT INTO folders (id, user_id, account_id, path_hash, data_enc, special_use, depth, sort_order, selectable) VALUES (?, ?, ?, ?, ?, ?, 0, 1, 1)',
  ).run(archiveId, ctx.userId, ctx.accountId, folderPathHash(ctx.userId, 'Archive'), encryptJson(ctx.userId, { path: 'Archive', name: 'Archive', delimiter: '/' }), 'archive');
  db.prepare('DELETE FROM messages WHERE id = ?').run(mail.id);
  const moved = addMail({ ...ctx, folderId: archiveId }, { subject: 'Contract', from: 'legal@acme.com', date: T0, messageId: '<contract@acme>' });
  assert.deepEqual(getMessageSummaries(ctx.userId, [moved.id])[0].labelIds, [label.id]);
});

test("a user cannot use or view another user's label", async () => {
  const owner = await makeUser();
  const intruder = await makeUser();
  const label = createLabel(owner.userId, { name: 'Private', color: 'rose' });
  const mail = addMail(intruder, { subject: 'Mine', from: 'x@y.com', date: T0 });
  await assert.rejects(applyMessageAction(intruder.userId, { messageIds: [mail.id], action: 'label', labelId: label.id }), /Label not found/);
  assert.throws(() => listThreadSummaries(intruder.userId, { view: 'label', labelId: label.id }), /Label not found/);
  assert.throws(() => updateLabel(intruder.userId, label.id, { name: 'Hijacked' }), /Label not found/);
  assert.throws(() => deleteLabel(intruder.userId, label.id), /Label not found/);
});

test('deleting a label removes its links', async () => {
  const ctx = await makeUser();
  const mail = addMail(ctx, { subject: 'Tax 2026', from: 'accountant@firm.com', date: T0 });
  const label = createLabel(ctx.userId, { name: 'Tax', color: 'teal' });
  await applyMessageAction(ctx.userId, { messageIds: [mail.id], action: 'label', labelId: label.id });
  deleteLabel(ctx.userId, label.id);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM message_labels WHERE label_id = ?').get(label.id) as { n: number }).n, 0);
  assert.deepEqual(getMessageSummaries(ctx.userId, [mail.id])[0].labelIds, []);
});
