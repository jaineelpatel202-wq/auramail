import assert from 'node:assert/strict';
import { test } from 'node:test';
import { REPLY_COMMANDS } from '../src/services/ai/commands';
import { instructionSentences, stanceFromInstruction } from '../src/services/ai/engine/compose';
import { styleCard } from '../src/services/ai/style';
import { makeUser } from './fixtures';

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
