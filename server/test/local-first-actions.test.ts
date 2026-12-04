import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ImapFlow } from 'imapflow';
import { db } from '../src/db';
import { getAccountWithSecret } from '../src/services/accounts';
import { setImapClientForTests } from '../src/services/mail/engine';
import { applyMessageAction, resumePendingFlagWrites } from '../src/services/mail/operations';
import { serverWorkSettled } from '../src/services/mail/pending';
import { flushEpoch, ownAddresses } from '../src/services/mail/rows';
import { syncFolderMessages, type SyncContext } from '../src/services/mail/sync';
import { getSettings } from '../src/services/settings';
import { addFolder, makeUser } from './fixtures';

/**
 * Marking an email read, or deleting it, is done the moment the person does it.
 *
 * It used to be done on the mail server first and in the store second: seven to nine seconds on the hosted
 * site, during which the store still said unread, so any list the client refetched in that window put the email
 * back to unread in front of the person. The store changes first now and the server follows in the background —
 * and the sync, which reads the server's old flags until then, keeps the person's version.
 */

function mime(subject: string, messageId: string): Buffer {
  return Buffer.from(
    ['From: them@example.com', 'To: me@example.com', `Subject: ${subject}`, `Message-ID: ${messageId}`, 'Date: Mon, 01 Jan 2024 10:00:00 +0000', '', 'hello', ''].join('\r\n'),
  );
}

/** A deferred: the fake server does not answer a write until the test says so. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  return { open, opened };
}

/** "7", "7,9" or "7:9" (or "1:*") → the UIDs it names, from the ones the server has. */
function uidsIn(range: string, all: number[]): number[] {
  if (range === '1:*') return all;
  const out = new Set<number>();
  for (const part of range.split(',')) {
    const [a, b] = part.split(':');
    if (b === undefined) out.add(Number(a));
    else for (const u of all) if (u >= Number(a) && (b === '*' || u <= Number(b))) out.add(u);
  }
  return all.filter((u) => out.has(u));
}

/** Just enough of an IMAP server: messages with flags, and writes the test can hold back or make fail. */
function fakeServer(initial: { uid: number; source: Buffer }[]) {
  const messages = new Map(initial.map((m) => [m.uid, { source: m.source, flags: new Set<string>() }]));
  const state = {
    messages,
    writeGate: null as ReturnType<typeof gate> | null,
    refuseWrites: false,
    moveResult: new Map<number, number>(),
    flagWrites: [] as string[],
  };
  const waitForGate = async () => {
    if (state.writeGate) await state.writeGate.opened;
    if (state.refuseWrites) return false;
    return true;
  };
  const client = {
    enabled: new Set<string>(),
    usable: true,
    get mailbox() {
      const uids = [...messages.keys()];
      return { path: 'INBOX', uidValidity: 1n, uidNext: Math.max(0, ...uids) + 1, highestModseq: undefined, noModseq: true, exists: uids.length };
    },
    async getMailboxLock() {
      return { release() {} };
    },
    async mailboxOpen() {
      return client.mailbox;
    },
    async search() {
      return [...messages.keys()];
    },
    async *fetch(range: string, query: { source?: boolean }) {
      for (const uid of uidsIn(range, [...messages.keys()])) {
        const m = messages.get(uid)!;
        yield { uid, flags: new Set(m.flags), size: m.source.length, internalDate: new Date(1_700_000_000_000), source: query.source ? m.source : undefined };
      }
    },
    async messageFlagsAdd(range: string, flags: string[]) {
      state.flagWrites.push(`+${flags.join(',')} ${range}`);
      if (!(await waitForGate())) return false;
      for (const uid of uidsIn(range, [...messages.keys()])) for (const f of flags) messages.get(uid)!.flags.add(f);
      return true;
    },
    async messageFlagsRemove(range: string, flags: string[]) {
      state.flagWrites.push(`-${flags.join(',')} ${range}`);
      if (!(await waitForGate())) return false;
      for (const uid of uidsIn(range, [...messages.keys()])) for (const f of flags) messages.get(uid)!.flags.delete(f);
      return true;
    },
    async messageMove(range: string) {
      if (!(await waitForGate())) return false;
      for (const uid of uidsIn(range, [...messages.keys()])) messages.delete(uid);
      return { uidMap: state.moveResult };
    },
    async messageDelete(range: string) {
      if (!(await waitForGate())) return false;
      for (const uid of uidsIn(range, [...messages.keys()])) messages.delete(uid);
      return true;
    },
  };
  return { client: client as unknown as ImapFlow, state };
}

