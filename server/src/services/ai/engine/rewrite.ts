/** Built-in rewrite actions: improve, shorten, expand, formal, friendly, fix_grammar, continue. */
import type { AIRewriteAction } from '@shared/types';
import { GREETING_RE, SIGNOFF_RE, capitalize, ensureTerminalPunctuation, escapeHtml, htmlToText, splitSentences } from '../text';
import { FILLER_PHRASES, FILLER_SENTENCES, HARSH, TO_FORMAL, TO_FRIENDLY, VERY, WORDY } from './lexicon';
import { scoreSentences } from './analyze';
import { applySuggestions, matchCase, writingCheck } from './writing';
import type { StyleHints, Tone } from './compose';

interface Parts {
  greeting: string | null;
  body: string;
  signoff: string | null;
}

/** Split an email into greeting line, body and trailing sign-off block. */
export function splitEmail(text: string): Parts {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let greeting: string | null = null;
  let startIdx = 0;
  while (startIdx < lines.length && !lines[startIdx].trim()) startIdx++;
  if (startIdx < lines.length && GREETING_RE.test(lines[startIdx].trim())) {
    greeting = lines[startIdx].trim();
    startIdx++;
  }
  let endIdx = lines.length;
  let signoff: string | null = null;
  for (let i = lines.length - 1; i >= Math.max(startIdx, lines.length - 5); i--) {
    if (SIGNOFF_RE.test(lines[i].trim())) {
      signoff = lines.slice(i).join('\n').trim();
      endIdx = i;
      break;
    }
  }
  return { greeting, body: lines.slice(startIdx, endIdx).join('\n').trim(), signoff };
}

function joinEmail(p: Parts): string {
  return [p.greeting, p.body, p.signoff].filter((x) => x && x.trim()).join('\n\n');
}

function applyTable(text: string, table: [RegExp, string][]): string {
  let out = text;
  for (const [re, rep] of table) out = out.replace(re, (...args) => {
    const match = args[0] as string;
    const groups = args.slice(1, -2) as (string | undefined)[];
    const replaced = rep.replace(/\$(\d)/g, (_m, n: string) => groups[Number(n) - 1] ?? '');
    // Table replacements are already correctly cased; only carry over a leading capital (never ALL-CAPS acronyms)
    if (match.length > 1 && match === match.toUpperCase()) return replaced;
    return /^[A-Z]/.test(match) && /^[a-z]/.test(replaced) ? replaced[0].toUpperCase() + replaced.slice(1) : replaced;
  });
  return out;
}

/** "hello priya," → "hello Priya," (greeting at the start of a line) */
function capitalizeGreetingName(text: string): string {
  return text.replace(/(^|\n)((?:hi|hello|hey|dear|hiya|good (?:morning|afternoon|evening))\s+)([a-z][\w'-]*)(?=\s*[,!:]|\s*$)/gim, (_m, pre: string, g: string, n: string) =>
    /^(all|team|everyone|there|guys|folks)$/i.test(n) ? pre + g + n : pre + g + n[0].toUpperCase() + n.slice(1),
  );
}

function capitalizeSentences(text: string): string {
  return capitalizeGreetingName(text)
    .replace(/(^|[.!?]\s+|\n\s*)([a-z])/g, (_m, pre: string, ch: string) => pre + ch.toUpperCase())
    .replace(/\bi\b(?!\.e)/g, 'I');
}

function tidy(text: string): string {
  return text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([,.!?;:])/g, '$1')
    .replace(/(?<=[a-z]{2})([,;])(?=[A-Za-z]{2})/g, '$1 ')
    .replace(/(?<!\.)\.{2}(?!\.)/g, '.')
    .replace(/,\s*\./g, '.')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    .trim();
}

function fixGreetingPunctuation(greeting: string | null): string | null {
  if (!greeting) return greeting;
  return greeting.replace(/[.!]+$/, ',').replace(/([^,:!])$/, '$1,');
}

/* ───────────── Actions ───────────── */

export function fixGrammar(text: string): string {
  const suggestions = writingCheck(text).filter((s) => s.kind === 'spelling' || s.kind === 'grammar' || (s.kind === 'style' && /space/i.test(s.message)));
  let out = applySuggestions(text, suggestions);
  const parts = splitEmail(out);
  parts.body = parts.body
    .split('\n')
    .map((line) => {
      const t = line.trim();
      if (!t || /[:,;]$/.test(t) || /^([-*•]|\d+[.)])\s/.test(t) || t.split(/\s+/).length < 3 || /https?:\/\/\S+$/.test(t)) return line;
      return ensureTerminalPunctuation(line);
    })
    .join('\n');
  parts.greeting = parts.greeting ? capitalize(parts.greeting).replace(/^(\w+(?:\s+(?:morning|afternoon|evening))?\s+)([a-z])/i, (_m, g: string, c: string) => g + c.toUpperCase()) : parts.greeting;
  if (parts.signoff) parts.signoff = parts.signoff.split('\n').map((l) => capitalize(l.trim())).join('\n');
  out = joinEmail(parts);
  return tidy(capitalizeSentences(out));
}

