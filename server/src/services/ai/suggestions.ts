/** Reply suggestions: learned from the user's past replies, quick contextual replies, and optional LLM ideas. */
import * as chrono from 'chrono-node';
import type { AISuggestionsResponse, ReplySuggestion } from '@shared/types';
import { getSettings } from '../settings';
import { cached } from './cache';
import { resolveProvider, runAI } from './providers';
import { greetingLine, quickReplies, signoffLines } from './engine/compose';
import { analyzeMessage, humanWhen } from './engine/analyze';
import { loadMessageContext, sha, userFirstName } from './context';
import { capText, firstName, GREETING_RE, jaccard, splitSentences, stripGreetingAndSignoff } from './text';
import { getProfile, getStyleSummary, similarReplies } from './style';
import { parseJsonLoose, SYSTEM_BASE } from './prompts';

const MIN_SIMILARITY = 0.18;

function escapeRe(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Adapt a past reply to the current message: greeting name, old sender's name, proposed time. */
function adaptReply(reply: string, oldFirst: string, newFirst: string, newWhen?: string): string {
  const lines = reply.split('\n');
  const gi = lines.findIndex((l) => l.trim());
  if (gi >= 0 && GREETING_RE.test(lines[gi].trim())) {
    const g = lines[gi].trim();
    if (oldFirst && new RegExp(`\\b${escapeRe(oldFirst)}\\b`, 'i').test(g)) lines[gi] = newFirst ? g.replace(new RegExp(`\\b${escapeRe(oldFirst)}\\b`, 'i'), newFirst) : g.replace(new RegExp(`\\s*\\b${escapeRe(oldFirst)}\\b`, 'i'), '');
    else if (newFirst) lines[gi] = g.replace(/^((?:hi|hello|hey|dear|hiya)\b)\s*([A-Z][\w'-]*)?\s*([,!:]?)$/i, (_m, h: string, _n: string, p: string) => `${h} ${newFirst}${p || ','}`);
  }
  let out = lines.join('\n');
  if (oldFirst && newFirst && oldFirst.toLowerCase() !== newFirst.toLowerCase()) {
    out = out.replace(new RegExp(`\\b${escapeRe(oldFirst)}\\b`, 'g'), newFirst);
  }
  if (newWhen) {
    const body = stripGreetingAndSignoff(out);
    const old = chrono.parse(body)[0];
    if (old && /\b(works?|suits?|free|available|see you|good for me)\b/i.test(body)) {
      out = out.replace(old.text, humanWhen(newWhen)).replace(/(^|[.!?]\s+|\n)([a-z])/g, (_m, p: string, c: string) => p + c.toUpperCase());
    }
  }
  return out.trim();
}

export async function getSuggestions(userId: string, messageId: string): Promise<AISuggestionsResponse> {
  const settings = getSettings(userId);
  const ctx = loadMessageContext(userId, messageId, 2);
  const d = ctx.detail;
  if (!settings.ai.smartSuggestions || d.isOutgoing || d.isSpam || d.isDraft || ctx.automated) return { suggestions: [], cached: false };

  const style = getStyleSummary(userId, d.accountId);
  const profile = getProfile(userId, '');
  const resolved = await resolveProvider(userId);
  const inputs = { messageId, content: sha(ctx.text), tone: settings.ai.tone, profile: profile ? `${profile.builtAt}:${profile.pairs.length}` : 'none', style: [style.greeting, style.signoff, style.signName] };

  const { value, cached: hit } = await cached<ReplySuggestion[]>(userId, 'suggestions', resolved.isLLM ? resolved.provider.id : 'local', resolved.provider.model, inputs, async () => {
    const out: ReplySuggestion[] = [];
    const analysis = analyzeMessage(ctx.text, new Date(d.date), { hasAttachments: d.attachments.some((a) => !a.inline) });
    const proposed = analysis.questions.find((q) => q.kind === 'availability' && q.when)?.when?.text;

    // 1. learned from past replies
    if (profile) {
      for (const { pair, similarity } of similarReplies(userId, d.subject, ctx.text, 4, d.accountId)) {
        if (similarity < MIN_SIMILARITY) continue;
        if (pair.replyId === messageId) continue;
        const oldFirst = firstName(pair.incomingFromName, pair.incomingFromAddress);
        const text = adaptReply(pair.replyText, oldFirst, ctx.fromFirst, proposed);
        const sentences = splitSentences(stripGreetingAndSignoff(text));
        const key = sentences.find((s) => /\b(works?|confirm|agree|yes|sounds good|happy to|will|I'll)\b/i.test(s) && !/^(thanks|thank you)\b/i.test(s)) ?? sentences[0] ?? text;
        const label = key.replace(/[.!?]+$/, '');
        out.push({
          id: `learned-${pair.replyId}`,
          label: label.length > 42 ? label.slice(0, 41).replace(/\s+\S*$/, '') + '…' : label,
          text,
          source: 'learned',
          similarity: Math.round(similarity * 100) / 100,
          sourceMessageId: pair.replyId,
        });
        if (out.length >= 2) break;
      }
    }

    // 2. LLM ideas (only when a local LLM is configured and reachable)
    let cacheable = true;
    if (resolved.isLLM) {
      const r = await runAI(resolved, {
        llm: async (p) => {
          const raw = await p.generate({
            system: `${SYSTEM_BASE} Suggest short email replies the user could send. Respond with JSON: {"replies":[{"label": "2-4 word label", "text": "reply body, 1-3 sentences, no greeting or sign-off"}]}`,
            prompt: `Email from ${d.from.name || d.from.address}, subject "${d.subject}":\n"""\n${capText(ctx.text, 1500)}\n"""\nGive 2 distinct replies.`,
            maxTokens: 260,
            temperature: 0.6,
            json: true,
          });
          const j = parseJsonLoose<{ replies?: { label?: string; text?: string }[] }>(raw);
          return (j?.replies ?? []).filter((x) => x.text?.trim()).slice(0, 2);
        },
        local: () => [] as { label?: string; text?: string }[],
      });
      cacheable = r.cacheable;
      const name = style.signName || userFirstName(userId, d.accountId);
      r.value.forEach((x, i) =>
        out.push({
          id: `ai-${i}`,
          label: capText((x.label ?? 'Suggested reply').trim(), 32),
          text: [greetingLine(settings.ai.tone, style, ctx.fromFirst), x.text!.trim(), signoffLines(settings.ai.tone, style, name)].join('\n\n'),
          source: 'ai',
        }),
      );
    }

    // 3. quick contextual replies
    const quick = quickReplies({
      mode: 'reply',
      tone: settings.ai.tone,
      length: 'short',
      message: { subject: d.subject, fromName: d.from.name, fromFirst: ctx.fromFirst, fromAddress: d.from.address, date: d.date, text: ctx.text, hasAttachments: d.attachments.some((a) => !a.inline), automated: ctx.automated },
      attachments: [],
      style,
      userFirstName: userFirstName(userId, d.accountId),
    });
    quick.forEach((q, i) => out.push({ id: `quick-${i}`, label: q.label, text: q.body, source: 'quick' }));

    // dedupe near-identical texts, keep order (learned → ai → quick), max 5
    const final: ReplySuggestion[] = [];
    for (const s of out) {
      if (final.some((f) => jaccard(stripGreetingAndSignoff(f.text), stripGreetingAndSignoff(s.text)) > 0.7)) continue;
      final.push(s);
      if (final.length >= 5) break;
    }
    return { value: final, cacheable };
  });
  return { suggestions: value, cached: hit };
}
