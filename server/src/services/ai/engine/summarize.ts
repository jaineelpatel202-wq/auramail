/** Extractive, deterministic summaries for single messages and whole threads. */
import { capitalize, ensureTerminalPunctuation, formatDay, splitSentences } from '../text';
import { actionItems, analyzeMessage, attachmentFacts, dedupeStrings, describeDate, humanWhen, scoreSentences, toThirdPerson } from './analyze';

export interface SummaryItem {
  fromName: string;
  fromFirst: string;
  isOutgoing: boolean;
  date: number;
  subject: string;
  text: string;
  hasAttachments: boolean;
  attachments: { filename: string; text: string }[];
}

export interface LocalSummary {
  summary: string;
  keyPoints: string[];
  actionItems: string[];
}

const PROPER_START = /^([A-Z]{2}|I\b|(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|(January|February|March|April|May|June|July|August|September|October|November|December)\b|[A-Z][a-z]+\s+[A-Z])/;
const lowerFirst = (s: string) => (s && !PROPER_START.test(s) ? s[0].toLowerCase() + s.slice(1) : s);

/** Rewrite a sentence as "<Name> <verb phrase>" when a known pattern matches; null otherwise. */
function narrate(sentence: string, name: string, you: boolean): string | null {
  const s = sentence.trim();
  const is = you ? 'are' : 'is';
  const has = you ? 'have' : 'has';
  const v = (verb: string) => (you ? verb : verb + 's');
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(?:could|can|shall|should) we\s+(.+?)\??$/i))) return `${name} ${v('suggest')} to ${m[1]}`;
  if ((m = s.match(/^(?:could|can|would|will) you (?:please )?(.+?)\??$/i))) return `${name} ${v('ask')} ${you ? 'them' : 'you'} to ${m[1]}`;
  if ((m = s.match(/^are you (free|available|around)\b(.*?)\??$/i))) return `${name} ${v('ask')} if ${you ? 'they are' : "you're"} ${m[1]}${m[2]}`;
  if ((m = s.match(/^(?:do you )?want to\s+(.+?)\??$/i))) return `${name} ${v('ask')} if ${you ? 'they' : 'you'} want to ${m[1]}`;
  if ((m = s.match(/^(?:please )?let me know (if|whether|when|what|how)\s+(.+?)[.?]?$/i))) return `${name} ${v('ask')} ${m[1]} ${m[2]}`;
  if ((m = s.match(/^(?:perfect|great|ok|okay|sounds good|excellent)[,!.\s—-]+(.+?\b(?:works|is fine|is good|suits)\b.*?)[.!]?$/i))) return `${name} ${v('confirm')} ${lowerFirst(m[1])}`;
  if ((m = s.match(/^((?:[A-Z][a-z]+ing)\b.*?)[.!]?$/)) && !/^(During|Following|Regarding|According|Morning|Evening|Something|Nothing|Everything|Anything)\b/.test(m[1])) return `${name} ${is} ${lowerFirst(m[1])}`;
  if ((m = s.match(/^attached (?:is|are)\s+(.+?)[.!]?$/i))) return `${name} ${has} attached ${m[1]}`;
  if (/^I\b|^I'(m|ve|ll|d)\b/.test(s)) {
    const t = toThirdPerson(s.replace(/[.!]$/, ''), name);
    if (!t.startsWith('I')) return you ? t.replace(new RegExp(`^${name} (is|has|was)\\b`), (_x, aux: string) => `${name} ${{ is: 'are', has: 'have', was: 'were' }[aux]}`) : t;
  }
  return null;
}

function joinNarrated(parts: string[], name: string): string {
  if (parts.length === 2 && parts[0].startsWith(name + ' ') && parts[1].startsWith(name + ' ') && parts[0].length + parts[1].length < 220) {
    return `${parts[0].replace(/[.!?]$/, '')} and ${parts[1].slice(name.length + 1)}`;
  }
  return parts.join(' ');
}