export function shorten(text: string): string {
  const parts = splitEmail(text);
  const paragraphs = parts.body.split(/\n{2,}/);
  const originalWords = parts.body.split(/\s+/).filter(Boolean).length;
  const kept: { p: number; text: string; score: number; idx: number }[] = [];
  let idx = 0;
  paragraphs.forEach((para, p) => {
    for (const s of splitSentences(para)) {
      if (FILLER_SENTENCES.some((re) => re.test(s.trim()))) continue;
      let t = s;
      for (const [re, rep] of FILLER_PHRASES) t = t.replace(re, rep);
      t = capitalize(t.replace(/\s{2,}/g, ' ').trim());
      kept.push({ p, text: t, score: 0, idx: idx++ });
    }
  });
  const scores = scoreSentences(kept.map((k) => k.text));
  kept.forEach((k, i) => (k.score = scores[i].score + (/\?$/.test(k.text) ? 2 : 0) + (/\d/.test(k.text) ? 1 : 0)));
  const target = Math.max(8, Math.round(originalWords * 0.65));
  let words = kept.reduce((a, k) => a + k.text.split(/\s+/).length, 0);
  const removable = kept.slice().sort((a, b) => a.score - b.score);
  const removed = new Set<number>();
  for (const k of removable) {
    if (words <= target || kept.length - removed.size <= 1) break;
    if (/\?$/.test(k.text)) continue;
    removed.add(k.idx);
    words -= k.text.split(/\s+/).length;
  }
  const byPara = new Map<number, string[]>();
  for (const k of kept) {
    if (removed.has(k.idx)) continue;
    byPara.set(k.p, [...(byPara.get(k.p) ?? []), ensureTerminalPunctuation(k.text)]);
  }
  parts.body = [...byPara.values()].map((s) => s.join(' ')).join('\n\n');
  return tidy(joinEmail(parts));
}

export function toTone(text: string, target: 'formal' | 'friendly'): string {
  const parts = splitEmail(text);
  const table = target === 'formal' ? TO_FORMAL : TO_FRIENDLY;
  if (parts.greeting) parts.greeting = applyTable(parts.greeting, table);
  parts.body = applyTable(parts.body, table);
  if (parts.signoff) parts.signoff = applyTable(parts.signoff, table);
  if (target === 'formal') {
    parts.greeting = fixGreetingPunctuation(parts.greeting);
    for (const [re, rep] of HARSH) parts.body = parts.body.replace(re, (m) => matchCase(m, m.replace(new RegExp(re.source, re.flags.replace('g', '')), rep)));
    if (!parts.signoff && parts.greeting) parts.signoff = 'Kind regards,';
  } else {
    if (parts.greeting && !/[!,]$/.test(parts.greeting)) parts.greeting += ',';
    if (!/(!|thanks|cheers)/i.test(parts.body.slice(-120)) && parts.body.length > 0) {
      parts.body = parts.body.replace(/\.\s*$/, '!');
    }
  }
  return tidy(capitalizeSentences(joinEmail(parts)));
}

export function improve(text: string): string {
  let out = text;
  // Apply every writing suggestion (spelling, grammar, tone, clarity, style); repeat for overlaps
  for (let pass = 0; pass < 3; pass++) {
    const suggestions = writingCheck(out);
    if (suggestions.length === 0) break;
    out = applySuggestions(out, suggestions);
  }
  for (const [re, rep] of FILLER_PHRASES.slice(0, 9)) out = out.replace(re, rep);
  return fixGrammar(out);
}

