import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { DeepPartial, UserSettings } from '@shared/types';
import { db } from '../src/db';
import { getSettings, updateSettings } from '../src/services/settings';
import { getMessageRow } from '../src/services/store';
import { resolveProvider } from '../src/services/ai/providers';
import { addNote, allLessons, deleteMemory, forgetAura, learnFromSent, listNotes, notesFor, rememberDraft } from '../src/services/ai/aura/memory';
import { auraPromptBlock, buildAuraContext } from '../src/services/ai/aura/context';
import { loadVectors, saveVectors, setEmbedderForTests } from '../src/services/ai/aura/vectors';
import { rebuildProfiles, similarRepliesSmart } from '../src/services/ai/style';
import { embedTexts, generateWith, runtimeStatus, setWorkerEntryForTests, stopRuntime } from '../src/services/ai/runtime/host';
import { EMBED_MODEL, MODELS, modelDir } from '../src/services/ai/runtime/models';
import { addAccount, addMail, days, makeUser } from './fixtures';

const T0 = Date.UTC(2026, 5, 1);

test('settings accept the Gemma engine and reject unknown engines and models', async () => {
  const { userId } = await makeUser();
  assert.equal(getSettings(userId).ai.gemmaModel, 'gemma3-1b');
  assert.equal(getSettings(userId).ai.auraMemory, true);
  assert.equal(updateSettings(userId, { ai: { provider: 'gemma' } }).ai.provider, 'gemma');
  const bad = updateSettings(userId, { ai: { provider: 'cloud-gemini', gemmaModel: 'gemini-pro' } } as unknown as DeepPartial<UserSettings>);
  assert.equal(bad.ai.provider, 'local');
  assert.equal(bad.ai.gemmaModel, 'gemma3-1b');
});

test('choosing Gemma before it is downloaded falls back to the built-in engine and says why', async () => {
  const { userId } = await makeUser();
  const prev = process.env.AURAMAIL_MODELS_DIR;
  process.env.AURAMAIL_MODELS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'aura-empty-models-'));
  try {
    updateSettings(userId, { ai: { provider: 'gemma' } });
    const r = await resolveProvider(userId);
    assert.equal(r.isLLM, false);
    assert.equal(r.provider.id, 'local');
    assert.match(r.note ?? '', /Gemma isn't ready/);
  } finally {
    if (prev === undefined) delete process.env.AURAMAIL_MODELS_DIR;
    else process.env.AURAMAIL_MODELS_DIR = prev;
  }
});

test('AuraAI notes are encrypted at rest, scoped per account, and deletable', async () => {
  const ctx = await makeUser();
  const other = addAccount(ctx.userId, 'work@example.com');
  const all = addNote(ctx.userId, 'My office is at 12 Harbour Street', null);
  const work = addNote(ctx.userId, 'Sign work mail as Jay Patel', other.accountId);
  const raw = db.prepare<[string], { data_enc: string }>('SELECT data_enc FROM ai_memory WHERE id = ?').get(all.id)!.data_enc;
  assert.ok(!raw.includes('Harbour'), 'note text must not be stored in plaintext');

  assert.deepEqual(notesFor(ctx.userId, ctx.accountId).map((n) => n.id), [all.id]);
  assert.deepEqual(new Set(notesFor(ctx.userId, other.accountId).map((n) => n.id)), new Set([all.id, work.id]));

  const intruder = await makeUser();
  assert.throws(() => addNote(intruder.userId, 'x', other.accountId), /Account not found/);
  assert.throws(() => deleteMemory(intruder.userId, all.id, 'note'), /not found/);

  deleteMemory(ctx.userId, work.id, 'note');
  assert.deepEqual(listNotes(ctx.userId).map((n) => n.id), [all.id]);
});

