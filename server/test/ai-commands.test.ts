import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REPLY_COMMANDS } from '../src/services/ai/commands';
import { composeDraft, instructionSentences, stanceFromInstruction } from '../src/services/ai/engine/compose';
import { styleCard } from '../src/services/ai/style';
import { countMemory, rememberDraft } from '../src/services/ai/aura/memory';
import { addAccount, makeUser } from './fixtures';

test('every command reads as a sentence the user could send, not an order to a writer', () => {
  const ref = new Date('2026-10-01T09:00:00Z');
  const cmd = (id: string) => REPLY_COMMANDS.find((c) => c.id === id)!;

  // This is the trap: with no model, composeDraft runs the instruction through instructionSentences and puts the
  // result in the email. An instruction phrased as "Politely decline, be kind but clear" is sent verbatim.
  for (const c of REPLY_COMMANDS) {
    const sentences = instructionSentences(c.instruction, 'professional', ref).sentences;
    assert.ok(sentences.length > 0, `${c.id} produced nothing on the no-model path`);
    const joined = sentences.join(' ');
    assert.ok(
      !/\b(politely|briefly|warmly|be kind|do not promise|add nothing|rewrite|keeping every)\b/i.test(joined),
      `${c.id} leaked writing directions into the email body: ${joined}`,
    );
  }

  // And the stance still has to be readable, since that is what the engine branches on.
  assert.equal(stanceFromInstruction(cmd('accept').instruction, ref).positive, true);
  assert.equal(stanceFromInstruction(cmd('decline').instruction, ref).negative, true);
  assert.equal(stanceFromInstruction(cmd('decline').instruction, ref).positive, false);
  assert.equal(stanceFromInstruction(cmd('propose_time').instruction, ref).negative, true);

  // A thank-you is neither agreement nor refusal; mislabelling it would change what gets written.
  const thanks = stanceFromInstruction(cmd('thanks').instruction, ref);
  assert.equal(thanks.negative, false);
  assert.equal(thanks.positive, false);
});

test('the command set is well formed and stable', () => {
  const ids = REPLY_COMMANDS.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  for (const c of REPLY_COMMANDS) {
    assert.ok(c.label.length > 0 && c.label.length <= 20, `${c.id} needs a short label`);
    assert.ok(c.hint.length > 0, `${c.id} needs a hint`);
    assert.ok(c.instruction.length > 10, `${c.id} needs a real instruction`);
  }
  // Commands that answer something must say so, or they would be offered on a blank new message.
  assert.equal(REPLY_COMMANDS.find((c) => c.id === 'accept')!.replyOnly, true);
  assert.equal(REPLY_COMMANDS.find((c) => c.id === 'chase')!.replyOnly, false);
  // Both clients render the whole list; a command past the end would be dead code.
  assert.ok(REPLY_COMMANDS.length <= 8, 'the row has to stay readable');
});

test('the style card reports what has been learned, and admits when nothing has', async () => {
  const { userId } = await makeUser('voice-card@example.com');
  const card = styleCard(userId);

  assert.equal(card.accounts.length, 1, 'one mailbox, so no "all mailboxes" row');
  assert.equal(card.accounts[0].samples, 0, 'nothing sent yet means nothing learned');
  assert.deepEqual(card.accounts[0].topPhrases, []);
  assert.equal(card.learnedFrom.replies, 0);
  assert.equal(card.learnedFrom.lessons, 0);
  assert.equal(card.learning, true, 'learning from sent mail is on by default');

  // A blank profile must not invent a greeting — that is the wrong-and-permanent case this card exists to expose.
  assert.equal(card.accounts[0].greeting, undefined);
  assert.equal(card.accounts[0].signoff, undefined);
});

test('only mail that can carry a voice is parked, and one message never floods the queue', async () => {
  const { userId, accountId } = await makeUser('learn@example.com');
  const pending = () => countMemory(userId, 'pending');

  // Canned quick replies are the same handful of sentences for everyone; learning from them teaches boilerplate.
  rememberDraft(userId, accountId, { mode: 'reply', replyTo: 'm1', subject: 'x', from: 'a', fromAddress: 'a@b.c', incomingText: 'x', text: 'Sounds good, thanks!', model: 'suggestion' });
  assert.equal(pending(), 1);

  // Clicking through several suggestions on the SAME message must replace, not accumulate — the queue is capped
  // at 30 per user and genuine drafts waiting to become lessons would be evicted.
  for (const t of ['Second idea', 'Third idea', 'Fourth idea']) {
    rememberDraft(userId, accountId, { mode: 'reply', replyTo: 'm1', subject: 'x', from: 'a', fromAddress: 'a@b.c', incomingText: 'x', text: t, model: 'suggestion' });
  }
  assert.equal(pending(), 1, 'still one entry for that message');

  // A different message is its own entry.
  rememberDraft(userId, accountId, { mode: 'reply', replyTo: 'm2', subject: 'y', from: 'a', fromAddress: 'a@b.c', incomingText: 'y', text: 'Different thread', model: 'suggestion' });
  assert.equal(pending(), 2);
});

test('a mailbox that has never sent anything reports no voice, not the other mailbox’s', async () => {
  const ctx = await makeUser('first@example.com');
  const second = addAccount(ctx.userId, 'second@example.com');
  const card = styleCard(ctx.userId);

  const row = card.accounts.find((a) => a.accountId === second.accountId)!;
  assert.equal(row.samples, 0, 'nothing sent from this mailbox');
  assert.equal(row.greeting, undefined, 'and so no greeting may be claimed for it');
  assert.equal(row.signoff, undefined);
  assert.deepEqual(row.topPhrases, []);
});

test('a command that is the whole reply does not also answer for you', () => {
  const message = {
    subject: 'Review',
    fromName: 'Sarah',
    fromFirst: 'Sarah',
    fromAddress: 's@example.nhs.uk',
    date: Date.parse('2026-10-01T09:00:00Z'),
    text: 'Can you join the review on Thursday at 2pm? Let me know.',
    hasAttachments: false,
    automated: false,
  };
  const write = (c: (typeof REPLY_COMMANDS)[number]) =>
    (composeDraft({ mode: 'reply', tone: 'professional', length: 'short', instruction: c.instruction, instructionOnly: c.whole, message, attachments: [], style: {} } as never) as { text: string }).text;
  const cmd = (id: string) => REPLY_COMMANDS.find((c) => c.id === id)!;

  // The engine volunteers an answer to every question it finds. For a thank-you or an acknowledgement that means
  // accepting a meeting the user never agreed to — the reply says two different things.
  for (const id of ['thanks', 'acknowledge', 'need_more_info', 'chase']) {
    const text = write(cmd(id));
    assert.ok(!/\bI'll join\b|\bwon't be able to join\b/i.test(text), `"${id}" answered the invitation on the user's behalf: ${text}`);
  }

  // The stance commands are the opposite case: answering the question is the entire point.
  assert.match(write(cmd('accept')), /I'll join/i);
  assert.match(write(cmd('decline')), /won't be able to join/i);
});