export function summarizeMessageLocal(item: SummaryItem): LocalSummary {
  const a = analyzeMessage(item.text, new Date(item.date), { hasAttachments: item.hasAttachments });
  const name = item.isOutgoing ? 'You' : item.fromFirst || item.fromName || 'The sender';
  const scored = scoreSentences(a.sentences).filter((s) => s.score > 0);
  const top = scored
    .slice()
    .sort((x, y) => y.score - x.score)
    .slice(0, a.sentences.length > 6 ? 3 : 2)
    .sort((x, y) => x.index - y.index)
    .map((s) => s.text);

  const narrated: string[] = [];
  for (const s of top) {
    const n = narrate(s, name, item.isOutgoing);
    narrated.push(ensureTerminalPunctuation(n ?? s));
  }
  let summary = joinNarrated(narrated.map((n) => n.replace(/\?$/, '.')), name);
  if (!narrated.some((n) => n.startsWith(name))) {
    summary = `${item.isOutgoing ? 'You wrote' : `${item.fromName || name} wrote`}: ${top.join(' ')}`;
  }
  if (!top.length) summary = item.subject ? `${item.isOutgoing ? 'You' : item.fromName || name} sent "${item.subject}".` : 'No text content.';
  summary = ensureTerminalPunctuation(summary.replace(/\s+/g, ' '));

  const keyPoints: string[] = [];
  const summarySet = new Set(top);
  for (const s of scored.sort((x, y) => y.score - x.score)) {
    if (keyPoints.length >= 4) break;
    if (summarySet.has(s.text)) continue;
    const n = narrate(s.text, name, item.isOutgoing);
    keyPoints.push(ensureTerminalPunctuation(capitalize(n ?? s.text)));
  }
  for (const d of a.dates.slice(0, 2)) {
    keyPoints.push(`${/\b(due|deadline|pay)/i.test(d.sentence) ? 'Due' : 'Date mentioned'}: ${describeDate(d)} (“${humanWhen(d.text)}”)`);
  }
  for (const f of item.attachments) {
    const facts = attachmentFacts(f.filename, f.text);
    if (facts?.facts.length) keyPoints.push(`${f.filename}: ${facts.facts.slice(0, 3).join('; ')}`);
    else keyPoints.push(`Attachment: ${f.filename}`);
  }
  return {
    summary,
    keyPoints: dedupeStrings(keyPoints).slice(0, 6),
    actionItems: item.isOutgoing ? [] : actionItems(a, item.fromFirst),
  };
}

export function summarizeThreadLocal(items: SummaryItem[]): LocalSummary {
  if (items.length === 1) return summarizeMessageLocal(items[0]);
  const people = [...new Set(items.filter((i) => !i.isOutgoing).map((i) => i.fromName || i.fromFirst).filter(Boolean))];
  const hasYou = items.some((i) => i.isOutgoing);
  const who = [...people.slice(0, 3), ...(hasYou ? ['you'] : [])];
  const whoText = who.length > 1 ? `${who.slice(0, -1).join(', ')} and ${who[who.length - 1]}` : who[0] ?? 'the participants';
  const first = items[0];
  const last = items[items.length - 1];
  const span = formatDay(first.date, false) === formatDay(last.date, false) ? `on ${formatDay(first.date, false)}` : `from ${formatDay(first.date, false)} to ${formatDay(last.date, false)}`;
  const latest = summarizeMessageLocal(last);
  const opening = summarizeMessageLocal(first);
  let summary = `Conversation between ${whoText} (${items.length} messages ${span}). `;
  summary += `First message: ${opening.summary} `;
  summary += `Latest: ${latest.summary}`;

  const keyPoints = items.slice(-6).map((i) => {
    const s = summarizeMessageLocal(i).summary;
    const sentence = splitSentences(s)[0] ?? s;
    return `${formatDay(i.date, false)} — ${sentence}`;
  });
  for (const i of items) for (const f of i.attachments) {
    const facts = attachmentFacts(f.filename, f.text);
    if (facts?.facts.length) keyPoints.push(`${f.filename}: ${facts.facts.slice(0, 3).join('; ')}`);
  }

  // Open action items: incoming messages after the user's last reply
  const lastOutgoingIdx = items.map((i) => i.isOutgoing).lastIndexOf(true);
  const pending = items.slice(lastOutgoingIdx + 1).filter((i) => !i.isOutgoing);
  const actions = dedupeStrings(pending.flatMap((i) => summarizeMessageLocal(i).actionItems));
  return { summary: summary.replace(/\s+/g, ' ').trim(), keyPoints: dedupeStrings(keyPoints).slice(0, 8), actionItems: actions.slice(0, 8) };
}
