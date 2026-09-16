/**
 * Writing check: spelling, grammar, clarity, tone and style suggestions with exact [start, end) offsets
 * (UTF-16 code units, same as JavaScript string indices) into the submitted text.
 */
import type { WritingSuggestion } from '@shared/types';
import { A_EXCEPTIONS, ACRONYMS, AN_EXCEPTIONS, GRAMMAR_FIXES, HARSH, MISSPELLINGS, VERY, WORDY } from './lexicon';

type Kind = WritingSuggestion['kind'];
const PRIORITY: Record<Kind, number> = { spelling: 5, grammar: 4, tone: 3, clarity: 2, style: 1 };

interface Range {
  start: number;
  end: number;
}

export function matchCase(original: string, replacement: string): string {
  if (!replacement) return replacement;
  if (original.length > 1 && original === original.toUpperCase() && /[A-Z]/.test(original)) return replacement.toUpperCase();
  if (/^[A-Z]/.test(original) && /^[a-z]/.test(replacement)) return replacement[0].toUpperCase() + replacement.slice(1);
  return replacement;
}

function protectedRanges(text: string): Range[] {
  const ranges: Range[] = [];
  const add = (re: RegExp) => {
    for (const m of text.matchAll(re)) ranges.push({ start: m.index!, end: m.index! + m[0].length });
  };
  add(/\b(?:https?:\/\/|www\.)[^\s<>"]+/gi);
  add(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g);
  add(/^>.*$/gm);
  add(/`[^`\n]+`/g);
  return ranges;
}

const overlaps = (a: Range, b: Range) => a.start < b.end && b.start < a.end;

export function writingCheck(text: string): WritingSuggestion[] {
  const found: WritingSuggestion[] = [];
  const protectedR = protectedRanges(text);
  const push = (kind: Kind, start: number, end: number, replacement: string, message: string) => {
    const original = text.slice(start, end);
    if (original === replacement) return;
    if (protectedR.some((r) => overlaps(r, { start, end }))) return;
    found.push({ id: `${kind}-${start}-${end}`, kind, message, original, replacement, start, end });
  };

  // Spelling
  for (const m of text.matchAll(/(?<![\w'’@./-])[A-Za-z]+(?:['’][A-Za-z]+)?(?![\w'’@-])/g)) {
    const word = m[0];
    const lower = word.toLowerCase();
    const fix = MISSPELLINGS[lower];
    if (!fix) continue;
    if (['im', 'ive', 'wont', 'cant', 'id', 'ill', 'well', 'hell', 'shell', 'were'].includes(lower) && word !== lower) continue;
    if (lower === 'wont' && /\b(as is|as was)\s+$/i.test(text.slice(Math.max(0, m.index! - 8), m.index!))) continue;
    push('spelling', m.index!, m.index! + word.length, /^[A-Z]/.test(fix) || fix.startsWith("I'") ? fix : matchCase(word, fix), `Possible spelling mistake: "${word}" → "${fix}".`);
  }

  // Grammar patterns
  for (const [re, rep, msg] of GRAMMAR_FIXES) {
    const single = new RegExp(re.source, re.flags.replace('g', ''));
    for (const m of text.matchAll(re)) {
      const start = m.index!;
      if (rep === 'I' && /^i\.e/i.test(text.slice(start, start + 3))) continue;
      const original = m[0];
      const replacement = matchCase(original, original.replace(single, rep));
      push('grammar', start, start + original.length, replacement, msg.replace(/\$1/g, m[1] ?? ''));
    }
  }

  // a / an
  for (const m of text.matchAll(/\b(a|an|A|An|AN)\s+([A-Za-z][\w-]*)/g)) {
    const article = m[1];
    const next = m[2];
    const start = m.index!;
    const isAcronym = /^[A-Z]{2,}/.test(next);
    let wantAn: boolean;
    if (isAcronym) wantAn = /^[AEFHILMNORSX]/.test(next) && !/^(US|UN|EU|UK|URL|UX|UI)/.test(next);
    else if (/^[aeiou]/i.test(next)) wantAn = !A_EXCEPTIONS.test(next);
    else wantAn = AN_EXCEPTIONS.test(next);
    if (/^[a-z]$/i.test(next)) continue; // "a b c" lists / variable names
    const isAn = article.toLowerCase() === 'an';
    if (wantAn === isAn) continue;
    const fixed = matchCase(article, wantAn ? 'an' : 'a');
    push('grammar', start, start + article.length, fixed, `Use "${fixed.toLowerCase()}" before "${next}".`);
  }

  // Repeated words
  for (const m of text.matchAll(/\b([A-Za-z]+)(\s+)\1\b/gi)) {
    const w = m[1].toLowerCase();
    if (['that', 'had', 'bye', 'no', 'yes', 'very', 'so', 'ha', 'la', 'knock', 'tut', 'hey', 'go', 'really', 'many', 'more'].includes(w)) continue;
    const start = m.index! + m[1].length;
    push('grammar', start, start + m[2].length + m[1].length, '', `Repeated word: "${m[1]}".`);
  }

  // Sentence starting with a lowercase letter
  for (const m of text.matchAll(/(^|[.!?]\s+|\n\s*\n\s*|[,:]\s*\n\s*)([a-z][a-z']*)\b/g)) {
    const word = m[2];
    const start = m.index! + m[1].length;
    const before = text.slice(Math.max(0, start - 6), start);
    if (/\b(e\.g|i\.e|etc|vs|approx|cf)\.\s*$/i.test(before)) continue;
    if (/[.]\s+$/.test(m[1]) && /\d\.\s+$/.test(text.slice(Math.max(0, start - 4), start))) continue;
    if (/^(iphone|ipad|imac|ios|ebay|macos|npm|http|https|www)$/i.test(word)) continue;
    if (m[1] === '' && start !== 0) continue;
    push('grammar', start, start + word.length, word[0].toUpperCase() + word.slice(1), 'Start the sentence with a capital letter.');
  }

  // Weekdays / months are capitalised
  for (const m of text.matchAll(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|april|june|july|august|september|october|november|december)\b/g)) {
    push('grammar', m.index!, m.index! + m[0].length, m[0][0].toUpperCase() + m[0].slice(1), 'Days and months are capitalized.');
  }

  // Missing space after comma/semicolon
  for (const m of text.matchAll(/([a-z]{2,})([,;])([A-Za-z]{2,})/g)) {
    const start = m.index! + m[1].length;
    push('style', start, start + 1, m[2] + ' ', `Add a space after "${m[2]}".`);
  }
  // Space before punctuation
  for (const m of text.matchAll(/(\w)([ \t]+)([,.!?;:])(?=\s|$)/g)) {
    const start = m.index! + 1;
    if (m[3] === ':' && /\)/.test(text.slice(start + m[2].length + 1, start + m[2].length + 2))) continue;
    push('style', start, start + m[2].length, '', `Remove the space before "${m[3]}".`);
  }
  // Double spaces between words
  for (const m of text.matchAll(/(\S)( {2,})(?=\S)/g)) {
    const start = m.index! + 1;
    push('style', start, start + m[2].length, ' ', 'Extra space between words.');
  }

  // Clarity (wordy phrases)
  for (const [re, rep, msg] of WORDY) {
    const single = new RegExp(re.source, re.flags.replace('g', ''));
    for (const m of text.matchAll(re)) {
      let replacement = m[0].replace(single, rep);
      let end = m.index! + m[0].length;
      if (!replacement) {
        // removing a phrase: swallow the following space and re-capitalise the next word
        const after = text.slice(end).match(/^\s+(\w)/);
        if (after) {
          end += after[0].length - 1;
          const atSentenceStart = m.index === 0 || /[.!?]\s*$/.test(text.slice(0, m.index));
          if (atSentenceStart) {
            replacement = '';
            push('clarity', m.index!, end + 1, after[1].toUpperCase(), msg);
            continue;
          }
        }
      }
      push('clarity', m.index!, end, matchCase(m[0], replacement), msg);
    }
  }

  // Passive voice (simple, safely reversible forms)
  const passive = /\b((?:[Tt]he|[Aa]n?|[Tt]his|[Tt]hat|[Oo]ur|[Yy]our|[Mm]y|[Tt]heir)\s+[a-z][\w-]*(?:\s+[a-z][\w-]*)?)\s+(was|were|has been|have been)\s+([a-z]+ed)\s+by\s+((?:the|a|an|our|your|my|their)\s+[a-z][\w-]*(?:\s+[a-z][\w-]*)?|[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)(?=[\s.,;!?]|$)/g;
  for (const m of text.matchAll(passive)) {
    const [whole, subject, aux, participle, agent] = m;
    const atStart = m.index === 0 || /[.!?]\s+$|\n\s*$/.test(text.slice(0, m.index));
    const agentText = atStart ? agent[0].toUpperCase() + agent.slice(1) : agent;
    const subjectText = /^[A-Z][a-z]+$/.test(subject.split(' ')[0]) && subject.split(' ')[0].toLowerCase() !== subject.split(' ')[0].toLowerCase() ? subject : subject[0].toLowerCase() + subject.slice(1);
    const verb = aux.startsWith('has') || aux.startsWith('have') ? `${/^(the|a|an|our|your|my|their)\s/i.test(agent) && !/s$/.test(agent) ? 'has' : 'have'} ${participle}` : participle;
    push('style', m.index!, m.index! + whole.length, `${agentText} ${verb} ${subjectText}`, 'Passive voice — the active form is usually clearer.');
  }

  // Tone: harsh phrasing
  for (const [re, rep, msg] of HARSH) {
    const single = new RegExp(re.source, re.flags.replace('g', ''));
    for (const m of text.matchAll(re)) {
      const replacement = matchCase(m[0], m[0].replace(single, rep));
      let end = m.index! + m[0].length;
      if (!replacement && text[end] === ' ') end++;
      push('tone', m.index!, end, replacement, msg);
    }
  }
  // Tone: shouting
  for (const m of text.matchAll(/\b[A-Z][A-Z']{1,}(?:\s+[A-Z][A-Z']{1,})*\b/g)) {
    const words = m[0].split(/\s+/);
    const nonAcronym = words.filter((w) => !ACRONYMS.has(w.replace(/'S$/, '')) && w.length >= 3);
    if (nonAcronym.length === 0) continue;
    if (words.length === 1 && m[0].length < 4) continue;
    const atStart = m.index === 0 || /[.!?]\s+$|\n\s*$/.test(text.slice(0, m.index));
    const lower = words.map((w) => (ACRONYMS.has(w) ? w : w.toLowerCase())).join(' ');
    push('tone', m.index!, m.index! + m[0].length, atStart ? lower[0].toUpperCase() + lower.slice(1) : lower, 'All caps can read as shouting.');
  }
  // Tone: excessive punctuation
  for (const m of text.matchAll(/([!?])[!?]{1,}/g)) {
    push('tone', m.index!, m.index! + m[0].length, m[0].includes('?') ? '?' : '!', 'Repeated punctuation can feel emphatic or impatient.');
  }

  // Style: very + adjective
  for (const m of text.matchAll(/\b(very)\s+([a-z]+)\b/gi)) {
    const better = VERY[m[2].toLowerCase()];
    if (!better) continue;
    push('style', m.index!, m.index! + m[0].length, matchCase(m[1], better), `"${m[0]}" → a stronger word: "${better}".`);
  }

  // Resolve overlaps: higher priority first, then earlier/longer
  found.sort((a, b) => PRIORITY[b.kind] - PRIORITY[a.kind] || a.start - b.start || b.end - b.start - (a.end - a.start));
  const accepted: WritingSuggestion[] = [];
  for (const s of found) {
    if (accepted.some((x) => overlaps(x, s) || (x.start === s.start && x.end === s.end))) continue;
    accepted.push(s);
  }
  return accepted.sort((a, b) => a.start - b.start).slice(0, 200);
}

/** Apply suggestions (non-overlapping) to text. */
export function applySuggestions(text: string, suggestions: WritingSuggestion[], kinds?: Kind[]): string {
  let out = text;
  const list = suggestions.filter((s) => !kinds || kinds.includes(s.kind)).sort((a, b) => b.start - a.start);
  for (const s of list) out = out.slice(0, s.start) + s.replacement + out.slice(s.end);
  return out;
}
