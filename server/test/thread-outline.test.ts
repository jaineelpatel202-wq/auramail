import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLabel } from '../src/services/labels';
import { listThreadSummaries } from '../src/services/mail/listing';
import { applyMessageAction } from '../src/services/mail/operations';
import { getThreadDetail } from '../src/services/store';
import { addFolder, addMail, makeUser } from './fixtures';

/**
 * The outline must be exactly what opening the conversation will show.
 *
 * It exists so a click can draw the real conversation at once instead of a skeleton. If it disagrees with
 * GET /threads/:id by even one message, the pane is drawn and then redrawn — messages appearing, moving or
 * vanishing under the reader — which is worse than the grey box it replaces.
 */
function outlineOf(userId: string, threadId: string) {
  const page = listThreadSummaries(userId, { view: 'unified', mailbox: 'inbox', threaded: true, limit: 50 });
  return page.items.find((t) => t.threadId === threadId)?.outline;
}

test('the outline matches the conversation, message for message and in order', async () => {
  const ctx = await makeUser('outline@example.com');
  const a = addMail(ctx, { subject: 'Quote please', from: 'client@example.com', date: 1_000_000 });
  addMail(ctx, { subject: 'Re: Quote please', from: 'client@example.com', date: 3_000_000, messageId: '<c2@x>', inReplyTo: '<m1@x>' });

  const detail = getThreadDetail(ctx.userId, a.threadId)!;
  const outline = outlineOf(ctx.userId, a.threadId);
  assert.ok(outline, 'a two-message thread must carry an outline');
  assert.deepEqual(
    outline.map((o) => o.id),
    detail.messages.map((m) => m.id),
    'same messages, same order — anything else redraws the pane under the reader',
  );
});

test('a reply you sent is in the outline, though the list row is scoped to the inbox', async () => {
  const ctx = await makeUser('replied@example.com');
  const incoming = addMail(ctx, { subject: 'Invoice', from: 'billing@example.com', date: 1_000_000 });
  // The Sent copy: not in the inbox scope the list row was built from, but the reading pane shows it.
  const sent = addFolder(ctx, 'sent', 'Sent');
  addMail(ctx, { subject: 'Re: Invoice', from: 'replied@example.com', date: 2_000_000, folderId: sent, outgoing: true, messageId: '<s1@x>', inReplyTo: '<m1@x>' });

  const detail = getThreadDetail(ctx.userId, incoming.threadId)!;
  const outline = outlineOf(ctx.userId, incoming.threadId);
  assert.ok(outline);
  assert.equal(outline.length, detail.messages.length, 'the outline is the whole conversation, not the inbox slice');
  assert.ok(outline.some((o) => o.isOutgoing), 'the sent reply must be there — it is the message the pane opens on');
  assert.deepEqual(outline.map((o) => o.id), detail.messages.map((m) => m.id));
});

test('the last outline entry is the message the pane expands, not the newest inbox one', async () => {
  const ctx = await makeUser('lastmsg@example.com');
  const incoming = addMail(ctx, { subject: 'Question', from: 'them@example.com', date: 1_000_000 });
  const sent = addFolder(ctx, 'sent', 'Sent');
  addMail(ctx, { subject: 'Re: Question', from: 'lastmsg@example.com', date: 5_000_000, folderId: sent, outgoing: true, messageId: '<s2@x>', inReplyTo: '<m1@x>' });

  const detail = getThreadDetail(ctx.userId, incoming.threadId)!;
  const outline = outlineOf(ctx.userId, incoming.threadId)!;
  const page = listThreadSummaries(ctx.userId, { view: 'unified', mailbox: 'inbox', threaded: true, limit: 50 });
  const row = page.items.find((t) => t.threadId === incoming.threadId)!;

  assert.equal(outline[outline.length - 1].id, detail.messages[detail.messages.length - 1].id);
  // This is the whole reason outline exists rather than reusing `latest`.
  assert.notEqual(row.latest.id, detail.messages[detail.messages.length - 1].id, 'latest is scoped; the pane opens on the real last message');
});

