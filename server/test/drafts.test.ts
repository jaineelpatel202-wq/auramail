import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '../src/db';
import { encryptJson } from '../src/crypto/cipher';
import { newId } from '../src/lib/ids';
import { discardServerDraft } from '../src/services/mail/operations';
import { folderPathHash, getMessageRow } from '../src/services/store';
import { addMail, makeUser } from './fixtures';

const T0 = Date.UTC(2026, 2, 3);

function addDraftsFolder(ctx: { userId: string; accountId: string }) {
  const id = newId();
  db.prepare(
    'INSERT INTO folders (id, user_id, account_id, path_hash, data_enc, special_use, depth, sort_order, selectable) VALUES (?, ?, ?, ?, ?, ?, 0, 1, 1)',
  ).run(id, ctx.userId, ctx.accountId, folderPathHash(ctx.userId, 'Drafts'), encryptJson(ctx.userId, { path: 'Drafts', name: 'Drafts', delimiter: '/' }), 'drafts');
  return id;
}

test('a sent "continue editing" draft is removed from Drafts', async () => {
  const ctx = await makeUser();
  const draftsId = addDraftsFolder(ctx);
  const draft = addMail({ ...ctx, folderId: draftsId }, { subject: 'Proposal', from: 'me@example.com', to: ['client@acme.com'], date: T0, outgoing: true });
  assert.equal(await discardServerDraft(ctx.userId, draft.id), true);
  assert.equal(getMessageRow(ctx.userId, draft.id), undefined);
});

test('a message flagged as a draft outside the Drafts folder is also removed', async () => {
  const ctx = await makeUser();
  const draft = addMail(ctx, { subject: 'Half written', from: 'me@example.com', date: T0, outgoing: true });
  db.prepare('UPDATE messages SET is_draft = 1 WHERE id = ?').run(draft.id);
  assert.equal(await discardServerDraft(ctx.userId, draft.id), true);
  assert.equal(getMessageRow(ctx.userId, draft.id), undefined);
});

test('ordinary mail is never deleted through the draft path', async () => {
  const ctx = await makeUser();
  const mail = addMail(ctx, { subject: 'Invoice', from: 'billing@acme.com', date: T0 });
  assert.equal(await discardServerDraft(ctx.userId, mail.id), false);
  assert.ok(getMessageRow(ctx.userId, mail.id));
});

test("another user's draft can't be discarded", async () => {
  const owner = await makeUser();
  const draftsId = addDraftsFolder(owner);
  const draft = addMail({ ...owner, folderId: draftsId }, { subject: 'Private', from: 'me@example.com', date: T0, outgoing: true });
  const intruder = await makeUser();
  assert.equal(await discardServerDraft(intruder.userId, draft.id), false);
  assert.ok(getMessageRow(owner.userId, draft.id));
});
