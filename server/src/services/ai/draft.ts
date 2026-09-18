/** AI drafting (/ai/draft) — reply/forward/new, informed by thread, attachments, uploads and learned style. */
import type { AIDraftRequest, AIDraftResponse } from '@shared/types';
import { db } from '../../db';
import { getSettings } from '../settings';
import { cached } from './cache';
import { resolveProvider, runAI } from './providers';
import { composeDraft, subjectFromInstruction } from './engine/compose';
import { accountDisplayName, loadAttachmentTexts, loadMessageContext, sha, userFirstName } from './context';
import { attachmentsBlock, cleanModelText, parseJsonLoose, styleLine, SYSTEM_BASE, threadBlock } from './prompts';
import { getStyleSummary } from './style';
import { auraPromptBlock, buildAuraContext, type AuraContext } from './aura/context';
import { rememberDraft } from './aura/memory';
import { adaptReply } from './suggestions';
import { analyzeMessage } from './engine/analyze';
import { capText, formatDateTime, textToHtml } from './text';

function hasDefaultSignature(userId: string, accountId: string | null, kind: 'new' | 'reply'): boolean {
  try {
    const col = kind === 'new' ? 'is_default_new' : 'is_default_reply';
    const row = db
      .prepare<[string, string], { x: number }>(`SELECT 1 AS x FROM signatures WHERE user_id = ? AND ${col} = 1 AND (account_id IS NULL OR account_id = ?) LIMIT 1`)
      .get(userId, accountId ?? '');
    return !!row;
  } catch {
    return false;
  }
}