async function syncInbox(ctx: { userId: string; accountId: string; folderId: string }, client: ImapFlow) {
  const sync: SyncContext = {
    userId: ctx.userId,
    account: getAccountWithSecret(ctx.userId, ctx.accountId)!,
    client,
    settings: getSettings(ctx.userId),
    own: ownAddresses(ctx.userId),
    resync: new Set(),
    scope: 'new',
    epoch: flushEpoch(ctx.userId),
  };
  return syncFolderMessages(sync, ctx.folderId);
}

const seenOf = (id: string) => db.prepare<[string], { seen: number }>('SELECT seen FROM messages WHERE id = ?').get(id)!.seen;
const rowByUid = (userId: string, uid: number) =>
  db.prepare<[string, number], { id: string; folder_id: string; uid: number | null }>('SELECT id, folder_id, uid FROM messages WHERE user_id = ? AND uid = ?').get(userId, uid)!;

test('marking read is done at once, and a sync meanwhile does not undo it', async () => {
  const ctx = await makeUser('local-first-read@example.com');
  const server = fakeServer([{ uid: 7, source: mime('Read me', '<r1@x>') }]);
  setImapClientForTests(() => server.client);
  try {
    await syncInbox(ctx, server.client);
    const row = rowByUid(ctx.userId, 7);
    assert.equal(seenOf(row.id), 0);

    server.state.writeGate = gate(); // the server is slow to take the flag
    const res = await applyMessageAction(ctx.userId, { action: 'read', messageIds: [row.id] });
    assert.equal(res.affected, 1);
    assert.equal(seenOf(row.id), 1, 'read in the store the moment the request is answered');
    assert.ok(!server.state.messages.get(7)!.flags.has('\\Seen'), 'the server has not been told yet');

    // The sync runs now, reads the server's old flags, and must not put the email back to unread.
    await syncInbox(ctx, server.client);
    assert.equal(seenOf(row.id), 1, 'a sync pass keeps what the person did');

    server.state.writeGate.open();
    await serverWorkSettled();
    assert.ok(server.state.messages.get(7)!.flags.has('\\Seen'), 'the server was told afterwards');
    await syncInbox(ctx, server.client);
    assert.equal(seenOf(row.id), 1);
  } finally {
    setImapClientForTests(null);
  }
});

test('when the server refuses, the store goes back', async () => {
  const ctx = await makeUser('local-first-refused@example.com');
  const server = fakeServer([{ uid: 7, source: mime('Refused', '<r2@x>') }]);
  setImapClientForTests(() => server.client);
  try {
    await syncInbox(ctx, server.client);
    const row = rowByUid(ctx.userId, 7);
    server.state.refuseWrites = true;
    await applyMessageAction(ctx.userId, { action: 'read', messageIds: [row.id] });
    assert.equal(seenOf(row.id), 1, 'read at once');
    await serverWorkSettled();
    assert.equal(seenOf(row.id), 0, 'and back to unread once the server has refused');
  } finally {
    setImapClientForTests(null);
  }
});

test('moving to Trash is done at once; the sync does not bring the email back; the server move follows', async () => {
  const ctx = await makeUser('local-first-trash@example.com');
  const trashId = addFolder(ctx, 'trash', 'Trash');
  const server = fakeServer([{ uid: 7, source: mime('Bin me', '<t1@x>') }]);
  setImapClientForTests(() => server.client);
  try {
    await syncInbox(ctx, server.client);
    const row = rowByUid(ctx.userId, 7);

    server.state.writeGate = gate();
    server.state.moveResult = new Map([[7, 3]]);
    await applyMessageAction(ctx.userId, { action: 'trash', messageIds: [row.id] });
    const moved = db.prepare<[string], { folder_id: string; uid: number | null }>('SELECT folder_id, uid FROM messages WHERE id = ?').get(row.id)!;
    assert.equal(moved.folder_id, trashId, 'in Trash the moment the request is answered');
    assert.equal(moved.uid, null, 'with no UID until the server says');

    // New mail arrives and the sync looks at the inbox again, where UID 7 still sits: it must not come back.
    server.state.messages.set(8, { source: mime('Newer', '<t2@x>'), flags: new Set() });
    await syncInbox(ctx, server.client);
    const inbox = db.prepare<[string], { uid: number }>('SELECT uid FROM messages WHERE folder_id = ? ORDER BY uid').all(ctx.folderId);
    assert.deepEqual(
      inbox.map((r) => r.uid),
      [8],
      'the inbox has the new email and not the one on its way out',
    );

    server.state.writeGate.open();
    await serverWorkSettled();
    const after = db.prepare<[string], { folder_id: string; uid: number | null }>('SELECT folder_id, uid FROM messages WHERE id = ?').get(row.id)!;
    assert.equal(after.folder_id, trashId);
    assert.equal(after.uid, 3, 'and now carries the UID the server gave it in Trash');
    assert.ok(!server.state.messages.has(7), 'gone from the server inbox');
  } finally {
    setImapClientForTests(null);
  }
});

