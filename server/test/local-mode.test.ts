import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '../src/db';
import { createLocalSession } from '../src/auth/localSession';
import { makeUser } from './fixtures';

import crypto from 'node:crypto';

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/**
 * The launch session exists so a copy of AuraMail running on its owner's own Mac does not ask them to sign in to
 * their own mailbox. It must not become a way in that skips the checks the server is made of.
 */
test('a launch session signs in the owner, and nobody else', async () => {
  const owner = await makeUser('owner@example.com');
  const local = createLocalSession();
  assert.ok(local, 'there is a user, so there is a session');
  assert.equal(local.userId, owner.userId);

  const row = db
    .prepare<[string], { user_id: string; auth_level: string; label_enc: string }>('SELECT user_id, auth_level, label_enc FROM sessions WHERE id = ?')
    .get(sha256(local.token));
  assert.ok(row, 'the token resolves to a real session row, not a bypass');
  assert.equal(row.user_id, owner.userId);
  assert.equal(row.auth_level, 'full');
  assert.equal(row.label_enc, 'local', 'labelled so the next launch can replace exactly this one');
});

test('each launch replaces the last one rather than piling up', async () => {
  await makeUser('relaunch@example.com');
  const first = createLocalSession()!;
  const second = createLocalSession()!;
  assert.notEqual(first.token, second.token, 'a fresh token every launch');

  const stale = db.prepare<[string], { id: string }>('SELECT id FROM sessions WHERE id = ?').get(sha256(first.token));
  assert.equal(stale, undefined, "the previous launch's token stops working");
  assert.ok(db.prepare<[string], { id: string }>('SELECT id FROM sessions WHERE id = ?').get(sha256(second.token)));
});

test('a fresh install issues nothing, so the app shows its setup screen', () => {
  db.exec('DELETE FROM users');
  assert.equal(createLocalSession(), null, 'no user means no session to hand over');
});
