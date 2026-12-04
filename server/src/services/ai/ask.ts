/**
 * Ask AI — question answering over the user's own mail (retrieval over the blind index + metadata),
 * with an LLM when available and a precise extractive answer otherwise. Conversations persist encrypted.
 */
import * as chrono from 'chrono-node';
import type { AskConversation, AskReference, AskRequest, AskResponse, MessageSummary } from '@shared/types';
import { db, placeholders } from '../../db';
import { encryptJson, tryDecryptJson } from '../../crypto/cipher';
import { newId } from '../../lib/ids';
import { HttpError } from '../../lib/http';
import { getMessageDetail, getMessageSummaries } from '../store';
import { getAccount } from '../accounts';
import { executeSearch, groupIds, intersectTokens, parseSearchQuery, tokenCount } from '../search/query';
import { normTokens, termGroup } from '../search/tokenize';
import { cached } from './cache';
import { resolveProvider, runAI } from './providers';
import { attachmentFacts, topSentences } from './engine/analyze';
import { getAttachmentTextSafe } from '../attachments';
import { detectKind } from '../attachments/extract';
import { SYSTEM_BASE } from './prompts';
import { getSettings } from '../settings';
import { notesFor } from './aura/memory';
import { looksLikeCalendarCommand } from '@shared/calendarCommand';
import { runCalendarCommand, titleFromCommand } from '../calendar/aiCommand';
import { bodyText, capText, contentTokens, fold, formatDateTime, formatDay, splitSentences, stripQuotedAndSignature } from './text';

/* ───────────── Types ───────────── */

interface Person {
  term: string;
  /** field-qualified index tokens that must all match, e.g. ["from:priya"] */
  tokens: string[];
}

export interface AskState {
  people: Person[];
  direction: 'from' | 'to' | 'any';
  topics: string[];
  after?: number;
  before?: number;
  rangeLabel?: string;
  hasAttachment?: boolean;
  lastRefIds: string[];
  /** the calendar entry the last calendar command added or changed ("remind me an hour before too") */
  lastEventId?: string;
}

interface StoredConversation {
  title: string;
  messages: AskConversation['messages'];
  state?: AskState;
}

type Intent = 'count' | 'when' | 'latest' | 'first' | 'amount' | 'what' | 'list' | 'general';

/* ───────────── Question parsing ───────────── */

const QUESTION_WORDS = new Set(
  (
    'when what which who whom whose where why how many much did does do was were is are have has had will would can could should ' +
    'i me my mine we us our you your email emails mail mails message messages thread threads conversation conversations inbox ' +
    'receive received receiving get got getting sent send sending wrote write written reply replied replies say said says tell told ' +
    'show find list give search look any anything something someone anyone latest last recent most newest first earliest oldest ' +
    'about regarding re from to with by the a an of in on at for and or ever all there that this it its those these ago number count ' +
    'please ok okay also just summary summarize summarise mention mentioned talk talked discuss discussed ask asked amount total cost price ' +
    'today yesterday tomorrow week weeks month months year years day days since before after between past previous next this ' +
    'monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december ' +
    'jan feb mar apr jun jul aug sep sept oct nov dec attachment attachments attached file files document documents know let see' +
    ' been being from he she they them him her his their'
  ).split(/\s+/),
);

