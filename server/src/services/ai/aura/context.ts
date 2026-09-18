/**
 * AuraAI context: everything AuraAI knows that's relevant to one email or request, gathered in one place so drafts,
 * suggestions and Ask AI all use the same memory:
 *   - your notes (for this account or all accounts), ranked by relevance when there are many
 *   - how you've written to this sender before
 *   - your most similar past replies (EmbeddingGemma + keywords)
 *   - lessons: AI drafts you edited and sent for similar mail (teacher → student)
 */
import { getSettings } from '../../settings';
import { getProfile, similarRepliesSmart } from '../style';
import { capText, contentTokens, firstName } from '../text';
import { allLessons, lessonKeyText, notesFor, type StoredLesson } from './memory';
import { cosine, indexMissing, loadVectors, relevance, tryEmbed } from './vectors';

export interface AuraExample {
  source: 'sent' | 'lesson';
  subject: string;
  fromName: string;
  fromAddress: string;
  incoming: string;
  reply: string;
  similarity: number;
  /** reply message id (sent) or lesson id */
  ref: string;
}

export interface AuraContact {
  address: string;
  replies: number;
  /** how you usually open emails to them, e.g. "Hi Priya," */
  greeting?: string;
  lastRepliedAt?: number;
}

export interface AuraContext {
  notes: string[];
  contact?: AuraContact;
  examples: AuraExample[];
}

export interface AuraQuery {
  accountId?: string | null;
  subject: string;
  text: string;
  fromAddress?: string;
  fromName?: string;
  instruction?: string;
  /** exclude this message (the reply currently being suggested for must not suggest itself) */
  excludeRef?: string;
  maxExamples?: number;
}

const EMPTY: AuraContext = { notes: [], examples: [] };
const MAX_NOTES_IN_PROMPT = 6;
/** keyword overlap / semantic relevance a note needs to be offered to the model */
const NOTE_MIN_RELEVANCE = 0.12;

function keywordScore(a: string, b: string): number {
  const qa = new Set(contentTokens(a));
  const qb = new Set(contentTokens(b));
  if (!qa.size || !qb.size) return 0;
  let hit = 0;
  for (const t of qa) if (qb.has(t)) hit++;
  return hit / Math.sqrt(qa.size * qb.size);
}