const TERSE: [RegExp, string][] = [
  [/^(ok|okay|k)[.!]?$/i, 'That works for me.'],
  [/^(sounds good|sgtm)[.!]?$/i, 'That sounds good to me.'],
  [/^(thx|thanks|ty)[.!]?$/i, 'Thank you very much for this.'],
  [/^(will do)[.!]?$/i, "I'll take care of it."],
  [/^(noted)[.!]?$/i, "Thanks, I've noted this."],
  [/^(sure)[.!]?$/i, 'Sure, happy to help with that.'],
  [/^(agreed)[.!]?$/i, 'I agree with this approach.'],
  [/^(done)[.!]?$/i, "This is now done — let me know if you need anything else."],
  [/^(got it)[.!]?$/i, "Got it, thanks for letting me know."],
  [/^(no worries)[.!]?$/i, 'No worries at all.'],
  [/^(yes|yep|yeah)[.!]?$/i, 'Yes, that works for me.'],
  [/^(no|nope)[.!]?$/i, "Unfortunately, that won't work for me."],
];

const ABBREV: [RegExp, string][] = [
  [/\basap\b/gi, 'as soon as possible'],
  [/\bfyi\b/gi, 'for your information'],
  [/\bthx\b/gi, 'thanks'],
  [/\bpls\b|\bplz\b/gi, 'please'],
  [/\bbtw\b/gi, 'by the way'],
  [/\bby eod\b/gi, 'by the end of the day'],
  [/\beod\b/gi, 'by the end of the day'],
  [/\beow\b/gi, 'end of the week'],
  [/\bimo\b/gi, 'in my opinion'],
  [/\bw\/o\b/gi, 'without'],
  [/\bw\/\s/gi, 'with '],
  [/\bmsg\b/gi, 'message'],
  [/\binfo\b/gi, 'information'],
];

export function expand(text: string, tone: Tone): string {
  const parts = splitEmail(text);
  let body = applyTable(parts.body, ABBREV);
  body = body
    .split(/\n{2,}/)
    .map((para) =>
      splitSentences(para)
        .map((s) => {
          const t = s.trim();
          for (const [re, rep] of TERSE) if (re.test(t)) return rep;
          return ensureTerminalPunctuation(t.replace(/^will\s+/i, "I'll ").replace(/^(going to|gonna)\s+/i, "I'm going to "));
        })
        .join(' '),
    )
    .join('\n\n');
  const lower = body.toLowerCase();
  const additions: string[] = [];
  if (!/hope (you|this|all)/.test(lower)) {
    body = `${tone === 'formal' ? 'I hope this message finds you well.' : tone === 'friendly' ? 'Hope you’re having a great week!' : 'I hope you’re doing well.'}\n\n${body}`;
  }
  if (/\b(meet|meeting|call|time|schedule|tuesday|monday|wednesday|thursday|friday)\b/.test(lower) && !/let me know if (that|this) time/.test(lower)) {
    additions.push('Please let me know if that timing works for you, or feel free to suggest an alternative.');
  }
  if (/\b(attach|attached|document|file|report|deck|budget)\b/.test(lower) && !/any questions/.test(lower)) {
    additions.push('If anything in the materials needs clarification, I’m happy to walk you through it.');
  }
  if (!/(any questions|anything else|let me know)/.test(lower)) {
    additions.push(tone === 'formal' ? 'Please do not hesitate to contact me should you require any further information.' : 'Let me know if you have any questions or if there’s anything else I can help with.');
  }
  if (additions.length) body = `${body}\n\n${additions.join(' ')}`;
  parts.body = body;
  return tidy(capitalizeSentences(joinEmail(parts)));
}