test('an AI draft that is edited and sent becomes a lesson holding the sent text', async () => {
  const ctx = await makeUser();
  const draft = 'Hi Priya,\n\nThursday at 3pm works for me. I will bring the budget numbers.\n\nBest,\nJaineel';
  rememberDraft(ctx.userId, ctx.accountId, { mode: 'reply', subject: 'Move our meeting?', from: 'Priya', fromAddress: 'priya@acme.com', incomingText: 'Can we move our meeting to Thursday 3pm?', text: draft, model: 'gemma:gemma3-1b' });

  const unrelated = addMail(ctx, { subject: 'Lunch', from: 'me@example.com', to: ['sam@x.com'], date: T0, outgoing: true, text: 'Pizza on Friday?' });
  assert.equal(learnFromSent(ctx.userId, getMessageRow(ctx.userId, unrelated.id)!), null);

  const sentText = 'Hi Priya,\n\nThursday at 3pm works for me. I will bring the budget numbers and the Q3 forecast.\n\nThanks,\nJaineel';
  const sent = addMail(ctx, { subject: 'Re: Move our meeting?', from: 'me@example.com', to: ['priya@acme.com'], date: T0 + 1000, outgoing: true, text: sentText });
  const lessonId = learnFromSent(ctx.userId, getMessageRow(ctx.userId, sent.id)!);
  assert.ok(lessonId);
  const [lesson] = allLessons(ctx.userId);
  assert.equal(lesson.id, lessonId);
  assert.match(lesson.text, /Q3 forecast/, 'the lesson keeps what the user actually sent');
  assert.equal(lesson.model, 'gemma:gemma3-1b');
  // consumed: the same draft can't produce a second lesson
  assert.equal(learnFromSent(ctx.userId, getMessageRow(ctx.userId, sent.id)!), null);

  // lessons are offered for similar mail on the same account only
  const aura = await buildAuraContext(ctx.userId, { accountId: ctx.accountId, subject: 'Meeting Thursday?', text: 'Could we move the meeting to Thursday at 3pm instead?' });
  assert.ok(aura.examples.some((e) => e.source === 'lesson' && e.ref === lessonId));
  const elsewhere = addAccount(ctx.userId, 'other@example.com');
  const auraOther = await buildAuraContext(ctx.userId, { accountId: elsewhere.accountId, subject: 'Meeting Thursday?', text: 'Could we move the meeting to Thursday at 3pm instead?' });
  assert.ok(!auraOther.examples.some((e) => e.source === 'lesson'));

  forgetAura(ctx.userId, 'lessons');
  assert.equal(allLessons(ctx.userId).length, 0);
});

test('lessons are not recorded when the user turned lesson learning off', async () => {
  const ctx = await makeUser();
  updateSettings(ctx.userId, { ai: { auraLessons: false } });
  rememberDraft(ctx.userId, ctx.accountId, { mode: 'new', subject: 'Hi', from: '', fromAddress: '', incomingText: '', text: 'Hello there team', model: 'gemma:gemma3-1b' });
  const n = db.prepare<[string], { n: number }>("SELECT COUNT(*) AS n FROM ai_memory WHERE user_id = ? AND kind = 'pending'").get(ctx.userId)!.n;
  assert.equal(n, 0);
});

test('semantic memory finds a past reply with no words in common; keywords alone do not', async () => {
  const ctx = await makeUser();
  const incoming = addMail(ctx, { subject: 'Postpone our call', from: 'kim@client.com', date: T0, messageId: '<call@client.com>', text: 'Could we postpone our call to later this week?' });
  addMail(ctx, {
    subject: 'Re: Postpone our call',
    from: 'me@example.com',
    to: ['kim@client.com'],
    date: T0 + days(1),
    outgoing: true,
    inReplyTo: '<call@client.com>',
    text: 'Hi Kim,\n\nSure, later this week is fine with me. Thursday works.\n\nBest,\nMe',
  });
  assert.ok(incoming.id);
  const profile = rebuildProfiles(ctx.userId);
  assert.equal(profile.pairs.length, 1);

  const query = { subject: 'Reschedule?', text: 'Is it possible to push back the meeting a few days?' };
  const lexical = await similarRepliesSmart(ctx.userId, query.subject, query.text, 3, ctx.accountId);
  assert.equal(lexical.length, 0, 'no shared keywords → nothing without semantic memory');

  // Fake embedder: every text about moving a meeting/call maps to the same direction
  const dims = 256;
  const topic = (t: string) => {
    const v = new Float32Array(dims);
    v[/postpone|push back|reschedul|later this week/i.test(t) ? 0 : 1] = 1;
    return v;
  };
  setEmbedderForTests(async (texts) => texts.map(topic));
  try {
    const pairKey = `pair:${profile.pairs[0].replyId}`;
    saveVectors(ctx.userId, [{ key: pairKey, vec: topic('postpone') }]);
    assert.ok(loadVectors(ctx.userId).has(pairKey));
    const semantic = await similarRepliesSmart(ctx.userId, query.subject, query.text, 3, ctx.accountId);
    assert.equal(semantic.length, 1);
    assert.equal(semantic[0].semantic, true);
    assert.ok(semantic[0].similarity > 0.6);

    const aura = await buildAuraContext(ctx.userId, { accountId: ctx.accountId, ...query, fromAddress: 'kim@client.com' });
    assert.equal(aura.contact?.replies, 1);
    assert.equal(aura.contact?.greeting, 'Hi Kim,');
    const block = auraPromptBlock(aura);
    assert.match(block, /later this week is fine/);
    assert.ok(block.length < 2400);
  } finally {
    setEmbedderForTests(null);
  }
});

