import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarizeProfile } from '../src/services/ai/style';
import { voiceBodyLine, styleLine } from '../src/services/ai/prompts';

/** A style profile shaped like the one rebuildProfiles accumulates. */
const profile = (over: Partial<{ messages: number; words: number; sentences: number }> = {}) =>
  ({
    version: 4,
    builtAt: 1,
    lastCreatedAt: 0,
    processed: [],
    pairs: [],
    greetings: { 'Hi {name},': 30 },
    signoffs: { 'Many thanks,': 30 },
    signNames: { Jaineel: 30 },
    phrases: { 'happy to help': 4, 'let me know': 6, 'as discussed': 3 },
    counts: { messages: over.messages ?? 40, words: over.words ?? 400, sentences: over.sentences ?? 40, contractions: 2, exclamations: 1, formal: 10, casual: 2 },
  }) as Parameters<typeof summarizeProfile>[0];

test('sentence rhythm is read from the counter the profile has always kept', () => {
  // 400 words over 40 sentences = 10 words a sentence — short and direct.
  const punchy = summarizeProfile(profile({ words: 400, sentences: 40 }));
  assert.equal(punchy.avgSentenceWords, 10);
  assert.match(voiceBodyLine(punchy, 'professional', 'short'), /short, direct sentences/);

  // The same 400 words over 16 sentences = 25 — long and subordinate.
  const flowing = summarizeProfile(profile({ words: 400, sentences: 16 }));
  assert.equal(flowing.avgSentenceWords, 25);
  assert.match(voiceBodyLine(flowing, 'professional', 'short'), /longer, flowing sentences/);

  // A profile with no sentences counted must not divide by zero or claim a rhythm.
  const empty = summarizeProfile(profile({ sentences: 0 }));
  assert.equal(empty.avgSentenceWords, 0);
  assert.ok(!/sentences \(~/.test(voiceBodyLine(empty, 'professional', 'short')));
});

test('the body voice never mentions greetings or sign-offs, because its caller adds the real ones', () => {
  const style = summarizeProfile(profile());
  const body = voiceBodyLine(style, 'professional', 'short');

  // styleLine is for prompts that write a whole email; it names the user's greeting and sign-off.
  const whole = styleLine(style, 'professional', 'short');
  assert.match(whole, /greets with/);
  assert.match(whole, /sign off with/);

  // voiceBodyLine is for prompts whose caller wraps the result. Telling a 1B model both "greet like this" and
  // "no greeting" is how you get two greetings in one email.
  assert.ok(!/greets with/.test(body), 'must not describe the greeting');
  assert.ok(!/sign off with/.test(body), 'must not describe the sign-off');
  assert.match(body, /no greeting line and no sign-off/);

  // It still carries the things that make the body sound like them.
  assert.match(body, /let me know/);
  assert.match(body, /Register: formal|Register: neutral|Register: casual/);
});

test('a profile with no samples still produces a usable instruction', () => {
  const blank = summarizeProfile(null);
  const line = voiceBodyLine(blank, 'friendly', 'long');
  assert.match(line, /Tone: friendly/);
  assert.match(line, /up to 3 short paragraphs/);
  assert.match(line, /no greeting line and no sign-off/);
});