test('duplicate copies are collapsed the same way in both', async () => {
  const ctx = await makeUser('dupes@example.com');
  const m = addMail(ctx, { subject: 'Filed twice', from: 'x@example.com', date: 1_000_000, messageId: '<dup@x>' });
  // The same email as Gmail's All Mail keeps it.
  const all = addFolder(ctx, 'all', 'All Mail');
  addMail(ctx, { subject: 'Filed twice', from: 'x@example.com', date: 1_000_000, folderId: all, messageId: '<dup@x>' });

  const detail = getThreadDetail(ctx.userId, m.threadId)!;
  const outline = outlineOf(ctx.userId, m.threadId)!;
  assert.equal(outline.length, detail.messages.length, 'one row each, in both');
  assert.deepEqual(outline.map((o) => o.id), detail.messages.map((x) => x.id));
});

/**
 * The case the two rules genuinely disagree on.
 *
 * The list deliberately hides binned copies from a conversation's counts — you do not want a thread in your
 * inbox claiming four messages because three are in Trash. `getThreadDetail` has no such filter and returns
 * them. So an outline built from the list's own row set would be missing messages the pane is about to show,
 * and they would appear from nowhere when the fetch landed.
 */
test('a message in the bin is in the outline, because the reading pane shows it', async () => {
  const ctx = await makeUser('binned@example.com');
  const m = addMail(ctx, { subject: 'Thread with a deleted reply', from: 'them@example.com', date: 1_000_000, messageId: '<t1@x>' });
  const trash = addFolder(ctx, 'trash', 'Trash');
  addMail(ctx, { subject: 'Re: Thread with a deleted reply', from: 'them@example.com', date: 2_000_000, folderId: trash, messageId: '<t2@x>', inReplyTo: '<t1@x>' });

  const detail = getThreadDetail(ctx.userId, m.threadId)!;
  const outline = outlineOf(ctx.userId, m.threadId)!;
  assert.equal(detail.messages.length, 2, 'the pane shows the binned reply');
  assert.deepEqual(
    outline.map((o) => o.id),
    detail.messages.map((x) => x.id),
    'the outline must include it too, or it appears from nowhere when the fetch lands',
  );
});

/**
 * Labels for a whole page now come from one query keyed by `labelKey`, not a query per message, so the mapping
 * from message back to its labels is code rather than a WHERE clause — and worth holding to.
 */
test('the outline carries each message its own labels', async () => {
  const ctx = await makeUser('outline-labels@example.com');
  const m = addMail(ctx, { subject: 'Needs a label', from: 'them@example.com', date: 1_000_000, messageId: '<l1@x>' });
  const reply = addMail(ctx, { subject: 'Re: Needs a label', from: 'them@example.com', date: 2_000_000, messageId: '<l2@x>', inReplyTo: '<l1@x>' });
  const plain = addMail(ctx, { subject: 'No label here', from: 'other@example.com', date: 3_000_000 });
  const label = createLabel(ctx.userId, { name: 'Outline', color: 'violet' });
  await applyMessageAction(ctx.userId, { messageIds: [reply.id], action: 'label', labelId: label.id });

  const outline = outlineOf(ctx.userId, m.threadId)!;
  assert.deepEqual(
    outline.map((o) => o.labelIds),
    [[], [label.id]],
    'only the labelled message carries the label',
  );
  assert.deepEqual(outlineOf(ctx.userId, plain.threadId)!.map((o) => o.labelIds), [[]], 'an unlabelled conversation reads empty, not undefined');

  const row = listThreadSummaries(ctx.userId, { view: 'unified', mailbox: 'inbox', threaded: true, limit: 50 }).items.find((t) => t.threadId === m.threadId)!;
  assert.deepEqual(row.labelIds, [label.id], 'the row unions the labels of its messages');
});
