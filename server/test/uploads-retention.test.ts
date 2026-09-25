import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '../src/db';
import { encryptJson } from '../src/crypto/cipher';
import { newId } from '../src/lib/ids';
import { getUploadMeta, purgeOldUploads, saveUpload } from '../src/services/outbound/uploads';
import { makeUser } from './fixtures';

const DAY = 86_400_000;

/** An upload as the composer stores one, backdated so the purge can see it. */
function oldUpload(userId: string, name: string, ageDays: number) {
  const up = saveUpload(userId, { buffer: Buffer.from('pdf bytes'), originalname: name, mimetype: 'application/pdf' });
  db.prepare('UPDATE uploads SET created_at = ? WHERE id = ?').run(Date.now() - ageDays * DAY, up.id);
  return up.id;
}

test('an upload nothing points at is cleared after a week', async () => {
  const { userId } = await makeUser('sweep@example.com');
  const stale = oldUpload(userId, 'forgotten.pdf', 9);
  const fresh = saveUpload(userId, { buffer: Buffer.from('x'), originalname: 'today.pdf', mimetype: 'application/pdf' }).id;

  assert.equal(purgeOldUploads(), 1);
  assert.equal(getUploadMeta(userId, stale), null);
  assert.ok(getUploadMeta(userId, fresh), 'a new upload must survive');
});

test('a draft older than a week keeps its attachment', async () => {
  const { userId, accountId } = await makeUser('olddraft@example.com');
  const attached = oldUpload(userId, 'proposal.pdf', 12);
  // A draft the person has been picking at for a fortnight. Its file belongs to it, however old the file is.
  db.prepare('INSERT INTO drafts (id, user_id, account_id, data_enc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    newId(),
    userId,
    accountId,
    encryptJson(userId, { subject: 'Still writing this', attachments: [{ kind: 'upload', uploadId: attached }] }),
    Date.now() - 14 * DAY,
    Date.now() - DAY,
  );

  purgeOldUploads();
  assert.ok(getUploadMeta(userId, attached), 'the draft lost its attachment, and would fail to send');
});

test('a message still waiting in the outbox keeps its attachment', async () => {
  const { userId, accountId } = await makeUser('outbox@example.com');
  const attached = oldUpload(userId, 'invoice.pdf', 10);
  db.prepare(
    'INSERT INTO outbox (id, user_id, account_id, status, send_at, payload_enc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    newId(),
    userId,
    accountId,
    'queued',
    Date.now(),
    encryptJson(userId, { accountId, attachments: [{ kind: 'upload', uploadId: attached }] }),
    Date.now() - 10 * DAY,
    Date.now(),
  );

  purgeOldUploads();
  assert.ok(getUploadMeta(userId, attached), 'a queued message lost its attachment before it was sent');
});

test('once it has gone out, the upload is no longer spared', async () => {
  const { userId, accountId } = await makeUser('sent@example.com');
  const attached = oldUpload(userId, 'sent.pdf', 10);
  db.prepare(
    'INSERT INTO outbox (id, user_id, account_id, status, send_at, payload_enc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    newId(),
    userId,
    accountId,
    'sent',
    Date.now(),
    encryptJson(userId, { accountId, attachments: [{ kind: 'upload', uploadId: attached }] }),
    Date.now() - 10 * DAY,
    Date.now(),
  );

  purgeOldUploads();
  assert.equal(getUploadMeta(userId, attached), null, 'a delivered message has no further use for the file');
});

test("one person's draft does not keep another person's upload alive", async () => {
  const a = await makeUser('keeper@example.com');
  const b = await makeUser('loser@example.com');
  const kept = oldUpload(a.userId, 'mine.pdf', 10);
  const doomed = oldUpload(b.userId, 'theirs.pdf', 10);
  db.prepare('INSERT INTO drafts (id, user_id, account_id, data_enc, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    newId(),
    a.userId,
    a.accountId,
    encryptJson(a.userId, { attachments: [{ kind: 'upload', uploadId: kept }] }),
    Date.now(),
    Date.now(),
  );

  purgeOldUploads();
  assert.ok(getUploadMeta(a.userId, kept));
  assert.equal(getUploadMeta(b.userId, doomed), null, 'ids are not shared between users; this must still go');
});
