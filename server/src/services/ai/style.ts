/**
 * Style learning from the user's sent mail + reply memory (incoming message → the user's actual reply).
 * Profiles are stored encrypted in ai_profiles: scope '' = all accounts, otherwise one per account id.
 */
import { db } from '../../db';
import { encryptJson, tryDecryptJson } from '../../crypto/cipher';
import { decodeMeta, hasReplyPrefix, normalizeSubject, type MessageRow, type StoredBody, type StoredMeta } from '../store';
import { getSettings } from '../settings';
import { bodyText, capText, contentTokens, firstName, GREETING_RE, SIGNOFF_RE, splitSentences, stripGreetingAndSignoff, stripQuotedAndSignature } from './text';
import type { StyleCard, StyleCardAccount } from '@shared/types';
import { listAccounts } from '../accounts';
import { auraStats } from './aura/memory';
import type { StyleHints } from './engine/compose';
import { cosine, deleteVectors, indexMissing, loadVectors, relevance, tryEmbed } from './aura/vectors';

const PROFILE_VERSION = 4;
const MAX_SCAN = 3000;
const MAX_PAIRS = 400;
const STALE_MS = 60 * 60_000;

export interface ReplyPair {
  incomingId: string;
  replyId: string;
  accountId: string;
  threadId: string;
  date: number;
  incomingSubject: string;
  incomingFromName: string;
  incomingFromAddress: string;
  incomingText: string;
  replyText: string;
}

export interface StyleProfile {
  version: number;
  builtAt: number;
  /** created_at of the newest outgoing message included */
  lastCreatedAt: number;
  processed: string[];
  counts: { messages: number; words: number; sentences: number; contractions: number; exclamations: number; formal: number; casual: number };
  greetings: Record<string, number>;
  signoffs: Record<string, number>;
  signNames: Record<string, number>;
  phrases: Record<string, number>;
  pairs: ReplyPair[];
}

export interface StyleSummary extends StyleHints {
  samples: number;
  tone: 'professional' | 'friendly' | 'formal' | 'concise';
  topPhrases: string[];
  updatedAt: number;
}

type OutRow = Pick<MessageRow, 'id' | 'account_id' | 'thread_id' | 'in_reply_to_hash' | 'message_id_hash' | 'date' | 'created_at' | 'meta_enc' | 'body_enc'>;

function emptyProfile(): StyleProfile {
  return {
    version: PROFILE_VERSION,
    builtAt: Date.now(),
    lastCreatedAt: 0,
    processed: [],
    counts: { messages: 0, words: 0, sentences: 0, contractions: 0, exclamations: 0, formal: 0, casual: 0 },
    greetings: {},
    signoffs: {},
    signNames: {},
    phrases: {},
    pairs: [],
  };
}

const bump = (rec: Record<string, number>, key: string, n = 1) => {
  rec[key] = (rec[key] ?? 0) + n;
};

function topKey(rec: Record<string, number>, min = 1): string | undefined {
  let best: string | undefined;
  let bestN = 0;
  for (const [k, n] of Object.entries(rec)) if (n > bestN) [best, bestN] = [k, n];
  return bestN >= min ? best : undefined;
}