function startOfDay(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

const MONTH_NAMES = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

export function parseDateRange(q: string, now = new Date()): { after?: number; before?: number; label: string } | null {
  const s = q.toLowerCase();
  const day = 86_400_000;
  const today = startOfDay(now);
  let m: RegExpMatchArray | null;
  if (/\btoday\b/.test(s)) return { after: today, label: 'today' };
  if (/\byesterday\b/.test(s)) return { after: today - day, before: today, label: 'yesterday' };
  const weekStart = today - ((now.getDay() + 6) % 7) * day;
  if (/\bthis week\b/.test(s)) return { after: weekStart, label: 'this week' };
  if (/\blast week\b/.test(s)) return { after: weekStart - 7 * day, before: weekStart, label: 'last week' };
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  if (/\bthis month\b/.test(s)) return { after: monthStart, label: 'this month' };
  if (/\blast month\b/.test(s)) return { after: new Date(now.getFullYear(), now.getMonth() - 1, 1).getTime(), before: monthStart, label: 'last month' };
  if (/\bthis year\b/.test(s)) return { after: new Date(now.getFullYear(), 0, 1).getTime(), label: 'this year' };
  if (/\blast year\b/.test(s)) return { after: new Date(now.getFullYear() - 1, 0, 1).getTime(), before: new Date(now.getFullYear(), 0, 1).getTime(), label: 'last year' };
  if ((m = s.match(/\b(?:in the |over the |during the )?(?:past|last)\s+(\d+|few|couple of)\s+(day|week|month|year)s?\b/))) {
    const n = m[1] === 'few' ? 3 : m[1] === 'couple of' ? 2 : Number(m[1]);
    const unit = { day: day, week: 7 * day, month: 30 * day, year: 365 * day }[m[2] as 'day'];
    return { after: now.getTime() - n * unit, label: `in the last ${n} ${m[2]}${n === 1 ? '' : 's'}` };
  }
  if ((m = s.match(/\b(\d+)\s+(day|week|month)s?\s+ago\b/))) {
    const n = Number(m[1]);
    const unit = { day: day, week: 7 * day, month: 30 * day }[m[2] as 'day'];
    const center = startOfDay(new Date(now.getTime() - n * unit));
    const span = m[2] === 'day' ? day : unit;
    return { after: center, before: center + span, label: `${n} ${m[2]}${n === 1 ? '' : 's'} ago` };
  }
  if ((m = s.match(new RegExp(`\\b(?:in|during|for)\\s+(${MONTH_NAMES.join('|')})(?:\\s+(\\d{4}))?\\b`)))) {
    const month = MONTH_NAMES.indexOf(m[1]);
    let year = m[2] ? Number(m[2]) : now.getFullYear();
    if (!m[2] && month > now.getMonth()) year -= 1;
    return { after: new Date(year, month, 1).getTime(), before: new Date(year, month + 1, 1).getTime(), label: `in ${m[1][0].toUpperCase() + m[1].slice(1)} ${year}` };
  }
  const refDate = (text: string) => chrono.parse(text, now, { forwardDate: false })[0]?.start.date();
  if ((m = s.match(/\bbetween\s+(.+?)\s+and\s+(.+?)(?:[?.]|$)/))) {
    const a = refDate(m[1]);
    const b = refDate(m[2]);
    if (a && b) return { after: startOfDay(a), before: startOfDay(b) + day, label: `between ${formatDay(a.getTime(), false)} and ${formatDay(b.getTime(), false)}` };
  }
  if ((m = s.match(/\b(since|after)\s+(.+?)(?:[?.,]|$)/))) {
    const a = refDate(m[2]);
    if (a) return { after: m[1] === 'after' ? startOfDay(a) + day : startOfDay(a), label: `${m[1]} ${formatDay(a.getTime(), false)}` };
  }
  if ((m = s.match(/\bbefore\s+(.+?)(?:[?.,]|$)/))) {
    const b = refDate(m[1]);
    if (b) return { before: startOfDay(b), label: `before ${formatDay(b.getTime(), false)}` };
  }
  if ((m = s.match(/\bon\s+((?:mon|tues|wednes|thurs|fri|satur|sun)day|\d{1,2}(?:st|nd|rd|th)?\s+\w+|\w+\s+\d{1,2}(?:st|nd|rd|th)?)\b/))) {
    const a = refDate(m[1]);
    if (a) return { after: startOfDay(a), before: startOfDay(a) + day, label: `on ${formatDay(a.getTime(), false)}` };
  }
  return null;
}

function detectIntent(q: string): Intent {
  const s = q
    .toLowerCase()
    .replace(/\b(last|past|this|next)\s+(\d+\s+|few\s+|couple of\s+)?(day|week|month|year|weekend|quarter)s?\b/g, ' ')
    .replace(/\b(yesterday|today)\b/g, ' ');
  if (/\bhow many\b|\bnumber of\b|\bcount\b|\bhow often\b/.test(s)) return 'count';
  if (/\bhow much\b|\bamount\b|\btotal\b|\bcost\b|\bprice\b|\bowe\b|\bbalance\b/.test(s)) return 'amount';
  if (/\bwhen\b|\bwhat (date|day|time)\b/.test(s)) return 'when';
  if (/\b(first|earliest|oldest)\b/.test(s)) return 'first';
  if (/\b(latest|last|most recent|newest|recent)\b/.test(s)) return 'latest';
  if (/\bwhat\b|\bsay\b|\bsaid\b|\bsummar|\bdetails?\b|\bmention|\btell me about\b|\bexplain\b/.test(s)) return 'what';
  if (/\b(show|list|find|which|any|search)\b/.test(s) || /^(all\s+)?(emails?|messages?|mails?|threads?)\b/.test(s.trim())) return 'list';
  return 'general';
}

/** Candidate words that could name a person/company (resolved against the index). */
function personCandidates(question: string): string[][] {
  const out: string[][] = [];
  const addrs = question.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? [];
  for (const a of addrs) out.push([a.toLowerCase()]);
  const stripped = question.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, ' ');
  const domains = stripped.match(/\b[a-z0-9-]+\.(?:com|io|co|org|net|dev|ai|app|uk|de|fr|in|us|biz|info|me|tech|shop)(?:\.[a-z]{2})?\b/gi) ?? [];
  for (const d of domains) out.push([d.toLowerCase()]);
  // "from X Y", "by X", "with X", "to X", "X's", "did X say"
  const patterns = [
    /\b(?:from|by|with|to|cc|and|or)\s+([A-Za-z][\w'-]*(?:\s+[A-Z][\w'-]*)?)/g,
    /\b([A-Za-z][\w-]*)'s\b/g,
    /\bdid\s+([A-Za-z][\w'-]*(?:\s+[A-Z][\w'-]*)?)\s+(?:say|send|write|mention|ask|reply|share|email|want|need)\b/gi,
    /\b([A-Z][a-z][\w'-]*(?:\s+[A-Z][\w'-]*)?)\b/g,
  ];
  for (const re of patterns) {
    for (const m of stripped.matchAll(re)) {
      const words = m[1].split(/\s+/).map((w) => w.toLowerCase().replace(/'s$/, '')).filter((w) => w.length > 1 && !QUESTION_WORDS.has(w));
      if (words.length) out.push(words);
      if (words.length === 2) out.push([words[0]]);
    }
  }
  return out;
}

function resolvePeople(userId: string, question: string, direction: AskState['direction']): Person[] {
  const people: Person[] = [];
  const seen = new Set<string>();
  for (const words of personCandidates(question)) {
    const key = words.join(' ');
    if (seen.has(key)) continue;
    seen.add(key);
    const exact = words.length === 1 && (words[0].includes('@') || words[0].includes('.'));
    const fields = direction === 'to' ? ['to', 'from'] : ['from', 'to'];
    for (const field of fields) {
      const tokens = exact ? [`${field}:${words[0]}`] : words.flatMap((w) => normTokens(w)).map((t) => `${field}:${t}`);
      if (!tokens.length) continue;
      if (tokens.every((t) => tokenCount(userId, t) > 0)) {
        if (people.some((p) => p.tokens.join() === tokens.join() || (p.term.includes(key) && p.tokens[0].startsWith(field)))) break;
        people.push({ term: key, tokens });
        break;
      }
    }
  }
  // "Priya Shah" and "Priya" both matched → keep the more specific one
  return people.filter((p) => !people.some((o) => o !== p && o.term.startsWith(p.term + ' ') && o.tokens[0].split(':')[0] === p.tokens[0].split(':')[0]));
}

export function parseQuestion(userId: string, question: string, previous?: AskState): { state: AskState; intent: Intent; followUp: boolean } {
  const q = question.trim();
  const lower = q.toLowerCase();
  const intent = detectIntent(q);
  let direction: AskState['direction'] = 'any';
  if (/\b(i|did i|have i|i've|i have)\s+(sent|send|email(ed)?|wrote|write|repl(ied|y)|forward(ed)?|messaged)\b|\b(my|our)\s+(emails?|repl(y|ies)|messages?)\s+to\b|\bsent to\b/.test(lower)) direction = 'to';
  else if (/\bfrom\b|\b(receive|received|get|got)\b|\bdid\s+\w+\s+(say|send|write|mention|ask|share)\b/.test(lower)) direction = 'from';

  let people = resolvePeople(userId, q, direction);
  if (direction === 'any' && people.length) direction = people[0].tokens[0].startsWith('to:') ? 'to' : 'from';
  if (direction === 'to') people = people.map((p) => ({ ...p, tokens: p.tokens.map((t) => t.replace(/^from:/, 'to:')) }));
  if (direction === 'from') people = people.map((p) => ({ ...p, tokens: p.tokens.map((t) => t.replace(/^to:/, 'from:')) }));

  const peopleWords = new Set(people.flatMap((p) => p.term.split(/[\s@.]+/)));
  const range = parseDateRange(q);
  const rangeWords = new Set(range ? contentTokens(range.label) : []);
  const topics = [...new Set(contentTokens(q).filter((w) => !QUESTION_WORDS.has(w) && !peopleWords.has(w) && !rangeWords.has(w) && !/^\d{1,2}$/.test(w)))];
  const hasAttachment = /\b(attachments?|attached|files?|documents?)\b/.test(lower) && !topics.length ? true : undefined;

  const followUp = !!previous && (/^(and|also|what about|how about|and what|ok|okay|then)\b/i.test(q) || /\b(he|she|they|them|him|her|his|their|it|that|this|those|these|the same)\b/i.test(q) || q.split(/\s+/).length <= 4);
  const state: AskState = {
    people,
    direction,
    topics,
    after: range?.after,
    before: range?.before,
    rangeLabel: range?.label,
    hasAttachment,
    lastRefIds: [],
  };
  if (followUp && previous) {
    if (!state.people.length) {
      state.people = previous.people;
      if (state.direction === 'any' || !people.length) state.direction = previous.direction;
    }
    if (!state.topics.length && /\b(it|that|this|those|these|same|thread|email|one)\b/i.test(q)) state.topics = previous.topics;
    if (!range && previous.rangeLabel) {
      state.after = previous.after;
      state.before = previous.before;
      state.rangeLabel = previous.rangeLabel;
    }
  }
  return { state, intent, followUp };
}

/* ───────────── Retrieval ───────────── */

interface Hit {
  id: string;
  date: number;
  threadId: string;
  isOutgoing: boolean;
}

interface Retrieved {
  all: Hit[];
  /** matched topic-token count per message id */
  topicHits: Map<string, number>;
  topicMode: 'all' | 'some' | 'none';
}

function retrieve(userId: string, state: AskState, accountId: string | null, followUpRefs: string[]): Retrieved {
  let candidates: Set<string> | null = null;
  if (state.people.length) {
    candidates = new Set();
    for (const p of state.people) for (const id of intersectTokens(userId, p.tokens) ?? []) candidates.add(id);
  }
  const topicHits = new Map<string, number>();
  let topicMode: Retrieved['topicMode'] = 'none';
  if (state.topics.length) {
    // topic words match the body, subject or attachment names
    const lists = state.topics.map((t) => groupIds(userId, termGroup(t, ['subject', 'att'])));
    for (const list of lists) for (const id of list) if (!candidates || candidates.has(id)) topicHits.set(id, (topicHits.get(id) ?? 0) + 1);
    const all = [...topicHits.entries()].filter(([, n]) => n === state.topics.length).map(([id]) => id);
    if (all.length) {
      topicMode = 'all';
      candidates = new Set(all);
    } else if (topicHits.size) {
      topicMode = 'some';
      candidates = new Set(topicHits.keys());
    } else if (candidates && candidates.size) {
      topicMode = 'none'; // person matched but topic words didn't — fall back to the person's mail
    } else if (followUpRefs.length) {
      candidates = new Set(followUpRefs);
    } else {
      candidates = new Set();
    }
  }
  if (candidates && candidates.size === 0) return { all: [], topicHits, topicMode };

  const parsed = parseSearchQuery('');
  parsed.after = state.after;
  parsed.before = state.before;
  if (state.hasAttachment) parsed.hasAttachment = true;
  parsed.empty = false;
  const rows = executeSearch(userId, parsed, { scope: accountId ? 'account' : 'all', accountId: accountId ?? undefined, restrictTo: candidates });
  // Plaintext columns only (no decryption) — counts over thousands of matches stay cheap, which is exactly why
  // this runs over EVERY match. It used to run over the first 200, and the count was reported from that: a
  // mailbox with 250 matching emails was told "I found 200 emails", a wrong number stated as a fact. Capping
  // belongs on the expensive work further down, not on arithmetic.
  const light = new Map<string, { thread_id: string; is_outgoing: number; is_spam: number; is_draft: number }>();
  const ids = rows.map((r) => r.id);
  for (let i = 0; i < ids.length; i += 900) {
    const chunk = ids.slice(i, i + 900);
    const found = db
      .prepare(`SELECT id, thread_id, is_outgoing, is_spam, is_draft FROM messages WHERE user_id = ? AND id IN (${placeholders(chunk.length)})`)
      .all(userId, ...chunk) as { id: string; thread_id: string; is_outgoing: number; is_spam: number; is_draft: number }[];
    for (const f of found) light.set(f.id, f);
  }
  let all: Hit[] = [];
  for (const r of rows) {
    const l = light.get(r.id);
    if (!l || l.is_spam || l.is_draft) continue;
    all.push({ id: r.id, date: r.date, threadId: l.thread_id, isOutgoing: !!l.is_outgoing });
  }
  if (state.people.length && state.direction === 'from') all = all.filter((m) => !m.isOutgoing);
  if (state.people.length && state.direction === 'to') all = all.filter((m) => m.isOutgoing);
  return { all, topicHits, topicMode };
}

/** Decrypt summaries on demand (memoised per request). */
function summaryLoader(userId: string) {
  const memo = new Map<string, MessageSummary>();
  return (ids: string[]): MessageSummary[] => {
    const missing = ids.filter((id) => !memo.has(id));
    for (const s of getMessageSummaries(userId, missing)) memo.set(s.id, s);
    return ids.map((id) => memo.get(id)).filter((s): s is MessageSummary => !!s);
  };
}

/* ───────────── Answer composition ───────────── */

function toRef(m: MessageSummary): AskReference {
  return { messageId: m.id, threadId: m.threadId, accountId: m.accountId, subject: m.subject, from: m.from, date: m.date, snippet: m.snippet };
}

function dominantParty(msgs: MessageSummary[], direction: AskState['direction']): { name: string; address: string } | null {
  const counts = new Map<string, { name: string; address: string; n: number }>();
  for (const m of msgs.slice(0, 100)) {
    const parties = direction === 'to' ? [...m.to, ...m.cc] : [m.from];
    for (const p of parties) {
      const key = p.address.toLowerCase();
      if (!key) continue;
      const e = counts.get(key) ?? { name: p.name, address: p.address, n: 0 };
      e.n++;
      if (!e.name && p.name) e.name = p.name;
      counts.set(key, e);
    }
  }
  const best = [...counts.values()].sort((a, b) => b.n - a.n)[0];
  return best ?? null;
}

function partyLabel(state: AskState, msgs: MessageSummary[]): string {
  if (!state.people.length) return '';
  const matching = msgs.filter((m) => {
    const parties = state.direction === 'to' ? [...m.to, ...m.cc] : [m.from];
    return parties.some((p) => state.people.some((person) => person.tokens.every((t) => fold(`${p.name} ${p.address}`).includes(t.split(':')[1].split('@')[0]))));
  });
  const party = dominantParty(matching.length ? matching : msgs, state.direction);
  if (!party) return state.people.map((p) => p.term).join(' / ');
  const distinct = new Set((matching.length ? matching : msgs).map((m) => (state.direction === 'to' ? m.to[0]?.address : m.from.address)?.toLowerCase()));
  if (distinct.size > 1 && state.people.length === 1 && !state.people[0].term.includes('@')) {
    const domain = party.address.split('@')[1];
    const allSameDomain = [...distinct].every((a) => a?.endsWith('@' + domain));
    if (allSameDomain) return `${party.name ? party.name.replace(/\s*<.*$/, '') + ' and others at ' : ''}${domain}`;
  }
  return party.name ? `${party.name} (${party.address})` : party.address;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function whenText(ms: number) {
  const d = new Date(ms);
  return `${formatDay(ms)} at ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function relevantSentences(text: string, topics: string[], n: number, fallback = true): string[] {
  const sentences = splitSentences(stripQuotedAndSignature(text)).filter((s) => s.split(/\s+/).length >= 3 && !/^(hi|hello|hey|dear|thanks|best|regards)\b/i.test(s));
  if (!topics.length) return topSentences(sentences, n);
  const scored = sentences
    .map((s, i) => {
      const toks = new Set(contentTokens(s));
      const hits = topics.filter((t) => toks.has(t) || [...toks].some((x) => x.startsWith(t) && t.length >= 4)).length;
      return { s, i, hits };
    })
    .filter((x) => x.hits > 0)
    .sort((a, b) => b.hits - a.hits || a.i - b.i)
    .slice(0, n)
    .sort((a, b) => a.i - b.i);
  if (scored.length) return scored.map((x) => x.s);
  return fallback ? topSentences(sentences, Math.min(n, 1)) : [];
}

async function attachmentSnippets(userId: string, m: MessageSummary, topics: string[], wantAmounts: boolean): Promise<string[]> {
  const out: string[] = [];
  for (const a of m.attachments.filter((x) => !x.inline && x.size < 10 * 1024 * 1024 && !['image', 'audio', 'video', 'unsupported'].includes(detectKind(x.filename, x.contentType))).slice(0, 2)) {
    const r = await Promise.race([getAttachmentTextSafe(userId, m.id, a.id), new Promise<null>((res) => setTimeout(() => res(null), 4000).unref())]);
    if (!r?.text.trim()) continue;
    const facts = attachmentFacts(r.filename, r.text);
    const hit = topics.length ? relevantSentences(r.text, topics, 1, false)[0] : undefined;
    if (wantAmounts && facts?.facts.length) out.push(`${r.filename} — ${facts.facts.slice(0, 3).join('; ')}`);
    else if (hit) out.push(`${r.filename} — "${capText(hit, 180)}"`);
    else if (facts?.facts.length) out.push(`${r.filename} — ${facts.facts.slice(0, 3).join('; ')}`);
  }
  return out;
}

async function localAnswer(userId: string, question: string, intent: Intent, state: AskState, r: Retrieved, refs: MessageSummary[], load: (ids: string[]) => MessageSummary[]): Promise<string> {
  const range = state.rangeLabel ? ` ${state.rangeLabel}` : '';
  const topicText = state.topics.length ? ` about "${state.topics.join(' ')}"` : '';
  const byDateHits = r.all.slice().sort((a, b) => b.date - a.date);
  const who = partyLabel(state, load(byDateHits.slice(0, 60).map((h) => h.id)));
  const verb = state.direction === 'to' ? 'sent' : 'received';
  const prep = state.direction === 'to' ? 'to' : 'from';
  const idx = (m: { id: string }) => refs.findIndex((x) => x.id === m.id) + 1;
  const cite = (m: { id: string }) => (idx(m) > 0 ? ` [${idx(m)}]` : '');

  if (r.all.length === 0) {
    const bits = [who || state.people.map((p) => p.term).join(' or ') ? `${prep} ${who || state.people.map((p) => p.term).join(' or ')}` : '', topicText.trim(), range.trim()].filter(Boolean).join(' ');
    return `I couldn't find any emails${bits ? ' ' + bits : ' matching that'}. Try a different name or spelling, fewer keywords, or a wider date range.`;
  }

  const byDate = load(byDateHits.slice(1, 7).map((h) => h.id));
  const ends = load([byDateHits[0].id, byDateHits[byDateHits.length - 1].id]);
  if (ends.length === 0) return 'I found matching emails but could not read them (decryption failed).';
  const latest = ends[0];
  const first = ends[ends.length - 1];
  const threads = new Set(r.all.map((m) => m.threadId)).size;
  const subjectOf = (m: MessageSummary) => `"${m.subject || '(no subject)'}"`;
  const partial = r.topicMode === 'some' ? ` (matching some of your keywords)` : '';
  const scopeText = who ? `${prep} ${who}` : '';
  const countLine = (n: number) =>
    who || state.people.length
      ? `You ${verb} ${plural(n, 'email')} ${scopeText}${topicText}${range}${partial}`
      : `I found ${plural(n, 'email')}${topicText}${range}${partial}`;

  switch (intent) {
    case 'count': {
      if (r.all.length === 1) return `${countLine(1)}, on ${formatDay(latest.date)} — ${subjectOf(latest)}${cite(latest)}.`;
      let s = `${countLine(r.all.length)}${threads > 1 && threads < r.all.length ? `, across ${plural(threads, 'conversation')}` : ''}.`;
      s += ` The most recent was on ${formatDay(latest.date)} — ${subjectOf(latest)}${cite(latest)}.`;
      if (first.id !== latest.id) s += ` The first was on ${formatDay(first.date)} — ${subjectOf(first)}${cite(first)}.`;
      return s;
    }
    case 'when': {
      // "when is my flight to Berlin?" → the date inside the email matters more than when it arrived
      if (state.topics.length && !state.people.length) {
        const top = refs[0];
        const detail = top ? getMessageDetail(userId, top.id) : null;
        const dated = detail ? relevantSentences(bodyText(detail), state.topics, 3).find((s) => chrono.parse(s, new Date(top.date)).length > 0) : undefined;
        if (top && dated) {
          const more = r.all.length > 1 ? ` (${plural(r.all.length - 1, 'other email')} also mention${r.all.length === 2 ? 's' : ''} it.)` : '';
          return `According to ${subjectOf(top)} from ${top.from.name || top.from.address} (${formatDay(top.date)})${cite(top)}: "${capText(dated, 260)}"${more}`;
        }
      }
      let s = `${countLine(r.all.length)}.`;
      if (r.all.length === 1) return `${s.replace(/\.$/, '')}, on ${whenText(latest.date)} — ${subjectOf(latest)}${cite(latest)}.`;
      s += ` The most recent was on ${whenText(latest.date)} — ${subjectOf(latest)}${cite(latest)}.`;
      s += ` The first was on ${whenText(first.date)} — ${subjectOf(first)}${cite(first)}.`;
      const others = byDate.filter((m) => m.id !== first.id && idx(m) > 0).slice(0, 5);
      if (others.length) s += ` In between: ${others.map((m) => `${formatDay(m.date, false)} (${subjectOf(m)})${cite(m)}`).join(', ')}.`;
      return s;
    }
    case 'latest':
    case 'first': {
      const m = intent === 'first' ? first : latest;
      const detail = getMessageDetail(userId, m.id);
      const gist = detail ? relevantSentences(bodyText(detail), state.topics, 2).join(' ') : m.snippet;
      const name = state.direction === 'to' ? `You to ${m.to[0]?.name || m.to[0]?.address || 'them'}` : m.from.name || m.from.address;
      return `The ${intent === 'first' ? 'first' : 'latest'} email ${scopeText}${topicText}${range} is ${subjectOf(m)}, ${state.direction === 'to' ? 'sent' : 'received'} ${formatDay(m.date)}${cite(m)}. ${gist ? `${name} wrote: "${capText(gist, 320)}"` : ''}`.trim();
    }
    case 'amount':
    case 'what':
    case 'general': {
      const parts: string[] = [];
      const top = refs.slice(0, intent === 'general' ? 3 : 3);
      for (const m of top) {
        const detail = getMessageDetail(userId, m.id);
        const text = detail ? bodyText(detail) : m.snippet;
        const sentences = intent === 'amount' ? splitSentences(stripQuotedAndSignature(text)).filter((s) => /[$€£¥₹]\s?\d|\d+(\.\d+)?\s?(usd|eur|gbp|inr)\b|\b(total|amount|due|balance|price|cost)\b/i.test(s)).slice(0, 2) : relevantSentences(text, state.topics, 2);
        const att = m.hasAttachments ? await attachmentSnippets(userId, m, state.topics, intent === 'amount') : [];
        const author = m.isOutgoing ? 'you wrote' : `${m.from.name || m.from.address} wrote`;
        let line = `In ${subjectOf(m)} (${formatDay(m.date, false)})${cite(m)}, ${author}: "${capText(sentences.join(' ') || m.snippet, 300)}"`;
        if (att.length) line += ` (Attachment: ${att.join('; ')})`;
        parts.push(line);
      }
      const intro = r.all.length > top.length ? `${countLine(r.all.length)}. The most relevant:` : '';
      return [intro, ...parts].filter(Boolean).join('\n\n');
    }
    case 'list':
    default: {
      const lines = refs.slice(0, 8).map((m) => `• ${formatDay(m.date, false)} — ${m.isOutgoing ? `you → ${m.to[0]?.name || m.to[0]?.address}` : m.from.name || m.from.address}: ${subjectOf(m)}${cite(m)}`);
      return `${countLine(r.all.length)}${r.all.length > lines.length ? `; here are the ${lines.length} most relevant` : ''}:\n${lines.join('\n')}`;
    }
  }
}

/* ───────────── Conversations ───────────── */

function loadConversation(userId: string, id: string): StoredConversation | null {
  const row = db.prepare<[string, string], { data_enc: string }>('SELECT data_enc FROM ai_conversations WHERE id = ? AND user_id = ?').get(id, userId);
  return row ? tryDecryptJson<StoredConversation | null>(userId, row.data_enc, null) : null;
}

function saveConversation(userId: string, id: string, conv: StoredConversation, isNew: boolean) {
  const ts = Date.now();
  if (isNew) {
    db.prepare('INSERT INTO ai_conversations (id, user_id, data_enc, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run(id, userId, encryptJson(userId, conv), ts, ts);
  } else {
    db.prepare('UPDATE ai_conversations SET data_enc = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(encryptJson(userId, conv), ts, id, userId);
  }
}

export function listConversations(userId: string): AskConversation[] {
  const rows = db.prepare<[string], { id: string; data_enc: string; updated_at: number }>('SELECT id, data_enc, updated_at FROM ai_conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT 200').all(userId);
  return rows.map((r) => {
    const c = tryDecryptJson<StoredConversation>(userId, r.data_enc, { title: '(unreadable)', messages: [] });
    return { id: r.id, title: c.title, messages: c.messages.map(({ references: _r, ...m }) => m), updatedAt: r.updated_at };
  });
}

export function getConversation(userId: string, id: string): AskConversation {
  const row = db.prepare<[string, string], { data_enc: string; updated_at: number }>('SELECT data_enc, updated_at FROM ai_conversations WHERE id = ? AND user_id = ?').get(id, userId);
  if (!row) throw new HttpError(404, 'Conversation not found');
  const c = tryDecryptJson<StoredConversation>(userId, row.data_enc, { title: '(unreadable)', messages: [] });
  return { id, title: c.title, messages: c.messages, updatedAt: row.updated_at };
}

export function deleteConversation(userId: string, id: string): boolean {
  return db.prepare('DELETE FROM ai_conversations WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
}

/* ───────────── Entry point ───────────── */

function mailVersion(userId: string, accountId: string | null): string {
  const r = accountId
    ? db.prepare<[string, string], { n: number; m: number | null }>('SELECT COUNT(*) AS n, MAX(created_at) AS m FROM messages WHERE user_id = ? AND account_id = ?').get(userId, accountId)
    : db.prepare<[string], { n: number; m: number | null }>('SELECT COUNT(*) AS n, MAX(created_at) AS m FROM messages WHERE user_id = ?').get(userId);
  return `${r?.n ?? 0}:${r?.m ?? 0}`;
}

export async function ask(userId: string, req: AskRequest): Promise<AskResponse> {
  const question = req.question.trim();
  if (!question) throw new HttpError(400, 'Question is required');
  const accountId = req.accountId ?? null;
  if (accountId && !getAccount(userId, accountId)) throw new HttpError(404, 'Account not found');

  let conversationId = req.conversationId ?? null;
  let conv: StoredConversation | null = null;
  if (conversationId) {
    conv = loadConversation(userId, conversationId);
    if (!conv) throw new HttpError(404, 'Conversation not found');
  }
  const previous = conv?.state;
  if (looksLikeCalendarCommand(question)) {
    const done = await calendarTurn(userId, question, req, previous, accountId);
    return persistTurn(userId, conversationId, conv, question, done.answer, done.references, done.state, done.provider, false, done.calendarEntry);
  }
  const { state, intent, followUp } = parseQuestion(userId, question, previous);
  const resolved = await resolveProvider(userId);
  // AuraAI notes: facts the user told AuraAI (only the ones for this account, or for every account)
  const notes = getSettings(userId).ai.auraMemory ? notesFor(userId, accountId).map((n) => n.text) : [];
  const relevantNotes = rankNotesForQuestion(question, notes);

  const inputs = { q: question.toLowerCase().replace(/[?!.]+$/, ''), state: { ...state, lastRefIds: undefined }, followUp, prev: followUp ? previous?.lastRefIds : undefined, accountId, mail: mailVersion(userId, accountId), day: new Date().toDateString(), notes: relevantNotes };
  const { value, cached: hit } = await cached<{ answer: string; references: AskReference[]; provider: string }>(userId, 'ask', resolved.isLLM ? resolved.provider.id : 'local', resolved.provider.model, inputs, async () => {
    const retrieved = retrieve(userId, state, accountId, followUp ? (previous?.lastRefIds ?? []) : []);
    const load = summaryLoader(userId);
    const ordered = retrieved.all.slice();
    if (intent === 'first') ordered.sort((a, b) => a.date - b.date);
    else if (state.topics.length && intent !== 'count' && intent !== 'when' && intent !== 'latest') {
      const newest = ordered.reduce((mx, m) => Math.max(mx, m.date), 0);
      const oldest = ordered.reduce((mn, m) => Math.min(mn, m.date), Infinity);
      const span = Math.max(1, newest - oldest);
      ordered.sort((a, b) => (retrieved.topicHits.get(b.id) ?? 0) + (b.date - oldest) / span - ((retrieved.topicHits.get(a.id) ?? 0) + (a.date - oldest) / span));
    } else ordered.sort((a, b) => b.date - a.date);
    let refHits = ordered.slice(0, 8);
    // make sure the oldest match is citable for count/when answers
    if ((intent === 'count' || intent === 'when') && ordered.length > 8) {
      const oldest = ordered.reduce((a, b) => (b.date < a.date ? b : a));
      refHits = [...ordered.slice(0, 7), oldest];
    }
    const refs = load(refHits.map((h) => h.id));

    if (refs.length === 0 && relevantNotes.length && !state.people.length) {
      return { value: { answer: `From what you asked AuraAI to remember: ${relevantNotes[0]}`, references: [], provider: `${resolved.label} · AuraAI memory` }, cacheable: false };
    }
    if (refs.length === 0) {
      // nothing to ground an LLM answer on — the extractive wording is precise here
      return { value: { answer: await localAnswer(userId, question, intent, state, retrieved, refs, load), references: [], provider: resolved.label }, cacheable: false };
    }
    const r = await runAI(resolved, {
      llm: async (p) => {
        const blocks = refs.map((m, i) => {
          const d = getMessageDetail(userId, m.id);
          const text = d ? capText(stripQuotedAndSignature(bodyText(d)).replace(/\s+/g, ' '), 700) : m.snippet;
          return `[${i + 1}] ${formatDateTime(m.date)} | ${m.isOutgoing ? `From: me → ${m.to.map((t) => t.name || t.address).join(', ')}` : `From: ${m.from.name} <${m.from.address}>`} | Subject: ${m.subject}${m.attachments.length ? ` | Attachments: ${m.attachments.map((a) => a.filename).join(', ')}` : ''}\n${text}`;
        });
        const sorted = retrieved.all.slice().sort((a, b) => a.date - b.date);
        const stats = `Matching emails in total: ${retrieved.all.length}${sorted.length ? ` (first ${formatDateTime(sorted[0].date)}, latest ${formatDateTime(sorted[sorted.length - 1].date)})` : ''}.`;
        const history = (conv?.messages ?? []).slice(-4).map((m) => ({ role: m.role, content: capText(m.content, 600) }));
        return p.generate({
          system: `${SYSTEM_BASE} Answer questions about the user's mailbox using ONLY the numbered emails below${relevantNotes.length ? ' and the facts the user asked you to remember' : ''}. Cite sources with [n] markers. Use exact dates. If the answer isn't in the emails, say so. Today is ${formatDay(Date.now())}.${relevantNotes.length ? `\nFacts the user asked you to remember:\n${relevantNotes.map((n) => `- ${capText(n, 200)}`).join('\n')}` : ''}`,
          prompt: `${stats}\n\n${blocks.join('\n\n')}\n\nQuestion: ${question}`,
          history,
          maxTokens: 450,
          temperature: 0.2,
        });
      },
      local: () => localAnswer(userId, question, intent, state, retrieved, refs, load),
    });
    return { value: { answer: r.value.trim(), references: refs.map(toRef), provider: r.label }, cacheable: r.cacheable };
  });

  return persistTurn(userId, conversationId, conv, question, value.answer, value.references, { ...state, lastRefIds: value.references.map((r) => r.messageId), ...(previous?.lastEventId ? { lastEventId: previous.lastEventId } : {}) }, value.provider, hit);
}

/** Save one question and its answer (cached answers still extend the conversation). */
function persistTurn(
  userId: string,
  conversationId: string | null,
  conv: StoredConversation | null,
  question: string,
  answer: string,
  references: AskReference[],
  state: AskState,
  provider: string,
  hit: boolean,
  calendarEntry?: AskResponse['calendarEntry'],
): AskResponse {
  const ts = Date.now();
  const isNew = !conv;
  if (!conv) {
    conversationId = newId();
    conv = { title: capText(question.replace(/\s+/g, ' '), 60).replace(/ …$/, '…'), messages: [] };
  }
  conv.messages.push({ role: 'user', content: question, createdAt: ts });
  conv.messages.push({ role: 'assistant', content: answer, references, createdAt: ts + 1 });
  if (conv.messages.length > 200) conv.messages.splice(0, conv.messages.length - 200);
  conv.state = state;
  saveConversation(userId, conversationId!, conv, isNew);

  return { answer, references, conversationId: conversationId!, cached: hit, provider, ...(calendarEntry ? { calendarEntry } : {}) };
}

/**
 * "Add this appointment to my calendar", "remind me twice, one day before". Which email "this" is: the one on
 * screen, then whatever the words name ("my dentist appointment"), then the email the conversation was last about.
 */
async function calendarTurn(userId: string, question: string, req: AskRequest, previous: AskState | undefined, accountId: string | null) {
  const named = titleFromCommand(question.replace(/(?:[,;.]?\s*(?:and\s+)?remind.*$)/is, ''));
  let searched: string[] = [];
  if (named !== 'Appointment') {
    const { state } = parseQuestion(userId, named);
    if (state.people.length || state.topics.length) {
      searched = retrieve(userId, state, accountId, [])
        .all.slice()
        .sort((a, b) => b.date - a.date)
        .slice(0, 10)
        .map((h) => h.id);
    }
  }
  const result = await runCalendarCommand(userId, {
    text: question,
    messageId: req.messageId ?? null,
    accountId,
    entryId: previous?.lastEventId ?? null,
    candidates: [...searched, ...(previous?.lastRefIds ?? []).slice(0, 3)],
  });
  const refId = result.messageId;
  const references = refId ? summaryLoader(userId)([refId]).map(toRef) : [];
  const base: AskState = previous ?? { people: [], direction: 'any', topics: [], lastRefIds: [] };
  return {
    answer: result.answer,
    references,
    provider: 'AuraMail calendar',
    calendarEntry: result.entry,
    state: { ...base, lastRefIds: references.length ? references.map((r) => r.messageId) : base.lastRefIds, ...(result.entry ? { lastEventId: result.entry.id } : base.lastEventId ? { lastEventId: base.lastEventId } : {}) },
  };
}

/** Notes that share meaningful words with the question, best first (at most 3). */
function rankNotesForQuestion(question: string, notes: string[]): string[] {
  const q = new Set(contentTokens(question).filter((t) => !QUESTION_WORDS.has(t)));
  if (!q.size) return [];
  return notes
    .map((n) => {
      const toks = new Set(contentTokens(n));
      let hit = 0;
      for (const t of q) if (toks.has(t)) hit++;
      return { n, score: hit / q.size };
    })
    .filter((x) => x.score >= 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((x) => x.n);
}
