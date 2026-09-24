/** Prompt construction and output clean-up for local LLM providers (compact to save tokens). */
import type { StyleSummary } from './style';
import type { AttachmentText, ThreadItem } from './context';
import { capText, formatDateTime } from './text';

export const SYSTEM_BASE =
  'You are AuraMail, a private email assistant running entirely on the user\'s own server. Be accurate, concise and natural. Never invent facts that are not in the provided emails or files.';

export function styleLine(style: StyleSummary, tone: string, length: string): string {
  const parts = [`Tone: ${tone}.`, `Length: ${length === 'short' ? '2-3 sentences' : length === 'long' ? 'up to 3 short paragraphs' : '1-2 short paragraphs'}.`];
  if (style.samples > 0) {
    if (style.greeting) parts.push(`The user usually greets with "${style.greeting.replace('{name}', '<first name>')}".`);
    if (style.signoff) parts.push(`They sign off with "${style.signoff}"${style.signName ? ` then "${style.signName}"` : ''}.`);
    if (style.avgWords) parts.push(`Their emails average ~${style.avgWords} words.`);
    if (style.topPhrases.length) parts.push(`Phrases they often use: ${style.topPhrases.slice(0, 4).map((p) => `"${p}"`).join(', ')}.`);
  }
  return parts.join(' ');
}

/**
 * The user's voice for the *body* of a message only — no greeting and no sign-off.
 *
 * `styleLine` cannot be used where the caller wraps the result itself: its first two sentences describe how the
 * user greets and signs off, so a small model handed both that and "no greeting or sign-off" writes one anyway,
 * and the caller then adds a second. This is the same learned profile with those two clauses withheld, plus the
 * sentence rhythm, which is the strongest remaining signal of how someone writes.
 */
export function voiceBodyLine(style: StyleSummary, tone: string, length: string): string {
  const parts = [`Tone: ${tone}.`, `Length: ${length === 'short' ? '2-3 sentences' : length === 'long' ? 'up to 3 short paragraphs' : '1-2 short paragraphs'}.`, ...voiceTraits(style)];
  parts.push('Write only the body — no greeting line and no sign-off; those are added separately.');
  return parts.join(' ');
}

/**
 * How this person writes, without saying anything about greetings or sign-offs: rhythm, register and the wording
 * they reach for. Shared by every prompt that should sound like them, whether it is writing a body from scratch
 * or editing text they are about to send.
 */
export function voiceTraits(style: StyleSummary): string[] {
  if (style.samples <= 0) return [];
  const parts: string[] = [];
  if (style.avgSentenceWords) {
    const rhythm = style.avgSentenceWords <= 12 ? 'short, direct sentences' : style.avgSentenceWords >= 22 ? 'longer, flowing sentences' : 'medium-length sentences';
    parts.push(`Write in ${rhythm} (~${style.avgSentenceWords} words each).`);
  }
  if (style.formality) parts.push(`Register: ${style.formality}.`);
  if (style.topPhrases.length) parts.push(`Wording they favour: ${style.topPhrases.slice(0, 4).map((p) => `"${p}"`).join(', ')}.`);
  return parts;
}

export function threadBlock(items: ThreadItem[]): string {
  if (!items.length) return '';
  return (
    'Earlier in the conversation:\n' +
    items.map((m) => `- ${m.isOutgoing ? 'User' : m.fromName} (${formatDateTime(m.date, false)}): ${capText(m.text.replace(/\s+/g, ' '), 600)}`).join('\n') +
    '\n'
  );
}

export function attachmentsBlock(files: AttachmentText[]): string {
  if (!files.length) return '';
  return files.map((f) => `Attached file "${f.filename}":\n"""\n${f.text}\n"""`).join('\n') + '\n';
}

/** Strip preambles, code fences, subject lines and quoted blocks the model may add. */
export function cleanModelText(raw: string): string {
  let t = raw.replace(/\r\n/g, '\n').trim();
  t = t.replace(/^```[a-z]*\n?|\n?```$/gi, '').trim();
  // drop chatty preamble lines ("Sure! Here is the rewritten text:")
  for (let i = 0; i < 2; i++) {
    const first = t.split('\n')[0]?.trim() ?? '';
    if (
      /^(sure|certainly|of course|okay|ok|absolutely|great)[!,.]?(\s+(here(?:'s| is| are)|below is|i(?:'ve| have))\b.*)?[:.!]?$/i.test(first) ||
      /^(here(?:'s| is| are)|below is|i(?:'ve| have) (?:rewritten|revised|drafted|written))\b.*[:.]$/i.test(first)
    ) {
      t = t.slice(first.length).replace(/^\s*\n/, '').trim();
    }
  }
  t = t.replace(/^\s*subject:.*\n+/i, '');
  t = t.replace(/^\s*(email|reply|draft|body):\s*\n?/i, '');
  t = t.replace(/\n+\s*(---+|___+)\s*\n[\s\S]*$/, '');
  t = t.replace(/\[(your name|name|signature)\]/gi, '').trim();
  // Small models sometimes sign as the assistant ("You are AuraMail…" in the system prompt)
  t = t.replace(/\n\s*(AuraMail|AuraAI)\s*\.?\s*$/i, '').trim();
  return t.replace(/\n{3,}/g, '\n\n').trim();
}

/** Extract the first JSON object from model output. */
export function parseJsonLoose<T>(raw: string): T | null {
  const t = raw.replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
  try {
    return JSON.parse(t) as T;
  } catch {
    const start = t.indexOf('{');
    const end = t.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(t.slice(start, end + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}
