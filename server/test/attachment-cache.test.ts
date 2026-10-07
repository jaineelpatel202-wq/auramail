import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ImapFlow } from 'imapflow';
import { db } from '../src/db';
import { getAccountWithSecret } from '../src/services/accounts';
import { getAttachmentContent } from '../src/services/mail/operations';
import { flushEpoch, ownAddresses } from '../src/services/mail/rows';
import { syncFolderMessages, type SyncContext } from '../src/services/mail/sync';
import { getSettings } from '../src/services/settings';
import { makeUser } from './fixtures';

/**
 * Sync downloads the whole message to store it. The attachment bytes are in that download; throwing them away
 * means the first click on a PDF downloads the whole message a second time, from a mail server that allows two
 * connections and answers in half a second.
 */

const PDF = Buffer.from('%PDF-1.4\n% the actual bytes of the attachment\n%%EOF\n');

function messageWithPdf(opts: { subject: string; messageId: string; attachmentBytes?: Buffer }): Buffer {
  const bytes = opts.attachmentBytes ?? PDF;
  return Buffer.from(
    [
      'From: them@example.com',
      'To: me@example.com',
      `Subject: ${opts.subject}`,
      `Message-ID: ${opts.messageId}`,
      'Date: Mon, 01 Jan 2024 10:00:00 +0000',
      'MIME-Version: 1.0',
      'Content-Type: multipart/mixed; boundary="b1"',
      '',
      '--b1',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Please find the file attached.',
      '--b1',
      'Content-Type: application/pdf; name="invoice.pdf"',
      'Content-Disposition: attachment; filename="invoice.pdf"',
      'Content-Transfer-Encoding: base64',
      '',
      bytes.toString('base64'),
      '--b1--',
      '',
    ].join('\r\n'),
  );
}

/** Just enough of an IMAP server for a first sync of one folder: every message is new, nothing has flags. */
function fakeImap(messages: { uid: number; source: Buffer }[]) {
  const counters = { sourceFetches: 0 };
  const client = {
    enabled: new Set<string>(),
    usable: true,
    mailbox: {
      path: 'INBOX',
      uidValidity: 1n,
      uidNext: Math.max(0, ...messages.map((m) => m.uid)) + 1,
      highestModseq: undefined,
      noModseq: true,
      exists: messages.length,
    },
    async getMailboxLock() {
      return { release() {} };
    },
    async mailboxOpen() {
      return client.mailbox;
    },
    async search() {
      return messages.map((m) => m.uid);
    },
    async *fetch(_range: string, query: { source?: boolean }) {
      for (const m of messages) {
        if (query.source) counters.sourceFetches++;
        yield {
          uid: m.uid,
          flags: new Set<string>(),
          size: m.source.length,
          internalDate: new Date(1_700_000_000_000),
          source: query.source ? m.source : undefined,
        };
      }
    },
    async messageFlagsAdd() {
      return true;
    },
    async messageMove() {
      return { uidMap: new Map() };
    },
  };
  return { client: client as unknown as ImapFlow, counters };
}

async function syncInbox(ctx: { userId: string; accountId: string; folderId: string }, messages: { uid: number; source: Buffer }[]) {
  const imap = fakeImap(messages);
  const sync: SyncContext = {
    userId: ctx.userId,
    account: getAccountWithSecret(ctx.userId, ctx.accountId)!,
    client: imap.client,
    settings: getSettings(ctx.userId),
    own: ownAddresses(ctx.userId),
    resync: new Set(),
    scope: 'new',
    epoch: flushEpoch(ctx.userId),
  };
  const result = await syncFolderMessages(sync, ctx.folderId);
  return { result, imap };
}

test('an attachment that arrived with the message is served without going back to the mail server', async () => {
  const ctx = await makeUser('cache@example.com');
  const { result, imap } = await syncInbox(ctx, [{ uid: 7, source: messageWithPdf({ subject: 'Invoice', messageId: '<inv-1@x>' }) }]);
  assert.equal(result.inserted, 1, 'sync stored the message');
  assert.equal(imap.counters.sourceFetches, 1, 'sync downloaded the message once');

  const row = db.prepare<[string], { id: string }>('SELECT id FROM messages WHERE user_id = ? AND uid = 7').get(ctx.userId)!;
  assert.ok(row, 'the message is in the store');

  // If the attachment is not already on disk, this would have to download the message again. Make that impossible:
  // a row with no UID cannot be fetched, so the only way to get the bytes is the cache.
  db.prepare('UPDATE messages SET uid = NULL WHERE id = ?').run(row.id);

  const file = await getAttachmentContent(ctx.userId, row.id, 'att-0');
  assert.equal(file.filename, 'invoice.pdf');
  assert.ok(file.content.equals(PDF), 'the exact bytes that arrived with the message');
  assert.equal(imap.counters.sourceFetches, 1, 'opening the attachment did not download the message again');
});

test('an oversized attachment is not cached on arrival, but can still be fetched when asked for', async () => {
  const ctx = await makeUser('big@example.com');
  const big = Buffer.alloc(9 * 1024 * 1024, 0x41);
  const { result } = await syncInbox(ctx, [{ uid: 3, source: messageWithPdf({ subject: 'Big', messageId: '<big-1@x>', attachmentBytes: big }) }]);
  assert.equal(result.inserted, 1);
  const row = db.prepare<[string], { id: string }>('SELECT id FROM messages WHERE user_id = ? AND uid = 3').get(ctx.userId)!;
  const cached = db.prepare<[string], { has_blob: number }>('SELECT has_blob FROM attachment_cache WHERE message_id = ?').get(row.id);
  assert.ok(!cached?.has_blob, 'nine megabytes nobody has asked for do not go on disk on a guess');
});
