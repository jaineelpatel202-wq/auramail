/** /ai/rewrite, /ai/writing-check and /ai/summarize. */
import type { AIRewriteRequest, AIRewriteResponse, AISummary, WritingSuggestion } from '@shared/types';
import { HttpError } from '../../lib/http';
import { getSettings } from '../settings';
import { getMessageDetail, getThreadDetail } from '../store';
import { cached } from './cache';
import { resolveProvider, runAI } from './providers';
import { rewriteInlineNode, rewriteLocal, transformHtmlTextNodes, htmlToPlainParagraphs } from './engine/rewrite';
import { writingCheck } from './engine/writing';
import { summarizeThreadLocal, type SummaryItem } from './engine/summarize';
import { cleanModelText, parseJsonLoose, SYSTEM_BASE, voiceTraits } from './prompts';
import { getStyleSummary } from './style';
import { getAttachmentTextSafe } from '../attachments';
import { detectKind } from '../attachments/extract';
import { bodyText, capText, firstName, formatDateTime, stripQuotedAndSignature, textToHtml, trimAttachmentText } from './text';
import { sha } from './context';

/* ───────────── Rewrite ───────────── */

const ACTION_PROMPTS: Record<AIRewriteRequest['action'], string> = {
  improve: 'Improve clarity, flow and grammar while keeping the meaning, facts and roughly the same length.',
  shorten: 'Make it noticeably shorter (about half) while keeping every important fact, request and date.',
  expand: 'Expand it with a bit more helpful detail and warmth, without inventing facts.',
  formal: 'Rewrite it in a formal, polished business tone.',
  friendly: 'Rewrite it in a warm, friendly, conversational tone.',
  fix_grammar: 'Fix spelling, grammar and punctuation only. Do not change wording otherwise.',
  continue: 'Continue writing from where it stops with 1-3 natural sentences, then return the full text including the original.',
};

/** Actions whose result should sound like the user. The rest are told exactly what to change already. */
const VOICE_ACTIONS = new Set<AIRewriteRequest['action']>(['improve', 'continue']);

export async function rewrite(userId: string, req: AIRewriteRequest): Promise<AIRewriteResponse> {
  const settings = getSettings(userId);
  const style = getStyleSummary(userId);
  const resolved = await resolveProvider(userId);
  const isHtml = !!req.html;
  const plain = isHtml ? htmlToPlainParagraphs(req.text) : req.text;
  if (!plain.trim()) return { text: req.text, cached: false };

  const { value, cached: hit } = await cached<string>(userId, 'rewrite', resolved.isLLM ? resolved.provider.id : 'local', resolved.provider.model, { action: req.action, text: req.text, html: isHtml, tone: settings.ai.tone, sign: style.signName, voice: VOICE_ACTIONS.has(req.action) ? voiceTraits(style).join('|') : '' }, async () => {
    const r = await runAI(resolved, {
      llm: async (p) => {
        const raw = await p.generate({
          // This text is about to be sent as the user, so where the edit is open-ended it should land in their
          // voice. Only where the action does not already dictate the wording: "Fix spelling and grammar only,
          // do not change wording otherwise" and a rhythm instruction are a contradiction, and "formal" and
          // "friendly" set the register themselves.
          system: `${SYSTEM_BASE} You edit email text. ${ACTION_PROMPTS[req.action]} ${VOICE_ACTIONS.has(req.action) ? voiceTraits(style).join(' ') + ' ' : ''}Keep the greeting and sign-off lines if present, unchanged. Output only the rewritten email text.`,
          prompt: `"""\n${capText(plain, 6000)}\n"""`,
          maxTokens: Math.min(1200, Math.round(plain.length / 2.5) + 200),
          temperature: req.action === 'fix_grammar' ? 0.1 : 0.4,
        });
        const text = cleanModelText(raw).replace(/^"""\s*|\s*"""$/g, '');
        return isHtml ? textToHtml(text) : text;
      },
      local: () => {
        // Substitution-style actions keep inline HTML formatting; structural ones rebuild paragraphs
        if (isHtml && (req.action === 'fix_grammar' || req.action === 'formal' || req.action === 'friendly')) {
          return transformHtmlTextNodes(req.text, (s, atStart) => rewriteInlineNode(s, req.action, atStart));
        }
        const text = rewriteLocal(plain, req.action, settings.ai.tone, style);
        return isHtml ? textToHtml(text) : text;
      },
    });
    return { value: r.value, cacheable: r.cacheable };
  });
  return { text: value, cached: hit };
}

