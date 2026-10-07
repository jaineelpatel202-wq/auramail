import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '../src/db';
import { createLabel, listLabels, setLabelOnMessages } from '../src/services/labels';
import { insertMessage, type StoredMeta } from '../src/services/store';
import { addMail, makeUser } from './fixtures';

/**
 * Unread counts in the sidebar come from one query that used to match labels to messages through a COALESCE
 * expression no index could serve: every message the person owns, read, for every refresh. It is two indexed
 * joins now — one per kind of label key — and this checks both kinds still count.
 */

function addMailWithoutMessageId(ctx: { userId: string; accountId: string; folderId: string }, subject: string, date: number) {
  const meta: StoredMeta = {
    subject,
    from: { name: '', address: 'noid@example.com' },
    to: [{ name: '', address: 'me@example.com' }],
    cc: [],
    bcc: [],
    replyTo: [],
    snippet: '',
    messageId: null,
    inReplyTo: null,
    references: [],
    attachments: [],
    headers: {},
  };
  return insertMessage(ctx.userId, {
    accountId: ctx.accountId,
    folderId: ctx.folderId,
    uid: null,
    date,
    size: 100,
    seen: false,
    flagged: false,
    answered: false,
    isDraft: false,
    isOutgoing: false,
    isSpam: false,
    spamScore: 0,
    category: 'primary',
    isEncrypted: false,
    meta,
    body: { html: null, text: 'hi' },
  });
}

test('unread counts cover mail keyed by Message-ID and mail keyed by row id alike', async () => {
  const ctx = await makeUser('labels-unread@example.com');
  const label = createLabel(ctx.userId, { name: 'Follow up', color: 'blue' });
  const withId = addMail(ctx, { subject: 'Has a Message-ID', from: 'a@example.com', date: 1_000_000 });
  const withoutId = addMailWithoutMessageId(ctx, 'No Message-ID', 2_000_000);
  const hash = db.prepare<[string], { h: string | null }>('SELECT message_id_hash AS h FROM messages WHERE id = ?').get(withoutId.id)!.h;
  assert.equal(hash, null, 'the fixture really has no Message-ID');

  const rows = db
    .prepare<[string, string], { id: string; message_id_hash: string | null }>('SELECT id, message_id_hash FROM messages WHERE id IN (?, ?)')
    .all(withId.id, withoutId.id);
  setLabelOnMessages(ctx.userId, label.id, rows, true);
  assert.equal(listLabels(ctx.userId).find((l) => l.id === label.id)!.unreadCount, 2, 'both unread messages count');

  db.prepare('UPDATE messages SET seen = 1 WHERE id = ?').run(withoutId.id);
  assert.equal(listLabels(ctx.userId).find((l) => l.id === label.id)!.unreadCount, 1, 'reading the one without a Message-ID is noticed');
});
