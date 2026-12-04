/**
 * Translate an email with the private AI model (Gemma, Ollama or a local OpenAI-compatible server). Nothing is
 * sent to a cloud translator: AuraMail's promise is that mail never leaves the server for AI.
 */
import type { TranslateResponse } from '@shared/types';
import { HttpError } from '../../lib/http';
import { getMessageDetail } from '../store';
import { cached } from '../ai/cache';
import { resolveProvider } from '../ai/providers';
import { cleanModelText } from '../ai/prompts';
import { bodyText, capText } from '../ai/text';

export async function translateMessage(userId: string, messageId: string, language: string): Promise<TranslateResponse> {
  const detail = getMessageDetail(userId, messageId);
  if (!detail) throw new HttpError(404, 'Message not found');
  const resolved = await resolveProvider(userId);
  if (!resolved.isLLM) {
    throw new HttpError(
      400,
      resolved.note ?? 'Translation needs a private AI model. Turn on Gemma (or connect Ollama / LM Studio) in Settings → AI.',
    );
  }
  const text = capText(bodyText(detail), 8000);
  if (!text.trim()) return { text: '', language, cached: false };
  const { value, cached: hit } = await cached<string>(userId, 'translate', resolved.provider.id, resolved.provider.model, { messageId, language }, async () => {
    const raw = await resolved.provider.generate({
      system: `You are a professional translator. Translate the email the user gives you into ${language}. Keep names, numbers, dates, links and line breaks. Output only the translation, with no notes.`,
      prompt: `Subject: ${detail.subject}\n\n${text}`,
      maxTokens: Math.min(3000, Math.round(text.length / 2) + 200),
      temperature: 0.1,
    });
    return { value: cleanModelText(raw) };
  });
  return { text: value, language, cached: hit };
}