export async function generateDraft(userId: string, req: AIDraftRequest): Promise<AIDraftResponse> {
  const settings = getSettings(userId);
  const tone = req.tone ?? settings.ai.tone;
  const length = req.length ?? 'medium';
  const ctx = req.messageId && req.mode !== 'new' ? loadMessageContext(userId, req.messageId) : null;
  const accountId = req.accountId ?? ctx?.detail.accountId ?? null;
  const files = await loadAttachmentTexts(userId, ctx?.detail ?? null, req.attachmentIds, req.uploadIds);
  const learned = getStyleSummary(userId, accountId);
  // When a default signature exists the composer appends it (with the name) — end drafts at the sign-off line
  const signed = hasDefaultSignature(userId, accountId, req.mode === 'new' ? 'new' : 'reply');
  const style = signed ? { ...learned, signName: undefined } : learned;
  const userFirst = signed ? '' : userFirstName(userId, accountId);
  const resolved = await resolveProvider(userId);
  const aura: AuraContext = ctx || req.instruction?.trim()
    ? await buildAuraContext(userId, {
        accountId,
        subject: ctx?.detail.subject ?? '',
        text: ctx?.text ?? '',
        fromAddress: ctx?.detail.from.address,
        fromName: ctx?.detail.from.name,
        instruction: req.instruction,
      })
    : { notes: [], examples: [] };

  const inputs = {
    mode: req.mode,
    messageId: ctx?.detail.id,
    content: ctx ? sha(ctx.text + ctx.thread.map((t) => t.id + t.text).join('|')) : null,
    instruction: req.instruction?.trim(),
    tone,
    length,
    files: files.map((f) => `${f.filename}:${sha(f.text)}`),
    currentDraft: req.currentDraft?.trim(),
    style: [style.greeting, style.signoff, style.signName, style.avgWords, userFirst],
    aura: [sha(aura.notes.join('\n')), ...aura.examples.map((e) => e.ref), aura.contact?.replies],
  };

  const { value, cached: hit } = await cached<{ subject?: string; text: string; provider: string; usedAttachments: string[] }>(
    userId,
    'draft',
    resolved.isLLM ? resolved.provider.id : 'local',
    resolved.provider.model,
    inputs,
    async () => {
      const r = await runAI(resolved, {
        llm: async (p) => {
          const me = accountDisplayName(userId, accountId) || userFirstName(userId, accountId);
          const lines: string[] = [];
          // Never let the model guess a name: small models invent one ("Best regards, Alexey")
          const ending = signed ? 'a sign-off line only (their signature with name is appended automatically)' : userFirst ? `a sign-off followed by "${userFirst}"` : 'a sign-off line only, with no name after it';
          let system = `${SYSTEM_BASE} You write emails in the user's own voice. The user is ${me}. ${styleLine(style, tone, length)} Output only the email body (greeting, paragraphs, ${ending}). No subject line, no signature block, no placeholders in brackets.`;
          if (ctx) {
            const d = ctx.detail;
            lines.push(`${req.mode === 'forward' ? 'Email to forward' : 'Email to reply to'} — from ${d.from.name || d.from.address} <${d.from.address}>, ${formatDateTime(d.date)}, subject "${d.subject}":`);
            lines.push(`"""\n${capText(ctx.text, 2500)}\n"""`);
            lines.push(threadBlock(ctx.thread));
          }
          lines.push(attachmentsBlock(files));
          lines.push(auraPromptBlock(aura));
          if (files.length) lines.push('Use concrete facts from the attached files (totals, amounts, dates) where they are relevant to the reply.');
          if (req.currentDraft?.trim()) lines.push(`The user's draft so far (keep it and improve/complete it):\n"""\n${capText(req.currentDraft, 2000)}\n"""`);
          if (req.instruction?.trim()) lines.push(`What the user wants to say: ${req.instruction.trim()}`);
          if (req.mode === 'new') {
            system += ' Respond with JSON: {"subject": string, "body": string}.';
            lines.push('Write a new email.');
          } else if (req.mode === 'forward') lines.push('Write a short note to accompany this forwarded email.');
          else lines.push(`Write the reply${ctx?.fromFirst ? ` to ${ctx.fromFirst}` : ''}.`);
          const raw = await p.generate({ system, prompt: lines.filter(Boolean).join('\n'), maxTokens: length === 'long' ? 700 : length === 'short' ? 220 : 420, temperature: 0.5, json: req.mode === 'new' });
          if (req.mode === 'new') {
            const j = parseJsonLoose<{ subject?: string; body?: string }>(raw);
            const fallbackSubject = req.instruction ? subjectFromInstruction(req.instruction, new Date()) : undefined;
            if (j?.body) return { subject: j.subject?.trim() || fallbackSubject, text: cleanModelText(j.body), usedAttachments: files.map((f) => f.filename) };
            return { subject: fallbackSubject, text: cleanModelText(raw), usedAttachments: files.map((f) => f.filename) };
          }
          return { text: cleanModelText(raw), usedAttachments: files.map((f) => f.filename) };
        },
        local: () =>
          studentDraft(req, ctx, aura) ??
          composeDraft({
            mode: req.mode,
            tone,
            length,
            instruction: req.instruction,
            currentDraft: req.currentDraft,
            message: ctx
              ? {
                  subject: ctx.detail.subject,
                  fromName: ctx.detail.from.name,
                  fromFirst: ctx.fromFirst,
                  fromAddress: ctx.detail.from.address,
                  date: ctx.detail.date,
                  text: ctx.text,
                  hasAttachments: ctx.detail.attachments.some((a) => !a.inline),
                  automated: ctx.automated,
                }
              : undefined,
            attachments: files,
            style,
            userFirstName: userFirst,
          }),
      });
      const { learned, ...rest } = r.value as typeof r.value & { learned?: boolean };
      return { value: { ...rest, provider: learned ? `${r.label} · AuraAI learned reply` : r.label }, cacheable: r.cacheable };
    },
  );

  // Teacher → student: remember what the model wrote; if the user sends it (edited or not) it becomes a lesson
  if (resolved.isLLM && value.provider === resolved.label) {
    try {
      rememberDraft(userId, accountId, {
        mode: req.mode,
        replyTo: ctx?.detail.id,
        replyToHash: ctx ? messageIdHash(userId, ctx.detail.id) : undefined,
        subject: ctx?.detail.subject ?? value.subject ?? '',
        from: ctx?.detail.from.name || ctx?.detail.from.address || '',
        fromAddress: ctx?.detail.from.address ?? '',
        incomingText: ctx ? capText(ctx.text, 1200) : '',
        instruction: req.instruction?.trim() || undefined,
        text: value.text,
        model: resolved.label,
      });
    } catch (err) {
      console.warn('[ai] could not remember draft:', (err as Error).message);
    }
  }

  return {
    subject: value.subject,
    html: textToHtml(value.text),
    text: value.text,
    provider: value.provider,
    cached: hit,
    usedAttachments: value.usedAttachments,
  };
}

function messageIdHash(userId: string, messageId: string): string | undefined {
  return db.prepare<[string, string], { h: string | null }>('SELECT message_id_hash AS h FROM messages WHERE id = ? AND user_id = ?').get(messageId, userId)?.h ?? undefined;
}

/** Similarity a lesson/past reply needs before the built-in engine reuses it as a whole draft */
const STUDENT_MIN_SIMILARITY = 0.6;

/**
 * The student: with no model loaded, reuse a reply AuraAI learned (an AI draft you sent, or your own reply) when the
 * new email is clearly the same kind of request, adapted to the new sender's name and proposed time.
 */
function studentDraft(req: AIDraftRequest, ctx: ReturnType<typeof loadMessageContext> | null, aura: AuraContext): { subject?: string; text: string; usedAttachments: string[]; learned: true } | null {
  if (!ctx || (req.mode !== 'reply' && req.mode !== 'replyAll') || req.instruction?.trim() || req.currentDraft?.trim()) return null;
  const best = aura.examples.find((e) => e.similarity >= STUDENT_MIN_SIMILARITY);
  if (!best) return null;
  const proposed = analyzeMessage(ctx.text, new Date(ctx.detail.date), { hasAttachments: false }).questions.find((q) => q.kind === 'availability' && q.when)?.when?.text;
  const text = adaptReply(best.reply, best.fromName, ctx.fromFirst, proposed);
  return text.trim() ? { text, usedAttachments: [], learned: true } : null;
}