/* ───────── read stays read: the cases that put it back to unread on the hosted site ───────── */

test('a sync that read the server before the write landed does not put the email back to unread', async () => {
  const ctx = await makeUser('local-first-race@example.com');
  const server = fakeServer([{ uid: 7, source: mime('Race', '<race1@x>') }]);
  setImapClientForTests(() => server.client);
  try {
    await syncInbox(ctx, server.client);
    const row = rowByUid(ctx.userId, 7);
    await applyMessageAction(ctx.userId, { action: 'read', messageIds: [row.id] });
    await serverWorkSettled();
    assert.ok(server.state.messages.get(7)!.flags.has('\\Seen'), 'the server took it');
    // A pass that fetched the flags a moment before the write landed is still holding the old answer.
    server.state.messages.get(7)!.flags.delete('\\Seen');
    await syncInbox(ctx, server.client);
    assert.equal(seenOf(row.id), 1, 'the old answer does not win');
  } finally {
    setImapClientForTests(null);
  }
});

test('a connection problem is tried again, not taken for a refusal', async () => {
  const ctx = await makeUser('local-first-retry@example.com');
  const server = fakeServer([{ uid: 7, source: mime('Retry', '<retry1@x>') }]);
  setImapClientForTests(() => server.client);
  const realAdd = server.client.messageFlagsAdd.bind(server.client);
  let failures = 1;
  (server.client as unknown as { messageFlagsAdd: typeof realAdd }).messageFlagsAdd = (async (...args: Parameters<typeof realAdd>) => {
    if (failures-- > 0) throw Object.assign(new Error('Connection not available'), { code: 'NoConnection' });
    return realAdd(...args);
  }) as typeof realAdd;
  try {
    await syncInbox(ctx, server.client);
    const row = rowByUid(ctx.userId, 7);
    await applyMessageAction(ctx.userId, { action: 'read', messageIds: [row.id] });
    await serverWorkSettled();
    assert.equal(seenOf(row.id), 1, 'still read after the failed attempt');
    assert.ok(db.prepare('SELECT 1 FROM pending_flags WHERE message_id = ?').get(row.id), 'and still waiting to be told');
    await syncInbox(ctx, server.client);
    assert.equal(seenOf(row.id), 1, 'a sync meanwhile keeps it read');
    await serverWorkSettled(); // the retry
    assert.ok(server.state.messages.get(7)!.flags.has('\\Seen'), 'the server has it on the second try');
    assert.equal(db.prepare('SELECT 1 FROM pending_flags WHERE message_id = ?').get(row.id), undefined);
  } finally {
    setImapClientForTests(null);
  }
});

test('marking several emails read one after another is one trip to the server', async () => {
  const ctx = await makeUser('local-first-batch@example.com');
  const server = fakeServer([
    { uid: 7, source: mime('One', '<b1@x>') },
    { uid: 8, source: mime('Two', '<b2@x>') },
    { uid: 9, source: mime('Three', '<b3@x>') },
  ]);
  setImapClientForTests(() => server.client);
  try {
    await syncInbox(ctx, server.client);
    for (const uid of [7, 8, 9]) await applyMessageAction(ctx.userId, { action: 'read', messageIds: [rowByUid(ctx.userId, uid).id] });
    await serverWorkSettled();
    assert.deepEqual(server.state.flagWrites, ['+\\Seen 7:9']);
  } finally {
    setImapClientForTests(null);
  }
});

test('a change the server had not confirmed when the app stopped is sent after it starts again', async () => {
  const ctx = await makeUser('local-first-resume@example.com');
  const server = fakeServer([{ uid: 7, source: mime('Resume', '<res1@x>') }]);
  setImapClientForTests(() => server.client);
  try {
    await syncInbox(ctx, server.client);
    const row = rowByUid(ctx.userId, 7);
    // What a restart leaves behind: read in the store, recorded as pending, nothing in memory.
    db.prepare('UPDATE messages SET seen = 1 WHERE id = ?').run(row.id);
    db.prepare('INSERT INTO pending_flags (message_id, user_id, col, value, before, created_at) VALUES (?, ?, ?, 1, 0, ?)').run(row.id, ctx.userId, 'seen', Date.now());
    assert.equal(resumePendingFlagWrites(), 1);
    await syncInbox(ctx, server.client);
    assert.equal(seenOf(row.id), 1, 'the first sync after the restart keeps it read');
    await serverWorkSettled();
    assert.ok(server.state.messages.get(7)!.flags.has('\\Seen'), 'and the server is told');
  } finally {
    setImapClientForTests(null);
  }
});
