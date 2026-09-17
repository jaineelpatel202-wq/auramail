/**
 * Deterministic message analysis for the built-in engine: sentence scoring, questions, requests,
 * action items, date mentions and facts from attachments.
 */
import * as chrono from 'chrono-node';
import { capitalize, contentTokens, ensureTerminalPunctuation, formatDay, formatMoney, formatTime, splitSentences, stripGreetingAndSignoff, stripQuotedAndSignature } from '../text';

/* ───────────── Dates ───────────── */

export interface DateMention {
  text: string;
  sentence: string;
  start: Date;
  end?: Date;
  hasTime: boolean;
  /** day-of-month or weekday known */
  hasDay: boolean;
  index: number;
}

const DURATION_ONLY = /^(for\s+)?(about\s+)?(an?|\d+(\.\d+)?|half an?)\s*(-\s*)?(min|mins|minute|minutes|hour|hours|hr|hrs|h)\b/i;

export function findDates(text: string, ref: Date, forwardDate = true): DateMention[] {
  const out: DateMention[] = [];
  for (const sentence of splitSentences(text)) {
    let results: chrono.ParsedResult[] = [];
    try {
      results = chrono.parse(sentence, ref, { forwardDate });
    } catch {
      results = [];
    }
    for (const r of results) {
      if (DURATION_ONLY.test(r.text.trim())) continue;
      if (/^(now|today|tonight)$/i.test(r.text.trim()) && !/\b(at|by)\b/i.test(sentence)) continue;
      if (/^\d{1,2}$/.test(r.text.trim())) continue;
      out.push({
        text: r.text.trim(),
        sentence,
        start: r.start.date(),
        end: r.end?.date(),
        hasTime: r.start.isCertain('hour'),
        hasDay: r.start.isCertain('day') || r.start.isCertain('weekday'),
        index: r.index,
      });
    }
  }
  return out;
}

/** "on Thursday at 11am" → "Thursday at 11am"; "Tuesday 3pm" → "Tuesday at 3pm" */
export function humanWhen(text: string): string {
  let t = text.trim().replace(/^(on|at|for|by|from)\s+/i, '');
  t = t.replace(/^((?:next |this )?(?:mon|tues|wednes|thurs|fri|satur|sun)day)\s+(\d)/i, '$1 at $2');
  return t;
}

export function describeDate(d: DateMention): string {
  const day = formatDay(d.start.getTime(), d.start.getFullYear() !== new Date().getFullYear());
  return d.hasTime ? `${day}, ${formatTime(d.start)}` : day;
}

/* ───────────── Perspective ───────────── */

const VERBISH_STOP = new Set(['a', 'an', 'the', 'to', 'for', 'and', 'or', 'with', 'by', 'in', 'on', 'at', 'from', 'about', 'too', 'as', 'all', 'both', 'guys', 'so', 'again', 'there', 'here', 'know', 'soon', 'later', 'personally']);