function greetingTemplate(line: string, recipientFirst: string): string {
  let t = line.trim();
  if (recipientFirst) t = t.replace(new RegExp(`\\b${recipientFirst.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'), '{name}');
  if (!t.includes('{name}')) {
    t = t.replace(/^((?:hi|hello|hey|hiya|dear|good (?:morning|afternoon|evening)|morning|greetings)\b\s*)([A-Z][\w'-]*(?:\s+[A-Z][\w'-]*)?)/i, (_m, g: string, n: string) => (/^(all|team|everyone|there|guys|folks)$/i.test(n) ? `${g}${n}` : `${g}{name}`));
  }
  return t.replace(/\s+/g, ' ').replace(/\s*([,!:.])?$/, (_m, p?: string) => p ?? ',');
}

/** Fold one outgoing message (and its reply pair) into the profile. */
function accumulate(userId: string, p: StyleProfile, row: OutRow, meta: StoredMeta, body: StoredBody | null, withPairs = true) {
  if (p.processed.includes(row.id)) return;
  p.processed.push(row.id);
  if (p.processed.length > 5000) p.processed.splice(0, p.processed.length - 5000);
  p.lastCreatedAt = Math.max(p.lastCreatedAt, row.created_at);
  if (!body) return;
  const raw = bodyText(body);
  const clean = stripQuotedAndSignature(raw);
  if (!clean.trim()) return;
  const lines = clean.split('\n').map((l) => l.trim());
  const nonEmpty = lines.filter(Boolean);
  const recipientFirst = firstName(meta.to[0]?.name, meta.to[0]?.address);
  p.counts.messages++;

  if (nonEmpty[0] && GREETING_RE.test(nonEmpty[0])) bump(p.greetings, greetingTemplate(nonEmpty[0], recipientFirst));
  for (let i = nonEmpty.length - 1; i >= Math.max(0, nonEmpty.length - 4); i--) {
    if (SIGNOFF_RE.test(nonEmpty[i])) {
      bump(p.signoffs, nonEmpty[i].replace(/\s*[.!]?$/, '').replace(/,?$/, ','));
      const nameLine = nonEmpty[i + 1];
      if (nameLine && nameLine.split(/\s+/).length <= 3 && /^[A-Z]/.test(nameLine) && !/[.:@]/.test(nameLine)) bump(p.signNames, nameLine);
      break;
    }
  }
  const core = stripGreetingAndSignoff(clean);
  const sentences = splitSentences(core);
  p.counts.sentences += sentences.length;
  p.counts.words += core.split(/\s+/).filter(Boolean).length;
  p.counts.contractions += (core.match(/\b\w+['’](s|re|ve|ll|d|m|t)\b/gi) ?? []).length;
  p.counts.exclamations += (core.match(/!/g) ?? []).length;
  p.counts.formal += (clean.match(/\b(dear|regards|sincerely|kindly|please find|I would|would you|do not hesitate|further information)\b/gi) ?? []).length;
  p.counts.casual += (clean.match(/\b(hey|cheers|gonna|wanna|lol|btw|awesome|cool|no worries|thx)\b|:\)|😀|🙂|👍/gi) ?? []).length;

  const seen = new Set<string>();
  for (const s of sentences) {
    const w = s.toLowerCase().replace(/[^a-z0-9'\s-]/g, ' ').split(/\s+/).filter(Boolean);
    for (let i = 0; i + 3 <= w.length; i++) {
      const gram = w.slice(i, i + 3).join(' ');
      if (contentTokens(gram).length === 0) continue;
      seen.add(gram);
    }
  }
  for (const g of seen) bump(p.phrases, g);
  if (Object.keys(p.phrases).length > 600) {
    const keep = Object.entries(p.phrases).sort((a, b) => b[1] - a[1]).slice(0, 300);
    p.phrases = Object.fromEntries(keep);
  }

  // Reply memory (real replies only: not forwards, not trivially short)
  const isForward = /^\s*(fwd?|fw|wg|tr)\s*:/i.test(meta.subject);
  const incoming = withPairs && !isForward && core.split(/\s+/).filter(Boolean).length >= 4 ? findRepliedMessage(userId, row, meta.subject) : undefined;
  if (incoming && core.trim().length > 0) {
    const inMeta = decodeMeta(userId, incoming);
    const inBody = tryDecryptJson<StoredBody | null>(userId, incoming.body_enc, null);
    const inText = inBody ? stripQuotedAndSignature(bodyText(inBody)) : inMeta.snippet;
    if (inText.trim()) {
      p.pairs = p.pairs.filter((x) => x.replyId !== row.id);
      p.pairs.push({
        incomingId: incoming.id,
        replyId: row.id,
        accountId: row.account_id,
        threadId: row.thread_id,
        date: row.date,
        incomingSubject: inMeta.subject,
        incomingFromName: inMeta.from.name,
        incomingFromAddress: inMeta.from.address,
        incomingText: capText(inText, 1200),
        replyText: capText(clean, 1500),
      });
      p.pairs.sort((a, b) => b.date - a.date);
      if (p.pairs.length > MAX_PAIRS) p.pairs.length = MAX_PAIRS;
    }
  }
}

function findRepliedMessage(userId: string, row: OutRow, subject: string): MessageRow | undefined {
  if (row.in_reply_to_hash) {
    const byId = db
      .prepare<[string, string], MessageRow>('SELECT * FROM messages WHERE user_id = ? AND message_id_hash = ? AND is_outgoing = 0 LIMIT 1')
      .get(userId, row.in_reply_to_hash);
    if (byId) return byId;
  }
  // Without In-Reply-To, only trust "Re: <same subject>" replies within the same conversation
  if (!hasReplyPrefix(subject)) return undefined;
  const candidate = db
    .prepare<[string, string, number], MessageRow>('SELECT * FROM messages WHERE user_id = ? AND thread_id = ? AND is_outgoing = 0 AND is_spam = 0 AND date < ? ORDER BY date DESC LIMIT 1')
    .get(userId, row.thread_id, row.date);
  if (!candidate) return undefined;
  const same = normalizeSubject(decodeMeta(userId, candidate).subject).toLowerCase() === normalizeSubject(subject).toLowerCase();
  return same ? candidate : undefined;
}

/* ───────────── Persistence ───────────── */

const memo = new Map<string, { profile: StyleProfile; updatedAt: number }>();
const memoKey = (userId: string, scope: string) => `${userId}|${scope}`;

function loadProfile(userId: string, scope: string): { profile: StyleProfile; updatedAt: number } | null {
  const key = memoKey(userId, scope);
  const cached = memo.get(key);
  if (cached) return cached;
  const row = db.prepare<[string, string], { data_enc: string; updated_at: number }>('SELECT data_enc, updated_at FROM ai_profiles WHERE user_id = ? AND scope = ?').get(userId, scope);
  if (!row) return null;
  const profile = tryDecryptJson<StyleProfile | null>(userId, row.data_enc, null);
  if (!profile || profile.version !== PROFILE_VERSION) return null;
  const entry = { profile, updatedAt: row.updated_at };
  memo.set(key, entry);
  return entry;
}

function saveProfile(userId: string, scope: string, profile: StyleProfile) {
  const ts = Date.now();
  db.prepare(
    `INSERT INTO ai_profiles (user_id, scope, data_enc, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id, scope) DO UPDATE SET data_enc = excluded.data_enc, updated_at = excluded.updated_at`,
  ).run(userId, scope, encryptJson(userId, profile), ts);
  memo.set(memoKey(userId, scope), { profile, updatedAt: ts });
  vectorCache.delete(userId);
}

/** Full rebuild from the most recent outgoing messages (all scopes). */
export function rebuildProfiles(userId: string): StyleProfile {
  const rows = db
    .prepare<[string, number], OutRow & { message_id_hash: string | null }>(
      `SELECT id, account_id, thread_id, in_reply_to_hash, message_id_hash, date, created_at, meta_enc, body_enc
       FROM messages WHERE user_id = ? AND is_outgoing = 1 AND is_draft = 0 ORDER BY date DESC LIMIT ?`,
    )
    .all(userId, MAX_SCAN);
  const all = emptyProfile();
  const perAccount = new Map<string, StyleProfile>();
  const seenMsgIds = new Set<string>();
  for (const row of rows.reverse()) {
    if (row.message_id_hash) {
      if (seenMsgIds.has(row.message_id_hash)) continue;
      seenMsgIds.add(row.message_id_hash);
    }
    const meta = decodeMeta(userId, row);
    const body = tryDecryptJson<StoredBody | null>(userId, row.body_enc, null);
    accumulate(userId, all, row, meta, body);
    let acc = perAccount.get(row.account_id);
    if (!acc) perAccount.set(row.account_id, (acc = emptyProfile()));
    accumulate(userId, acc, row, meta, body, false); // pairs live in the '' scope only
  }
  all.builtAt = Date.now();
  saveProfile(userId, '', all);
  for (const [accountId, p] of perAccount) {
    p.builtAt = all.builtAt;
    saveProfile(userId, accountId, p);
  }
  return all;
}

function newestOutgoingCreatedAt(userId: string): number {
  return db.prepare<[string], { m: number | null }>('SELECT MAX(created_at) AS m FROM messages WHERE user_id = ? AND is_outgoing = 1').get(userId)?.m ?? 0;
}

/** Profile for a scope, rebuilt lazily when missing or stale (>1h and new sent mail exists). */
export function getProfile(userId: string, scope = ''): StyleProfile | null {
  if (!getSettings(userId).ai.learnFromSent) return null;
  let entry = loadProfile(userId, '');
  if (!entry || (Date.now() - entry.updatedAt > STALE_MS && newestOutgoingCreatedAt(userId) > entry.profile.lastCreatedAt)) {
    rebuildProfiles(userId);
    entry = loadProfile(userId, '');
  }
  if (!scope) return entry?.profile ?? null;
  return loadProfile(userId, scope)?.profile ?? entry?.profile ?? null;
}

export function summarizeProfile(p: StyleProfile | null, updatedAt = Date.now()): StyleSummary {
  if (!p || p.counts.messages === 0) return { samples: 0, tone: 'professional', topPhrases: [], updatedAt };
  const c = p.counts;
  const avgWords = c.messages ? Math.round(c.words / c.messages) : 0;
  // Already accumulated on every sample, never read until now: whether they write short punchy lines or long
  // subordinate ones is the loudest "sounds like me" signal after the greeting.
  const avgSentenceWords = c.sentences ? Math.round(c.words / c.sentences) : 0;
  const formalScore = c.formal - c.casual - c.contractions / Math.max(1, c.messages) * 0.3;
  const formality: StyleSummary['formality'] = formalScore > c.messages * 0.8 ? 'formal' : c.casual + c.exclamations > c.messages ? 'casual' : 'neutral';
  const tone: StyleSummary['tone'] = formality === 'formal' ? 'formal' : formality === 'casual' ? 'friendly' : avgWords > 0 && avgWords < 25 ? 'concise' : 'professional';
  return {
    samples: c.messages,
    greeting: topKey(p.greetings),
    signoff: topKey(p.signoffs),
    signName: topKey(p.signNames),
    formality,
    avgWords,
    avgSentenceWords,
    tone,
    topPhrases: Object.entries(p.phrases)
      .filter(([, n]) => n >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([g]) => g),
    updatedAt,
  };
}

export function getStyleSummary(userId: string, accountId?: string | null): StyleSummary {
  const p = getProfile(userId, accountId ?? '');
  const general = accountId ? getProfile(userId, '') : p;
  const s = summarizeProfile(p);
  // fall back to the all-accounts profile for fields the account profile hasn't learned yet
  if (accountId && general && general !== p) {
    const g = summarizeProfile(general);
    s.greeting ??= g.greeting;
    s.signoff ??= g.signoff;
    s.signName ??= g.signName;
  }
  return s;
}

/* ───────────── Incremental learning ───────────── */

const pending = new Map<string, Set<string>>();
const timers = new Map<string, NodeJS.Timeout>();

export function queueOutgoing(userId: string, messageId: string) {
  let set = pending.get(userId);
  if (!set) pending.set(userId, (set = new Set()));
  set.add(messageId);
  if (timers.has(userId)) return;
  timers.set(
    userId,
    setTimeout(() => {
      timers.delete(userId);
      const ids = [...(pending.get(userId) ?? [])];
      pending.delete(userId);
      try {
        applyIncremental(userId, ids);
      } catch (err) {
        console.error('[ai] style update failed', (err as Error).message);
      }
    }, 15_000).unref(),
  );
}

function applyIncremental(userId: string, ids: string[]) {
  if (!getSettings(userId).ai.learnFromSent) return;
  const all = loadProfile(userId, '');
  if (!all) return; // built lazily on first use
  const stmt = db.prepare<[string, string], OutRow>(
    'SELECT id, account_id, thread_id, in_reply_to_hash, message_id_hash, date, created_at, meta_enc, body_enc FROM messages WHERE id = ? AND user_id = ? AND is_outgoing = 1',
  );
  const touched = new Map<string, StyleProfile>();
  for (const id of ids) {
    const row = stmt.get(id, userId);
    if (!row) continue;
    const meta = decodeMeta(userId, row);
    const body = tryDecryptJson<StoredBody | null>(userId, row.body_enc, null);
    accumulate(userId, all.profile, row, meta, body);
    const acc = touched.get(row.account_id) ?? loadProfile(userId, row.account_id)?.profile ?? emptyProfile();
    accumulate(userId, acc, row, meta, body, false);
    touched.set(row.account_id, acc);
  }
  saveProfile(userId, '', all.profile);
  for (const [accountId, p] of touched) saveProfile(userId, accountId, p);
}

export function forgetStyle(userId: string) {
  for (const k of memo.keys()) if (k.startsWith(userId + '|')) memo.delete(k);
  vectorCache.delete(userId);
  pending.delete(userId);
}

/* ───────────── Similarity over reply memory (TF-IDF cosine) ───────────── */

interface VectorIndex {
  key: string;
  idf: Map<string, number>;
  vectors: { pair: ReplyPair; vec: Map<string, number>; norm: number }[];
}

const vectorCache = new Map<string, VectorIndex>();

function termFreq(text: string): Map<string, number> {
  const tf = new Map<string, number>();
  for (const t of contentTokens(text)) tf.set(t, (tf.get(t) ?? 0) + 1);
  return tf;
}

function pairDoc(subject: string, text: string) {
  // subject words count double: they carry the topic
  return `${subject} ${subject} ${text}`;
}

function buildIndex(userId: string, profile: StyleProfile): VectorIndex {
  const key = `${profile.builtAt}:${profile.pairs.length}:${profile.pairs[0]?.replyId ?? ''}`;
  const cached = vectorCache.get(userId);
  if (cached && cached.key === key) return cached;
  const docs = profile.pairs.map((pair) => ({ pair, tf: termFreq(pairDoc(pair.incomingSubject.replace(/^(re|fwd?|aw):\s*/gi, ''), pair.incomingText)) }));
  const df = new Map<string, number>();
  for (const d of docs) for (const t of d.tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const N = docs.length;
  const idf = new Map<string, number>();
  for (const [t, n] of df) idf.set(t, Math.log(1 + (N + 1) / (n + 0.5)));
  const vectors = docs.map(({ pair, tf }) => {
    const vec = new Map<string, number>();
    let norm = 0;
    for (const [t, f] of tf) {
      const w = (1 + Math.log(f)) * (idf.get(t) ?? 0);
      vec.set(t, w);
      norm += w * w;
    }
    return { pair, vec, norm: Math.sqrt(norm) };
  });
  const index = { key, idf, vectors };
  vectorCache.set(userId, index);
  return index;
}

export function similarReplies(userId: string, subject: string, text: string, limit = 3, accountId?: string): { pair: ReplyPair; similarity: number }[] {
  const profile = getProfile(userId, '');
  if (!profile || profile.pairs.length === 0) return [];
  const index = buildIndex(userId, profile);
  const qtf = termFreq(pairDoc(subject.replace(/^(re|fwd?|aw):\s*/gi, ''), text));
  const qvec = new Map<string, number>();
  let qnorm = 0;
  for (const [t, f] of qtf) {
    const idf = index.idf.get(t) ?? Math.log(1 + (index.vectors.length + 1) / 0.5);
    const w = (1 + Math.log(f)) * idf;
    qvec.set(t, w);
    qnorm += w * w;
  }
  qnorm = Math.sqrt(qnorm);
  if (qnorm === 0) return [];
  return index.vectors
    .map(({ pair, vec, norm }) => {
      let dot = 0;
      for (const [t, w] of qvec) {
        const v = vec.get(t);
        if (v) dot += v * w;
      }
      let sim = norm ? dot / (norm * qnorm) : 0;
      if (accountId && pair.accountId === accountId) sim *= 1.05;
      return { pair, similarity: Math.min(1, sim) };
    })
    .filter((x) => x.similarity > 0)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit);
}

/* ───────────── Semantic reply memory (EmbeddingGemma) ───────────── */

function pairKeyText(pair: Pick<ReplyPair, 'incomingSubject' | 'incomingText'>): string {
  return `${pair.incomingSubject.replace(/^(re|fwd?|aw):\s*/gi, '')}\n${pair.incomingText}`;
}

/** Queue vectors for reply pairs that don't have one yet (no-op when semantic memory is off or unavailable). */
export function indexReplyMemory(userId: string) {
  const profile = getProfile(userId, '');
  if (!profile?.pairs.length) return;
  // Drop vectors of replies that fell out of the (bounded) reply memory
  const live = new Set(profile.pairs.map((p) => `pair:${p.replyId}`));
  const stale = [...loadVectors(userId).keys()].filter((k) => k.startsWith('pair:') && !live.has(k));
  if (stale.length) deleteVectors(userId, stale);
  indexMissing(
    userId,
    profile.pairs.map((p) => ({ key: `pair:${p.replyId}`, text: pairKeyText(p) })),
  );
}

/**
 * Like similarReplies, but matches by meaning when EmbeddingGemma vectors exist: "can we push our call to Thursday?"
 * finds the reply you wrote to "is it OK to move the meeting to later in the week?" even with no words in common.
 * Keyword similarity still counts, and is used alone when semantic memory is unavailable.
 */
export async function similarRepliesSmart(userId: string, subject: string, text: string, limit = 3, accountId?: string): Promise<{ pair: ReplyPair; similarity: number; semantic: boolean }[]> {
  const profile = getProfile(userId, '');
  if (!profile?.pairs.length) return [];
  // Score every pair, not the lexical top 50. The blend below reads a lexical score for each pair it considers,
  // so a shorter list left the other 350 at lexical 0 — and a reply that matched semantically but fell outside
  // the lexical head was marked down by the whole 0.3 lexical term, which is exactly the reply worth surfacing.
  const keyword = similarReplies(userId, subject, text, profile.pairs.length, accountId);
  indexReplyMemory(userId);
  const vectors = loadVectors(userId);
  const [q] = (vectors.size ? await tryEmbed(userId, [pairKeyText({ incomingSubject: subject, incomingText: capText(text, 1200) })]) : null) ?? [];
  if (!q) return keyword.slice(0, limit).map((k) => ({ ...k, semantic: false }));
  const kw = new Map(keyword.map((k) => [k.pair.replyId, k.similarity]));
  return profile.pairs
    .map((pair) => {
      const v = vectors.get(`pair:${pair.replyId}`);
      const lexical = kw.get(pair.replyId) ?? 0;
      if (!v) return { pair, similarity: lexical, semantic: false };
      let sim = Math.max(lexical, 0.7 * relevance(cosine(q, v)) + 0.3 * lexical);
      if (accountId && pair.accountId === accountId) sim = Math.min(1, sim * 1.05);
      return { pair, similarity: sim, semantic: true };
    })
    .filter((x) => x.similarity > 0)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, limit);
}

/**
 * What AuraAI has worked out about how the user writes, per mailbox.
 *
 * `getStyleSummary` has never been exposed by a route, so a greeting learned wrongly — from a run of forwarded
 * newsletters, say — was invisible and stayed wrong forever. Showing it is what makes the rest correctable.
 */
export function styleCard(userId: string): StyleCard {
  const accounts = listAccounts(userId);
  const out: StyleCardAccount[] = [];
  const entry = (accountId: string, accountName: string, s: StyleSummary): StyleCardAccount => ({
    accountId,
    accountName,
    samples: s.samples,
    ...(s.greeting ? { greeting: s.greeting } : {}),
    ...(s.signoff ? { signoff: s.signoff } : {}),
    ...(s.signName ? { signName: s.signName } : {}),
    ...(s.formality ? { formality: s.formality } : {}),
    ...(s.avgWords ? { avgWords: s.avgWords } : {}),
    ...(s.avgSentenceWords ? { avgSentenceWords: s.avgSentenceWords } : {}),
    topPhrases: s.topPhrases.slice(0, 6),
    updatedAt: s.updatedAt,
  });
  if (accounts.length > 1) out.push(entry('', 'All mailboxes', getStyleSummary(userId)));
  for (const a of accounts) {
    // getProfile falls back to the all-accounts profile when a mailbox has no profile of its own, which is right
    // for writing a draft — better someone's voice than none — but wrong here. Reporting a mailbox that has never
    // sent anything as having a greeting, a register and twelve samples is simply untrue, and this card exists to
    // be believed.
    const own = getProfile(userId, a.id);
    out.push(entry(a.id, a.displayName || a.email, own && own !== getProfile(userId, '') ? getStyleSummary(userId, a.id) : summarizeProfile(null)));
  }
  const profile = getProfile(userId, '');
  const stats = auraStats(userId);
  return {
    accounts: out,
    learnedFrom: { replies: profile?.pairs.length ?? 0, lessons: stats.lessons, notes: stats.notes },
    learning: getSettings(userId).ai.learnFromSent,
  };
}