export function continueText(text: string, tone: Tone, style: StyleHints): string {
  const parts = splitEmail(text);
  let body = parts.body.trimEnd();
  const lastLine = body.split('\n').pop() ?? '';
  if (lastLine && !/[.!?:;,]$/.test(lastLine) && lastLine.split(/\s+/).length >= 3 && !/\b(and|or|but|to|the|a|an|of|for|with|because)$/i.test(lastLine)) {
    body += '.';
  }
  const lower = body.toLowerCase();
  const next: string[] = [];
  if (/\b(meet|meeting|call|catch up|schedule|available|availability|time)\b/.test(lower)) {
    next.push(tone === 'formal' ? 'Please let me know whether this time is convenient for you, or propose an alternative that suits you better.' : 'Let me know if that time works for you, or feel free to suggest another slot.');
  } else if (/\b(attached|attaching|attachment|enclosed)\b/.test(lower)) {
    next.push('Have a look when you get a chance and let me know if anything needs changing.');
  } else if (/\?\s*$/.test(body) || /\b(question|wondering|thoughts)\b/.test(lower)) {
    next.push(tone === 'friendly' ? "I'd love to hear your thoughts when you have a moment!" : 'I’d appreciate your thoughts when you have a moment.');
  } else if (/\b(issue|problem|error|bug|delay|concern)\b/.test(lower)) {
    next.push("I'm happy to jump on a quick call if it would help to talk it through.");
  } else if (/\b(thank|thanks|appreciate)\b/.test(lower)) {
    next.push('I really appreciate your help with this.');
  } else if (/\b(update|progress|status)\b/.test(lower)) {
    next.push("I'll keep you posted as things progress.");
  } else {
    next.push('Let me know if you have any questions.');
  }
  if (!/(let me know|any questions|looking forward|look forward)/.test(lower) && !next.some((n) => /let me know|questions/i.test(n))) {
    next.push(tone === 'formal' ? 'I look forward to hearing from you.' : 'Looking forward to hearing from you.');
  }
  const joiner = /[.!?]$/.test(body) && !/\n$/.test(body) && body.split('\n').pop()!.length < 300 ? ' ' : '\n\n';
  parts.body = body ? `${body}${joiner}${next.join(' ')}` : next.join(' ');
  if (!parts.signoff) {
    const signoff = style.signoff ?? (tone === 'formal' ? 'Kind regards,' : tone === 'friendly' ? 'Cheers,' : 'Best regards,');
    parts.signoff = style.signName ? `${signoff}\n${style.signName}` : signoff;
  }
  return tidy(joinEmail(parts));
}

export function rewriteLocal(text: string, action: AIRewriteAction, tone: Tone, style: StyleHints): string {
  switch (action) {
    case 'fix_grammar':
      return fixGrammar(text);
    case 'shorten':
      return shorten(text);
    case 'formal':
      return toTone(fixGrammar(text), 'formal');
    case 'friendly':
      return toTone(fixGrammar(text), 'friendly');
    case 'expand':
      return expand(fixGrammar(text), tone);
    case 'continue':
      return continueText(text, tone, style);
    case 'improve':
    default:
      return improve(text);
  }
}

/* ───────────── HTML helpers ───────────── */

export function htmlToPlainParagraphs(html: string): string {
  return htmlToText(html.replace(/<br\s*\/?>/gi, '\n'));
}

const BLOCK_TAG = /^<\/?(p|div|br|li|ul|ol|h[1-6]|blockquote|tr|td|th|table|section|article|header|footer|pre)\b/i;

/**
 * Apply a word-level transform to each text node of simple HTML (keeps formatting/links).
 * `atBlockStart` tells the transform whether the node begins a sentence/paragraph.
 */
export function transformHtmlTextNodes(html: string, fn: (s: string, atBlockStart: boolean) => string): string {
  let atStart = true;
  return html
    .split(/(<[^>]+>)/g)
    .map((chunk) => {
      if (chunk.startsWith('<')) {
        if (BLOCK_TAG.test(chunk)) atStart = true;
        return chunk;
      }
      if (!chunk.trim()) return chunk;
      const decoded = chunk.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
      const lead = decoded.match(/^\s*/)?.[0] ?? '';
      const trail = decoded.match(/\s*$/)?.[0] ?? '';
      const out = fn(decoded.trim(), atStart);
      atStart = /[.!?]\s*$/.test(decoded);
      return escapeHtml(lead + out + trail);
    })
    .join('');
}

/** Inline-safe version of fix_grammar / formal / friendly for a single HTML text node. */
export function rewriteInlineNode(text: string, action: AIRewriteAction, atBlockStart: boolean): string {
  let out = text;
  if (action === 'formal' || action === 'friendly') out = applyTable(out, action === 'formal' ? TO_FORMAL : TO_FRIENDLY);
  const suggestions = writingCheck(out).filter(
    (s) => (s.kind === 'spelling' || s.kind === 'grammar' || (s.kind === 'style' && /space/i.test(s.message))) && (atBlockStart || s.start > 0 || !/capital letter/.test(s.message)),
  );
  out = applySuggestions(out, suggestions);
  if (atBlockStart) out = capitalizeGreetingName(out.replace(/^([a-z])/, (c) => c.toUpperCase()));
  return out;
}