function contactMemory(userId: string, address: string | undefined, accountId: string | null | undefined): AuraContact | undefined {
  if (!address) return undefined;
  const profile = getProfile(userId, '');
  // Per-account: what you wrote from one linked account never leaks into another's context
  const pairs = (profile?.pairs ?? []).filter((p) => p.incomingFromAddress.toLowerCase() === address.toLowerCase() && (!accountId || p.accountId === accountId));
  if (!pairs.length) return undefined;
  const greetings = new Map<string, number>();
  for (const p of pairs) {
    const first = p.replyText.split('\n').find((l) => l.trim())?.trim() ?? '';
    if (/^(hi|hello|hey|dear|hiya|good (morning|afternoon|evening))\b/i.test(first) && first.length <= 40) greetings.set(first, (greetings.get(first) ?? 0) + 1);
  }
  const greeting = [...greetings.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  return { address, replies: pairs.length, greeting, lastRepliedAt: Math.max(...pairs.map((p) => p.date)) };
}

async function rankLessons(userId: string, q: AuraQuery, qvec: Float32Array | null): Promise<{ lesson: StoredLesson; similarity: number }[]> {
  const lessons = allLessons(userId).filter((l) => !q.accountId || l.accountId === q.accountId);
  if (!lessons.length) return [];
  indexMissing(
    userId,
    lessons.map((l) => ({ key: `mem:${l.id}`, text: lessonKeyText(l) })),
  );
  const vectors = qvec ? loadVectors(userId) : null;
  const query = `${q.subject}\n${q.text || q.instruction || ''}`;
  return lessons
    .map((lesson) => {
      const lexical = keywordScore(query, lessonKeyText(lesson));
      const v = vectors?.get(`mem:${lesson.id}`);
      const similarity = v && qvec ? Math.max(lexical, 0.7 * relevance(cosine(qvec, v)) + 0.3 * lexical) : lexical;
      return { lesson, similarity };
    })
    .filter((x) => x.similarity > 0.2)
    .sort((a, b) => b.similarity - a.similarity);
}

/**
 * Notes that plausibly matter for this email. Small models repeat whatever facts they're given, so an unrelated note
 * ("out on Fridays" on an invoice reply) is left out rather than risked.
 */
async function rankNotes(userId: string, accountId: string | null | undefined, query: string, qvec: Float32Array | null): Promise<string[]> {
  const notes = notesFor(userId, accountId);
  if (!notes.length) return [];
  const vectors = qvec ? loadVectors(userId) : null;
  indexMissing(
    userId,
    notes.map((n) => ({ key: `mem:${n.id}`, text: n.text })),
  );
  return notes
    .map((n) => {
      const v = vectors?.get(`mem:${n.id}`);
      const lexical = keywordScore(query, n.text);
      return { n, s: v && qvec ? Math.max(lexical, relevance(cosine(qvec, v))) : lexical };
    })
    .filter((x) => x.s >= NOTE_MIN_RELEVANCE)
    .sort((a, b) => b.s - a.s)
    .slice(0, MAX_NOTES_IN_PROMPT)
    .map((x) => x.n.text);
}

export async function buildAuraContext(userId: string, q: AuraQuery): Promise<AuraContext> {
  const ai = getSettings(userId).ai;
  if (!ai.auraMemory && !ai.learnFromSent) return EMPTY;
  const query = `${q.subject}\n${capText(q.text || q.instruction || '', 1200)}`;
  const [qvec] = (await tryEmbed(userId, [query])) ?? [null];
  const max = q.maxExamples ?? 2;

  const examples: AuraExample[] = [];
  if (ai.learnFromSent && (q.text || q.subject)) {
    for (const { pair, similarity } of await similarRepliesSmart(userId, q.subject, q.text, max + 1, q.accountId ?? undefined)) {
      if (pair.replyId === q.excludeRef || similarity < 0.2) continue;
      examples.push({
        source: 'sent',
        subject: pair.incomingSubject,
        fromName: firstName(pair.incomingFromName, pair.incomingFromAddress),
        fromAddress: pair.incomingFromAddress,
        incoming: pair.incomingText,
        reply: pair.replyText,
        similarity,
        ref: pair.replyId,
      });
    }
  }
  if (ai.auraMemory) {
    for (const { lesson, similarity } of (await rankLessons(userId, q, qvec)).slice(0, max)) {
      if (examples.some((e) => e.reply === lesson.text)) continue;
      examples.push({
        source: 'lesson',
        subject: lesson.subject,
        fromName: firstName(lesson.from, lesson.fromAddress),
        fromAddress: lesson.fromAddress,
        incoming: lesson.incomingText || lesson.instruction || '',
        reply: lesson.text,
        similarity,
        ref: lesson.id,
      });
    }
  }
  examples.sort((a, b) => b.similarity - a.similarity);

  return {
    notes: ai.auraMemory ? await rankNotes(userId, q.accountId, query, qvec) : [],
    contact: ai.auraMemory ? contactMemory(userId, q.fromAddress, q.accountId) : undefined,
    examples: examples.slice(0, max),
  };
}

/**
 * Compact prompt section for an LLM. Small models (Gemma 1B) follow short, concrete context best, so this is capped
 * at ~1.8k characters: notes first, then the sender, then one or two worked examples of the user's own replies.
 */
export function auraPromptBlock(ctx: AuraContext): string {
  const parts: string[] = [];
  if (ctx.notes.length) parts.push(`Facts the user asked you to remember (mention one only if this email is about it):\n${ctx.notes.map((n) => `- ${capText(n, 200)}`).join('\n')}`);
  if (ctx.contact) {
    const c = ctx.contact;
    parts.push(`The user has replied to ${c.address} ${c.replies} time${c.replies === 1 ? '' : 's'} before${c.greeting ? `, usually opening with "${c.greeting}"` : ''}.`);
  }
  let budget = 1800 - parts.join('\n').length;
  for (const e of ctx.examples) {
    if (budget < 250) break;
    const block = `Example of how the user replied to a similar email ("${capText(e.subject, 80)}"):\nThey received: """${capText(e.incoming.replace(/\s+/g, ' '), 280)}"""\nThey replied: """${capText(e.reply, Math.min(600, budget - 200))}"""`;
    parts.push(block);
    budget -= block.length;
  }
  if (!parts.length) return '';
  return `What AuraAI knows about the user (private, from their own mail — use it for tone and facts, do not copy it verbatim unless it fits):\n${parts.join('\n\n')}\n`;
}