/* ───────────── Writing check ───────────── */

export function checkWriting(userId: string, text: string): WritingSuggestion[] {
  if (!getSettings(userId).ai.writingAssist) return [];
  return writingCheck(text.slice(0, 50_000));
}

/* ───────────── Summaries ───────────── */

export async function summarize(userId: string, input: { messageId?: string; threadId?: string }): Promise<AISummary> {
  const settings = getSettings(userId);
  let messages;
  if (input.threadId) {
    const t = getThreadDetail(userId, input.threadId);
    if (!t) throw new HttpError(404, 'Conversation not found');
    messages = t.messages;
  } else if (input.messageId) {
    const m = getMessageDetail(userId, input.messageId);
    if (!m) throw new HttpError(404, 'Message not found');
    messages = [m];
  } else throw new HttpError(400, 'messageId or threadId is required');
  messages = messages.slice(-12);

  const resolved = await resolveProvider(userId);
  const fingerprint = sha(messages.map((m) => `${m.id}:${m.date}:${m.snippet}`).join('|'));

  const { value, cached: hit } = await cached<Omit<AISummary, 'cached'>>(userId, 'summary', resolved.isLLM ? resolved.provider.id : 'local', resolved.provider.model, { fingerprint, attachments: settings.ai.includeAttachments }, async () => {
    const items: SummaryItem[] = [];
    for (const m of messages) {
      const attachments: { filename: string; text: string }[] = [];
      if (settings.ai.includeAttachments) {
        for (const a of m.attachments.filter((x) => !x.inline && x.size <= 10 * 1024 * 1024 && !['image', 'audio', 'video', 'unsupported'].includes(detectKind(x.filename, x.contentType))).slice(0, 3)) {
          const r = await Promise.race([getAttachmentTextSafe(userId, m.id, a.id), new Promise<null>((res) => setTimeout(() => res(null), 8000).unref())]);
          if (r?.text.trim()) attachments.push({ filename: r.filename, text: trimAttachmentText(r.text, 4000) });
        }
      }
      items.push({
        fromName: m.from.name || m.from.address,
        fromFirst: firstName(m.from.name, m.from.address),
        isOutgoing: m.isOutgoing,
        date: m.date,
        subject: m.subject,
        text: capText(stripQuotedAndSignature(bodyText(m)) || m.snippet, 2500),
        hasAttachments: m.attachments.some((a) => !a.inline),
        attachments,
      });
    }
    const r = await runAI(resolved, {
      llm: async (p) => {
        const convo = items
          .map((i) => `${i.isOutgoing ? 'User (me)' : i.fromName} — ${formatDateTime(i.date)} — "${i.subject}":\n${i.text}${i.attachments.map((a) => `\n[Attachment ${a.filename}]\n${a.text}`).join('')}`)
          .join('\n\n');
        const raw = await p.generate({
          system: `${SYSTEM_BASE} Summarize emails for the user. Respond with JSON: {"summary": "2-3 sentences", "keyPoints": ["..."], "actionItems": ["things the user needs to do, with dates"]}. Refer to the user as "you".`,
          prompt: capText(convo, 9000),
          maxTokens: 450,
          temperature: 0.2,
          json: true,
        });
        const j = parseJsonLoose<{ summary?: string; keyPoints?: string[]; actionItems?: string[] }>(raw);
        if (!j?.summary) throw new Error('model returned no summary');
        return { summary: j.summary.trim(), keyPoints: (j.keyPoints ?? []).map(String).slice(0, 8), actionItems: (j.actionItems ?? []).map(String).slice(0, 8) };
      },
      local: () => summarizeThreadLocal(items),
    });
    return { value: r.value, cacheable: r.cacheable };
  });
  return { ...value, cached: hit };
}