test('privacy: nothing under services/ai makes network calls except the model downloader and the admin-set local LLM endpoints', () => {
  const root = path.join(import.meta.dirname, '../src/services/ai');
  const allowed = new Set(['providers/net.ts', 'runtime/models.ts']);
  const offenders: string[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.ts')) {
        const rel = path.relative(root, p).split(path.sep).join('/');
        const src = fs.readFileSync(p, 'utf8');
        if (!allowed.has(rel) && /\bfetch\s*\(|from ['"]node:(https?|net|tls|dgram)['"]|require\(['"](https?|net)['"]\)/.test(src)) offenders.push(rel);
      }
    }
  };
  walk(root);
  assert.deepEqual(offenders, []);
  // the downloader only ever talks to pinned Hugging Face revisions
  for (const spec of Object.values(MODELS)) for (const f of spec.files) assert.match(f.url, /^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve\/[0-9a-f]{40}\//);
});

test('model host: IPC round trip, vector truncation, and crash isolation', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aura-models-'));
  const prev = process.env.AURAMAIL_MODELS_DIR;
  process.env.AURAMAIL_MODELS_DIR = dir;
  // Sparse files with the right sizes make the models count as installed without real weights
  for (const id of [EMBED_MODEL, 'gemma3-1b'] as const) {
    for (const f of MODELS[id].files) {
      const p = path.join(modelDir(id), f.path);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.closeSync(fs.openSync(p, 'w'));
      fs.truncateSync(p, f.size);
    }
  }
  setWorkerEntryForTests(path.join(import.meta.dirname, 'helpers/fakeModelWorker.mjs'));
  try {
    const [v] = await embedTexts(['hello']);
    assert.equal(v.length, 256);
    const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
    assert.ok(Math.abs(norm - 1) < 1e-5);

    assert.equal(await generateWith('gemma3-1b', { system: 's', prompt: 'hi' }), 'echo: hi');
    assert.equal(runtimeStatus().running, true);
    // Secrets in the server's environment never reach the model process (checked with a fresh worker)
    stopRuntime();
    process.env.GOOGLE_CLIENT_SECRET = 'do-not-leak';
    try {
      assert.equal(await generateWith('gemma3-1b', { system: 's', prompt: 'env' }), 'clean');
    } finally {
      delete process.env.GOOGLE_CLIENT_SECRET;
    }

    await assert.rejects(generateWith('gemma3-1b', { system: 's', prompt: 'crash' }), /Gemma stopped/);
    // the server keeps going and the worker restarts on the next request
    assert.equal(await generateWith('gemma3-1b', { system: 's', prompt: 'again' }), 'echo: again');
  } finally {
    stopRuntime();
    setWorkerEntryForTests(null);
    if (prev === undefined) delete process.env.AURAMAIL_MODELS_DIR;
    else process.env.AURAMAIL_MODELS_DIR = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('hosts that cannot load llama.cpp (glibc < 2.34, e.g. CloudLinux 8) run Gemma on ONNX; memory limits can be set', async () => {
  const { chatBackend, fitsMachine, specFor, totalMemoryMB } = await import('../src/services/ai/runtime/models');
  const prev = { b: process.env.AURAMAIL_GEMMA_BACKEND, m: process.env.AURAMAIL_MEMORY_MB };
  try {
    process.env.AURAMAIL_GEMMA_BACKEND = 'onnx';
    assert.equal(chatBackend(), 'onnx');
    assert.equal(specFor('gemma3-1b')?.dir, 'gemma-3-1b-onnx');
    assert.equal(specFor('gemma4-e2b'), null, 'no ONNX build of Gemma 4 E2B → unavailable');
    assert.equal(specFor('embeddinggemma-300m')?.dir, 'embeddinggemma-300m');
    for (const f of specFor('gemma3-1b')!.files) assert.match(f.url, /^https:\/\/huggingface\.co\/onnx-community\/gemma-3-1b-it-ONNX\/resolve\/[0-9a-f]{40}\//);

    // A 3 GB plan (Hostinger Cloud Startup) fits Gemma 3 1B + EmbeddingGemma, not Gemma 4 E2B
    process.env.AURAMAIL_MEMORY_MB = '3072';
    assert.equal(totalMemoryMB(), 3072);
    assert.equal(fitsMachine('gemma3-1b'), true);
    process.env.AURAMAIL_GEMMA_BACKEND = 'llama';
    assert.equal(fitsMachine('gemma4-e2b'), false);
  } finally {
    if (prev.b === undefined) delete process.env.AURAMAIL_GEMMA_BACKEND;
    else process.env.AURAMAIL_GEMMA_BACKEND = prev.b;
    if (prev.m === undefined) delete process.env.AURAMAIL_MEMORY_MB;
    else process.env.AURAMAIL_MEMORY_MB = prev.m;
  }
});