/** Flip first/second person so the sender's words can be reused in the user's reply. */
export function flipPerspective(clause: string): string {
  const parts = clause.split(/(\s+)/);
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const w = parts[i];
    const m = w.match(/^([^A-Za-z']*)([A-Za-z']+)([^A-Za-z']*)$/);
    if (!m) {
      out.push(w);
      continue;
    }
    const [, pre, word, post] = m;
    const lower = word.toLowerCase();
    const nextWord = (parts[i + 2] ?? '').toLowerCase().replace(/[^a-z']/g, '');
    const isStart = out.join('').trim() === '' || /(^|\s)(that|if|whether|and|but|so|because|when)$/i.test(out.join('').trim());
    let rep: string | null = null;
    switch (lower) {
      case 'me':
        rep = 'you';
        break;
      case 'my':
        rep = 'your';
        break;
      case 'mine':
        rep = 'yours';
        break;
      case 'us':
        rep = 'you';
        break;
      case 'our':
        rep = 'your';
        break;
      case 'ours':
        rep = 'yours';
        break;
      case 'your':
        rep = 'my';
        break;
      case 'yours':
        rep = 'mine';
        break;
      case 'yourself':
        rep = 'myself';
        break;
      case "you're":
        rep = "I'm";
        break;
      case "you've":
        rep = "I've";
        break;
      case "you'll":
        rep = "I'll";
        break;
      case "you'd":
        rep = "I'd";
        break;
      case 'you':
        if (nextWord === 'are') {
          rep = 'I';
          parts[i + 2] = parts[i + 2].replace(/are/i, 'am');
        } else if (nextWord === 'were') {
          rep = 'I';
          parts[i + 2] = parts[i + 2].replace(/were/i, 'was');
        } else if (isStart || (nextWord && !VERBISH_STOP.has(nextWord) && /^[a-z]/.test(nextWord) && i > 0 && !/^(to|for|with|by|from|about|thank|thanks|let|send|give|tell|show|ask|help|see)$/i.test((parts[i - 2] ?? '').replace(/[^a-z]/gi, '')))) {
          rep = 'I';
        } else rep = 'me';
        break;
      case 'i':
        rep = 'you';
        break;
      case 'am':
        rep = out.length >= 2 && /\byou$/i.test(out.join('').trim()) ? 'are' : null;
        break;
    }
    if (rep !== null) {
      const cased = word[0] === word[0].toUpperCase() && rep !== 'I' && lower !== 'i' ? capitalize(rep) : rep;
      out.push(pre + cased + post);
    } else out.push(w);
  }
  return out.join('');
}

/** "I have attached" → "Priya has attached" (for summaries in third person). */
export function toThirdPerson(sentence: string, name: string): string {
  if (!name) return sentence;
  return sentence
    .replace(/^I'm\b/, `${name} is`)
    .replace(/^I am\b/, `${name} is`)
    .replace(/^I've\b/, `${name} has`)
    .replace(/^I have\b/, `${name} has`)
    .replace(/^I'll\b/, `${name} will`)
    .replace(/^I will\b/, `${name} will`)
    .replace(/^I'd\b/, `${name} would`)
    .replace(/^I was\b/, `${name} was`)
    .replace(/^I (can|could|would|should|might|may|must)\b/, `${name} $1`)
    .replace(/^I (need|want|think|hope|expect|believe|feel|plan|like|love|know|see|agree)\b/, (_m, v: string) => `${name} ${v}s`)
    .replace(/^I (\w+ed)\b/, `${name} $1`);
}

/* ───────────── Sentence scoring (extractive summaries) ───────────── */

const CUE = /\b(please|deadline|due|by (mon|tues|wednes|thurs|fri|satur|sun)day|urgent|important|asap|need|required|decision|decide|agree|approve|confirm|meeting|meet|call|attached|attachment|invoice|payment|total|budget|contract|sign|schedule|action|next steps|summary|update|question|issue|problem|risk|launch|release|confirmed|booking|reference|flight|delivery|order|cancel|reschedul)/i;
const LOW_VALUE = /^(thanks|thank you|cheers|regards|best|hi|hello|hey|dear|hope you|i hope|have a (great|good|nice)|let me know if you have any questions|looking forward)/i;

export interface ScoredSentence {
  text: string;
  index: number;
  score: number;
}

export function scoreSentences(sentences: string[]): ScoredSentence[] {
  const docs = sentences.map((s) => contentTokens(s));
  const df = new Map<string, number>();
  for (const d of docs) for (const t of new Set(d)) df.set(t, (df.get(t) ?? 0) + 1);
  const tf = new Map<string, number>();
  for (const d of docs) for (const t of d) tf.set(t, (tf.get(t) ?? 0) + 1);
  const N = Math.max(1, sentences.length);
  return sentences.map((text, index) => {
    const toks = docs[index];
    let score = 0;
    for (const t of toks) score += (1 + Math.log(tf.get(t) ?? 1)) * Math.log(1 + N / (df.get(t) ?? 1));
    score = toks.length ? score / Math.sqrt(toks.length + 2) : 0;
    if (index === 0) score += 0.6;
    else if (index === 1) score += 0.25;
    if (CUE.test(text)) score += 0.8;
    if (/\?$/.test(text)) score += 0.5;
    if (/\d/.test(text)) score += 0.3;
    if (LOW_VALUE.test(text)) score -= 1.5;
    const wc = text.split(/\s+/).length;
    if (wc < 4) score -= 0.8;
    if (wc > 45) score -= 0.5;
    return { text, index, score };
  });
}

export function topSentences(sentences: string[], n: number): string[] {
  return scoreSentences(sentences)
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, n)
    .sort((a, b) => a.index - b.index)
    .map((s) => s.text);
}

/* ───────────── Questions & requests ───────────── */

export type QuestionKind = 'update' | 'availability' | 'whether' | 'confirm' | 'send' | 'do' | 'shall_we' | 'yes_no' | 'wh' | 'generic';

export interface QuestionInfo {
  sentence: string;
  kind: QuestionKind;
  /** Main clause after the question frame, perspective-flipped for use in the reply */
  clause: string;
  when?: DateMention;
  purpose?: string;
  activity?: string;
  aux?: string;
}

const AVAILABILITY_WORDS = /\b(meet|meeting|call|chat|catch[- ]?up|sync|lunch|coffee|dinner|drinks|available|availability|free|work for you|works for you|suit|convenient|does (that|this|it) (still )?work|still work|slot|time work|demo|interview|walk ?through|get together|grab)\b/i;

function stripQ(s: string) {
  return s.replace(/[?.!]+$/, '').trim();
}

function cleanClause(s: string) {
  return stripQ(s).replace(/^(please|kindly)\s+/i, '').replace(/\s+please$/i, '').trim();
}

export function classifyQuestion(sentence: string, dates: DateMention[]): QuestionInfo | null {
  const s = sentence.trim().replace(/^(and|also|so|but|ok|okay|great|perfect|thanks)[,\s]+/i, '');
  const isQuestion = /\?\s*$/.test(s) || /^(please )?(let me know|advise|confirm)\b/i.test(s) || /\bI was wondering (if|whether)\b/i.test(s) || /\b(can|could|would) you (please )?(confirm|let me know)\b/i.test(s);
  if (!isQuestion) return null;
  const own = dates.find((d) => d.sentence === sentence);
  let m: RegExpMatchArray | null;

  if ((m = s.match(/\bany (?:updates?|news|progress|word|thoughts)\s+(?:on|about|regarding|re)\s+(.+?)\??$/i))) {
    return { sentence, kind: 'update', clause: flipPerspective(cleanClause(m[1])) };
  }
  if (/\b(any updates?|any news)\b/i.test(s)) return { sentence, kind: 'update', clause: '' };

  if (AVAILABILITY_WORDS.test(s) && (own || /does (that|this|it) (still )?work|still work|work for you|suit you/i.test(s))) {
    const when = own ?? dates[dates.length - 1];
    if (when) {
      const after = s.slice(s.indexOf(when.text) + when.text.length);
      const purposeMatch = after.match(/^\s*(?:to|so we can|so that we can)\s+(.+?)\??$/i) ?? s.match(/\bto\s+((?:walk|go|talk|discuss|review|run|chat|catch|plan|finali[sz]e|align|look)\b.+?)(?:\s+(?:on|at|next|this)\b.*)?\??$/i);
      const activityMatch = s.match(/\b(?:for|grab|have|do|schedule|book|set up)\s+(?:a |an |some )?(quick |short |brief )?(call|chat|meeting|coffee|lunch|dinner|drinks|demo|catch[- ]?up|sync|walkthrough|interview)\b/i);
      return {
        sentence,
        kind: 'availability',
        clause: '',
        when,
        purpose: purposeMatch ? flipPerspective(stripQ(purposeMatch[1])) : undefined,
        activity: activityMatch ? `${activityMatch[1] ?? ''}${activityMatch[2]}`.toLowerCase() : /\bmeet\b/i.test(s) ? 'meeting' : undefined,
      };
    }
  }
  if (/\b(what|which) (time|day|date)s? (works|suits|would work|is best|are you free)\b|\bwhen (are|would) you (be )?(free|available)\b/i.test(s)) {
    return { sentence, kind: 'availability', clause: '' };
  }

  if ((m = s.match(/\b(?:can|could|would) you (?:please )?(?:confirm|check|let me know|tell me|advise|find out)\s+(whether|if)\s+(.+?)\??$/i)) || (m = s.match(/^(?:please )?(?:confirm|let me know|advise)\s+(whether|if)\s+(.+?)[.?]?$/i)) || (m = s.match(/\bI was wondering (if|whether)\s+(.+?)\??$/i))) {
    return { sentence, kind: 'whether', clause: flipPerspective(cleanClause(m[2])) };
  }
  if ((m = s.match(/\b(?:can|could|would) you (?:please )?confirm\s+(?:that\s+)?(.+?)\??$/i)) || (m = s.match(/^(?:please )?confirm\s+(?:that\s+)?(.+?)[.?]?$/i))) {
    return { sentence, kind: 'confirm', clause: flipPerspective(cleanClause(m[1])) };
  }
  if ((m = s.match(/\b(?:can|could|would|will) you (?:please |kindly )?(send|share|forward|provide|resend|email|pass along|send over|share with me)\s+(?:me |us |over |along )?(.+?)\??$/i))) {
    return { sentence, kind: 'send', clause: flipPerspective(cleanClause(m[2])), aux: m[1].toLowerCase() };
  }
  if ((m = s.match(/\b(?:can|could|would|will) you (?:please |kindly )?(?:also )?(.+?)\??$/i)) && !/^(be|have)\b/i.test(m[1])) {
    return { sentence, kind: 'do', clause: flipPerspective(cleanClause(m[1])) };
  }
  if ((m = s.match(/^(should|shall|can|could) we\s+(.+?)\??$/i))) {
    return { sentence, kind: 'shall_we', clause: cleanClause(m[2]), aux: m[1].toLowerCase() };
  }
  if ((m = s.match(/^(do|does|did|is|are|was|were|will|would|have|has|had)\s+(you|we|it|this|that|they|he|she)\s+(.+?)\??$/i))) {
    return { sentence, kind: 'yes_no', clause: cleanClause(m[3]), aux: `${m[1].toLowerCase()} ${m[2].toLowerCase()}` };
  }
  if ((m = s.match(/^(what|when|where|which|who|how|why)\b\s*(?:(?:is|are|was|were|do|does|did|will|would|should|can|could)\s+)?(.*?)\??$/i))) {
    return { sentence, kind: 'wh', clause: flipPerspective(cleanClause(m[2])), aux: m[1].toLowerCase() };
  }
  return { sentence, kind: 'generic', clause: flipPerspective(stripQ(s)) };
}

/** Imperative / "please …" requests addressed to the reader → base verb phrases. */
const IMPERATIVE_VERBS =
  'send|review|confirm|share|finali[sz]e|update|schedule|book|sign|pay|submit|complete|prepare|check|reply|respond|call|approve|attach|provide|forward|fill|register|join|read|test|fix|let|remember|make sure|ensure|arrange|organi[sz]e|draft|write|follow up|reach out|look at|look into|take a look|set up|add|remove|cancel|print|bring|collect|order|renew|upload|download|install|verify|investigate|contact|email|ping|loop in|invite|plan|decide|choose|pick|note'.split(
    '|',
  );
const IMPERATIVE_RE = new RegExp(`^(?:please\\s+|kindly\\s+|also\\s+|and\\s+)?(${IMPERATIVE_VERBS.join('|')})\\b(.*)$`, 'i');

export function extractRequests(sentences: string[]): string[] {
  const out: string[] = [];
  for (const sentence of sentences) {
    if (/\?\s*$/.test(sentence)) continue;
    let s = sentence.trim().replace(/[.!]+$/, '');
    // "Main action items: finalise X by Thursday and share Y"
    const list = s.match(/\b(?:action items?|next steps|to-?dos?|tasks?|please)\s*(?:are|is|for you)?\s*:\s*(.+)$/i);
    if (list) {
      for (const part of list[1].split(/;|,\s*(?:and\s+)?|\s+and\s+(?=(?:\w+\s+){0,1}(?:the|a|an|my|our|your|it|them|this|that)\b)/i)) {
        const p = part.trim();
        if (p && IMPERATIVE_RE.test(p)) out.push(flipPerspective(p.replace(/^(please|kindly|also|and)\s+/i, '')));
      }
      continue;
    }
    const need = s.match(/\b(?:I|we) (?:need|would like|'d like|want) (?:you )?to\s+(.+)$/i) ?? s.match(/\b(?:I|we) need you to\s+(.+)$/i);
    if (need && /\byou\b/i.test(s)) {
      out.push(flipPerspective(need[1]));
      continue;
    }
    s = s.replace(/^(so|also|and|then|finally|lastly|first|firstly|second|secondly)[,\s]+/i, '');
    const m = s.match(IMPERATIVE_RE);
    if (m && !/^(let me know|let us know)\b/i.test(s) && (/^(please|kindly)\b/i.test(sentence.trim()) || s.split(/\s+/).length <= 18)) {
      if (/^let\b/i.test(m[1]) && !/^let (me|us|them|him|her|\w+) know\b/i.test(s)) continue;
      out.push(flipPerspective(s.replace(/^(please|kindly|also|and)\s+/i, '')));
    }
  }
  return out;
}

/* ───────────── Message analysis ───────────── */

export type Intent = 'attachment' | 'invoice' | 'follow_up' | 'reschedule' | 'apology' | 'thanks' | 'confirmation' | 'introduction' | 'automated' | 'scheduling' | 'fyi';

export interface MessageAnalysis {
  body: string;
  sentences: string[];
  questions: QuestionInfo[];
  requests: string[];
  dates: DateMention[];
  /** A statement that locks in a time ("Tuesday 3pm works", "see you Monday") */
  confirmedWhen?: DateMention;
  attachmentPhrase?: string;
  /** "so you can review before we meet" → "review it before we meet" */
  forUser?: string;
  intents: Set<Intent>;
}

export function analyzeMessage(rawText: string, ref: Date, opts: { hasAttachments?: boolean; automated?: boolean } = {}): MessageAnalysis {
  const body = stripGreetingAndSignoff(stripQuotedAndSignature(rawText));
  const sentences = splitSentences(body).filter((s) => !/^(hi|hello|hey|dear)\b.{0,30}[,!]?$/i.test(s));
  const dates = findDates(body, ref);
  const questions = sentences.map((s) => classifyQuestion(s, dates)).filter((q): q is QuestionInfo => !!q);
  const requests = extractRequests(sentences);
  const intents = new Set<Intent>();
  const lower = body.toLowerCase();
  if (opts.hasAttachments || /\b(attached|attaching|attachment|enclosed|please find)\b/.test(lower)) intents.add('attachment');
  if (/\b(invoice|amount due|payment (is )?due|receipt|billing|statement)\b/.test(lower)) intents.add('invoice');
  if (/\b(following up|follow(ing)?-up|any updates?|gentle reminder|just checking in|circling back|bumping this)\b/.test(lower)) intents.add('follow_up');
  if (/\b(moved|reschedul\w*|postpone\w*|push(ed)? back|bring forward|move (our|the|my|this) (call|meeting|chat|sync|appointment)|change (the|our) (time|date))\b/.test(lower)) intents.add('reschedule');
  if (/\b(apologi[sz]e|apologies|sorry)\b/.test(lower)) intents.add('apology');
  if (/^(thanks|thank you|many thanks)\b/.test(lower) && sentences.length <= 2) intents.add('thanks');
  if (/\b(introduc(e|ing)|meet [A-Z]|cc'?ing)\b/.test(body)) intents.add('introduction');
  if (opts.automated) intents.add('automated');
  if (dates.some((d) => d.hasTime) && AVAILABILITY_WORDS.test(body)) intents.add('scheduling');

  let confirmedWhen: DateMention | undefined;
  for (const d of dates) {
    if (/\b(works|work for me|confirmed|see you|perfect|great|sounds good|booked|locked in|it's a date)\b/i.test(d.sentence) && !/\?\s*$/.test(d.sentence)) {
      confirmedWhen = d;
    }
  }
  if (confirmedWhen) intents.add('confirmation');

  let attachmentPhrase: string | undefined;
  const att =
    body.match(/\b(?:I(?:'ve| have)?|we(?:'ve| have)?)\s+(?:also\s+)?(?:attached|enclosed|included)\s+((?:the|a|an|my|our|this|some)\s+[\w\s&/-]{2,40}?)(?=\s+(?:so|for|to|which|that|with|here|below|as|in case)\b|[.,;!]|$)/i) ??
    body.match(/\bAttached (?:is|are)\s+((?:the|a|an|my|our)\s+[\w\s&/-]{2,40}?)(?=[.,;!]|\s+(?:for|so|which)\b|$)/i) ??
    body.match(/\b(?:please find|find)\s+(?:attached|enclosed)\s+((?:the|a|an|my|our)\s+[\w\s&/-]{2,40}?)(?=[.,;!]|\s+(?:for|so|which)\b|$)/i);
  if (att) attachmentPhrase = att[1].trim().replace(/^(my|our)\s+/i, 'the ');

  let forUser: string | undefined;
  const so = body.match(/\bso (?:that )?you can\s+([^.!?]+)/i);
  if (so) {
    let phrase = flipPerspective(so[1].trim());
    phrase = phrase.replace(/^(review|check|read|look over|go through|sign|approve)\s+(?=(before|by|and|when|after|ahead|prior|on|in|over|at)\b)/i, '$1 it ');
    forUser = phrase;
  }
  return { body, sentences, questions, requests, dates, confirmedWhen, attachmentPhrase, forUser, intents };
}

/* ───────────── Action items (summaries) ───────────── */

export function actionItems(analysis: MessageAnalysis, senderFirst: string): string[] {
  const items: string[] = [];
  const dueNote = (sentence: string) => {
    const d = analysis.dates.find((x) => x.sentence === sentence || sentence.includes(x.text));
    return d ? ` (${describeDate(d)})` : '';
  };
  for (const q of analysis.questions) {
    switch (q.kind) {
      case 'availability':
        items.push(q.when ? `Confirm whether ${humanWhen(q.when.text)} works${q.purpose ? ` to ${q.purpose.replace(/\b(my|your)\b/g, 'the')}` : ''}${dueNote(q.sentence)}` : 'Reply with times that work for you');
        break;
      case 'confirm':
        items.push(`Confirm ${ensureNoPeriod(q.clause)}`);
        break;
      case 'whether':
        items.push(`Confirm whether ${ensureNoPeriod(q.clause)}${dueNote(q.sentence)}`);
        break;
      case 'send':
        items.push(`Send ${ensureNoPeriod(q.clause).replace(/^(me|us)\s+/i, '')}${dueNote(q.sentence)}`);
        break;
      case 'do':
        items.push(`${capitalize(ensureNoPeriod(q.clause))}${dueNote(q.sentence)}`);
        break;
      case 'update':
        items.push(q.clause ? `Send ${senderFirst || 'them'} an update on ${q.clause}` : `Send ${senderFirst || 'them'} an update`);
        break;
      default:
        items.push(`Answer: "${q.sentence.length > 90 ? q.sentence.slice(0, 87) + '…' : q.sentence}"`);
    }
  }
  for (const r of analysis.requests) items.push(`${capitalize(ensureNoPeriod(r))}${dueNote(r)}`);
  for (const d of analysis.dates) {
    if (/\b(due|deadline|expires?|by|before|no later than|sign by|payment)\b/i.test(d.sentence) && !items.some((i) => i.includes(d.text))) {
      if (/\b(due|payment|pay)\b/i.test(d.sentence)) items.push(`${capitalize(ensureNoPeriod(d.sentence))} (${describeDate(d)})`);
      else if (/\b(we|they|I) (would like|want|plan|need) to\b/i.test(d.sentence)) items.push(`Deadline: ${ensureNoPeriod(d.sentence.replace(/^(we|I) would like to/i, '$1 want to'))} (${describeDate(d)})`);
    }
  }
  return dedupeStrings(items).slice(0, 8);
}

function ensureNoPeriod(s: string) {
  return s.replace(/[.!?]+$/, '').trim();
}

export function dedupeStrings(items: string[]): string[] {
  const seen = new Set<string>();
  return items.filter((i) => {
    const k = i.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/* ───────────── Attachment facts ───────────── */

export interface AttachmentFacts {
  filename: string;
  /** One or two natural sentences referencing the most useful facts */
  sentences: string[];
  /** Short fact strings for summaries / suggestions */
  facts: string[];
}

function parseNumber(cell: string): { value: number; currency: string } | null {
  const raw = cell.trim();
  if (!raw) return null;
  const m = raw.match(/^(-|\()?\s*([$€£¥₹])?\s*(-)?\s*(\d{1,3}(?:[,\s]\d{3})+|\d+)(\.\d+)?\s*(k|m)?\s*(usd|eur|gbp|inr|aud|cad)?\)?$/i);
  if (!m) return null;
  let value = Number((m[4] + (m[5] ?? '')).replace(/[,\s]/g, ''));
  if (m[6]?.toLowerCase() === 'k') value *= 1000;
  if (m[6]?.toLowerCase() === 'm') value *= 1_000_000;
  if (m[1] || m[3]) value = -value;
  const cur = m[2] ?? (m[7] ? m[7].toUpperCase() : '');
  return Number.isFinite(value) ? { value, currency: cur } : null;
}

const CURRENCY_WORDS: Record<string, string> = { usd: '$', dollar: '$', eur: '€', euro: '€', gbp: '£', pound: '£', inr: '₹', rupee: '₹', jpy: '¥' };

function tableFacts(filename: string, text: string): AttachmentFacts | null {
  const lines = text.split('\n').filter((l) => l.trim());
  if (lines.length < 2) return null;
  const sep = lines[0].includes(' | ') ? ' | ' : lines[0].includes('\t') ? '\t' : lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
  const rows = lines.map((l) => l.split(sep).map((c) => c.trim()));
  const width = Math.max(...rows.map((r) => r.length));
  if (width < 2) return null;
  const header = rows[0].every((c) => !parseNumber(c)) ? rows[0] : null;
  const data = header ? rows.slice(1) : rows;
  if (data.length === 0) return null;
  // numeric column with most parseable values (prefer the right-most on ties: amounts are usually last)
  let numCol = -1;
  let best = 0;
  for (let c = 0; c < width; c++) {
    const n = data.filter((r) => parseNumber(r[c] ?? '')).length;
    if (n >= best && n >= Math.max(1, data.length * 0.5)) {
      best = n;
      numCol = c;
    }
  }
  if (numCol < 0) return null;
  let labelCol = 0;
  for (let c = 0; c < width; c++) {
    if (c === numCol) continue;
    if (data.filter((r) => (r[c] ?? '') && !parseNumber(r[c])).length >= data.length * 0.5) {
      labelCol = c;
      break;
    }
  }
  const headerText = (header ?? []).join(' ').toLowerCase();
  let currency = '';
  for (const [w, sym] of Object.entries(CURRENCY_WORDS)) if (headerText.includes(w)) currency = sym;
  if (/[$]/.test(headerText)) currency = '$';
  const items: { label: string; value: number }[] = [];
  let totalRow: { label: string; value: number } | null = null;
  for (const r of data) {
    const num = parseNumber(r[numCol] ?? '');
    if (!num) continue;
    if (num.currency && !currency) currency = num.currency.length === 1 ? num.currency : num.currency;
    const label = (r[labelCol] ?? '').trim() || r.find((c, i) => i !== numCol && c && c !== '-') || '';
    if (/^(grand\s+)?(total|sum|subtotal|overall)\b/i.test(label) || r.some((c) => /^(grand\s+)?total\b/i.test(c))) totalRow = { label, value: num.value };
    else items.push({ label, value: num.value });
  }
  if (items.length === 0 && !totalRow) return null;
  const sum = items.reduce((a, b) => a + b.value, 0);
  const total = totalRow ? totalRow.value : sum;
  const money = (n: number) => (currency ? formatMoney(n, currency) : formatMoney(n, ''));
  const largest = items.slice().sort((a, b) => b.value - a.value)[0];
  const colName = header?.[numCol]?.replace(/\s*\(.*?\)\s*/g, '').trim().toLowerCase() || 'total';
  const facts = [`total ${money(total)}`];
  const parts = [`the ${colName === 'amount' || colName === 'total' || colName === 'cost' ? 'total' : `total ${colName}`} comes to ${money(total)}`];
  if (items.length > 1) parts[0] += ` across ${items.length} line items`;
  if (largest && items.length > 1) {
    facts.push(`largest: ${largest.label} ${money(largest.value)}`);
    parts.push(`with ${largest.label} the largest at ${money(largest.value)}`);
  }
  if (totalRow && items.length > 1 && Math.abs(sum - totalRow.value) > 0.01) {
    facts.push(`line items add up to ${money(sum)}`);
    parts.push(`(note: the line items add up to ${money(sum)})`);
  }
  return { filename, facts, sentences: [`I've gone through ${filename} — ${parts.join(', ')}.`] };
}

const KEY_FACT = /\b(total|amount( due)?|balance( due)?|due( date)?|deadline|price|cost|fee|invoice( number| no\.?| #)?|reference|booking|order( number| no\.?)?|flight|departs?|arrives?|date|period|plan|quantity|tax|vat|subtotal|payment( terms)?|account)\b/i;

function keyValueFacts(filename: string, text: string): AttachmentFacts | null {
  const pairs: { key: string; value: string; score: number; idx: number }[] = [];
  const seen = new Set<string>();
  // "Label: value" pairs, several per line allowed ("Amount due: $1,240.00 Due date: 5 October")
  const re = /(?:^|[ \t|,;])((?:[A-Za-z][A-Za-z#&/()-]* ){0,2}[A-Za-z][A-Za-z#&/()-]*)[ \t]*[:\t][ \t]*([^\n]+?)(?=[ \t]+(?:[A-Za-z][A-Za-z#&/()-]* ){0,2}[A-Za-z][A-Za-z#&/()-]*[ \t]*:[ \t]|[.;](?:[ \t]|$)|[ \t]\|[ \t]|$)/gm;
  let idx = 0;
  for (const m of text.matchAll(re)) {
    const key = m[1].trim();
    const value = m[2].trim().replace(/[.,;]+$/, '');
    if (!value || value.length > 80 || /^\/\//.test(value) || /^(https?|mailto)$/i.test(key)) continue;
    let score = 0;
    if (KEY_FACT.test(key)) score += 2;
    if (/\d/.test(value)) score += 1;
    if (/[$€£¥₹]/.test(value)) score += 2;
    if (/\b(total|amount due|balance due|due date|grand total)\b/i.test(key)) score += 2;
    const k = key.toLowerCase();
    if (score >= 2 && !seen.has(k)) {
      seen.add(k);
      pairs.push({ key, value, score, idx: idx++ });
    }
  }
  const invoiceNo = text.match(/\b(INV[-\s#]?\d{3,}|invoice\s*(?:no\.?|number|#)\s*:?\s*[\w-]+)/i);
  if (pairs.length === 0 && !invoiceNo) return null;
  const top = pairs
    .sort((a, b) => b.score - a.score || a.idx - b.idx)
    .slice(0, 3)
    .sort((a, b) => a.idx - b.idx);
  const facts = top.map((p) => `${p.key.toLowerCase()} ${p.value}`);
  const label = invoiceNo ? invoiceNo[1].replace(/^invoice\s*(no\.?|number|#)\s*:?\s*/i, '') : filename;
  const sentences = facts.length ? [`I've checked ${label === filename ? filename : `invoice ${label}`}: ${facts.join(', ')}.`] : [];
  return { filename, facts, sentences };
}

function prose(filename: string, text: string): AttachmentFacts | null {
  const sentences = splitSentences(text.slice(0, 6000));
  const scored = sentences
    .map((s, i) => ({ s, i, score: (/[$€£¥₹]\s?\d|\d+(\.\d+)?\s?%/.test(s) ? 2 : 0) + (KEY_FACT.test(s) ? 1.5 : 0) + (/\d/.test(s) ? 0.5 : 0) + (i < 3 ? 0.5 : 0) - (s.length > 220 ? 1 : 0) }))
    .filter((x) => x.score >= 2)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .sort((a, b) => a.i - b.i);
  if (scored.length === 0) {
    const first = topSentences(sentences, 1)[0];
    return first ? { filename, facts: [first], sentences: [`I've read through ${filename}; the key point is: ${ensureTerminalPunctuation(first)}`] } : null;
  }
  return { filename, facts: scored.map((x) => x.s), sentences: [`From ${filename}: ${scored.map((x) => ensureTerminalPunctuation(x.s)).join(' ')}`] };
}

/** Extract the most reply-worthy facts from an attachment's text. */
export function attachmentFacts(filename: string, text: string): AttachmentFacts | null {
  const t = text.trim();
  if (!t) return null;
  const ext = filename.toLowerCase().split('.').pop() ?? '';
  if (['csv', 'tsv', 'xlsx', 'xls', 'xlsm'].includes(ext) || /^[^\n]+( \| [^\n]+)+\n/.test(t)) {
    const cleaned = t.replace(/^Sheet: .*\n/gm, '');
    const table = tableFacts(filename, cleaned);
    if (table) return table;
  }
  return keyValueFacts(filename, t) ?? prose(filename, t);
}

/** Crude stem for topic overlap checks. */
function stem(w: string): string {
  return w.replace(/(ies|es|s|ed|ing)$/, '');
}

/** Number of shared content-word stems between two texts. */
export function topicOverlap(a: string, b: string): number {
  const sa = new Set(contentTokens(a).map(stem));
  let n = 0;
  for (const t of new Set(contentTokens(b).map(stem))) if (sa.has(t)) n++;
  return n;
}
