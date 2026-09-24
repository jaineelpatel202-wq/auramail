/**
 * Built-in reply/draft composer. Produces natural, tone-aware email text from a message analysis,
 * the user's learned style, attachment facts and an optional free-text instruction.
 */
import * as chrono from 'chrono-node';
import type { UserSettings } from '@shared/types';
import { capitalize, ensureTerminalPunctuation, formatDay, jaccard, normalizeSpaces, splitSentences } from '../text';
import { analyzeMessage, attachmentFacts, dedupeStrings, flipPerspective, humanWhen, topicOverlap, topSentences, type MessageAnalysis, type QuestionInfo } from './analyze';
import { summarizeMessageLocal } from './summarize';

export type Tone = UserSettings['ai']['tone'];
export type Length = 'short' | 'medium' | 'long';

export interface StyleHints {
  /** e.g. "Hi {name}," */
  greeting?: string;
  /** e.g. "Best regards," */
  signoff?: string;
  /** Name the user signs with, e.g. "Alex" */
  signName?: string;
  formality?: 'casual' | 'neutral' | 'formal';
  avgWords?: number;
  /** Mean words per sentence — short and punchy, or long and subordinate. */
  avgSentenceWords?: number;
}

export interface ComposeInput {
  mode: 'new' | 'reply' | 'replyAll' | 'forward';
  tone: Tone;
  length: Length;
  instruction?: string;
  /**
   * The instruction is the whole reply: do not also answer the questions in the incoming message.
   *
   * Without this a "Thank them" command on "Can you join the review on Thursday at 2pm?" replies with thanks AND
   * an acceptance the user never gave — the engine deciding on their behalf.
   */
  instructionOnly?: boolean;
  currentDraft?: string;
  message?: {
    subject: string;
    fromName: string;
    fromFirst: string;
    fromAddress: string;
    date: number;
    text: string;
    hasAttachments: boolean;
    automated: boolean;
  };
  attachments: { filename: string; text: string }[];
  style: StyleHints;
  userFirstName: string;
  now?: Date;
}

export interface ComposeOutput {
  subject?: string;
  text: string;
  usedAttachments: string[];
}

/* ───────────── Phrase banks ───────────── */

const pick = <T,>(tone: Tone, bank: Record<Tone, T>): T => bank[tone];

export function greetingLine(tone: Tone, style: StyleHints, first: string): string {
  const learned = style.greeting;
  const learnedIsFormal = learned ? /^dear\b/i.test(learned) : false;
  const learnedIsCasual = learned ? /^(hey|hiya|yo)\b/i.test(learned) : false;
  let template: string;
  if (learned && (tone === 'professional' || tone === 'concise' || (tone === 'formal' && learnedIsFormal) || (tone === 'friendly' && !learnedIsFormal))) template = learned;
  else template = pick(tone, { professional: 'Hi {name},', friendly: 'Hi {name}!', formal: 'Dear {name},', concise: 'Hi {name},' });
  if (learnedIsCasual && tone === 'formal') template = 'Dear {name},';
  if (!first) return template.replace(/\s*\{name\}/, '').replace(/^Dear,$/, 'Hello,').replace(/^(Hi|Hey|Hello)!$/, '$1,');
  return template.replace('{name}', first);
}

export function signoffLines(tone: Tone, style: StyleHints, name: string): string {
  let signoff = style.signoff;
  const learnedFormal = signoff ? /regards|sincerely|respectfully/i.test(signoff) : false;
  if (!signoff || (tone === 'formal' && !learnedFormal) || (tone === 'friendly' && /sincerely|respectfully/i.test(signoff))) {
    signoff = pick(tone, { professional: 'Best regards,', friendly: 'Cheers,', formal: 'Kind regards,', concise: 'Thanks,' });
  }
  return name ? `${signoff}\n${name}` : signoff;
}

const CLOSINGS: Record<Tone, string[]> = {
  professional: ['Let me know if you have any questions.', 'Happy to discuss further if helpful.'],
  friendly: ['Let me know if you need anything else!', 'Talk soon!'],
  formal: ['Please do not hesitate to contact me should you require any further information.', 'I look forward to hearing from you.'],
  concise: [],
};

function openingLine(a: MessageAnalysis | null, tone: Tone, input: ComposeInput): string | null {
  if (!a || !input.message) return pick(tone, { professional: 'I hope you are doing well.', friendly: 'Hope you’re doing well!', formal: 'I hope this message finds you well.', concise: '' }) || null;
  const np = a.attachmentPhrase ?? (input.attachments[0] ? input.attachments[0].filename : input.message.hasAttachments ? 'the attachment' : undefined);
  if (a.intents.has('apology') && a.intents.has('reschedule')) return pick(tone, { professional: 'No problem at all, thanks for letting me know.', friendly: 'No worries at all — thanks for the heads-up!', formal: 'Thank you for letting me know; that is no problem at all.', concise: 'No problem, thanks for letting me know.' });
  if (a.intents.has('reschedule')) return pick(tone, { professional: 'Thanks for letting me know.', friendly: 'Thanks for the heads-up!', formal: 'Thank you for letting me know.', concise: 'Noted, thanks.' });
  if (a.intents.has('follow_up')) return pick(tone, { professional: 'Thanks for following up.', friendly: 'Thanks for the nudge!', formal: 'Thank you for following up.', concise: 'Thanks for following up.' });
  if (a.intents.has('invoice')) {
    const inv = a.attachmentPhrase ?? 'the invoice';
    return pick(tone, { professional: `Thanks for sending ${inv}.`, friendly: `Thanks for sending ${inv} over!`, formal: `Thank you for sending ${inv}.`, concise: 'Thanks, received.' });
  }
  if (a.intents.has('attachment') && np) return pick(tone, { professional: `Thanks for sending over ${np}.`, friendly: `Thanks so much for sharing ${np}!`, formal: `Thank you for sending ${np}.`, concise: `Thanks for ${np}.` });
  if (a.intents.has('thanks')) return pick(tone, { professional: 'You’re very welcome.', friendly: 'You’re so welcome!', formal: 'You are most welcome.', concise: 'You’re welcome.' });
  if (a.intents.has('introduction')) return pick(tone, { professional: 'Thanks for the introduction.', friendly: 'Thanks so much for the intro!', formal: 'Thank you for the introduction.', concise: 'Thanks for the intro.' });
  if (a.intents.has('confirmation') && a.questions.length === 0) return pick(tone, { professional: 'Great, thanks for confirming.', friendly: 'Perfect, thanks for confirming!', formal: 'Thank you for confirming.', concise: 'Great, thanks.' });
  if (a.questions.length > 0) return pick(tone, { professional: 'Thanks for your email.', friendly: 'Thanks for reaching out!', formal: 'Thank you for your message.', concise: '' }) || null;
  return pick(tone, { professional: 'Thanks for the update.', friendly: 'Thanks for the update!', formal: 'Thank you for the update.', concise: 'Thanks for the update.' });
}

/* ───────────── Answers ───────────── */

export interface Stance {
  negative: boolean;
  positive: boolean;
  altWhen?: string;
}

function whenCap(text: string) {
  return capitalize(humanWhen(text));
}

function answerQuestion(q: QuestionInfo, tone: Tone, a: MessageAnalysis, stance: Stance, deadline?: string): string[] {
  const later = deadline ? ` ${deadline}` : ' shortly';
  switch (q.kind) {
    case 'availability': {
      if (!q.when) {
        if (stance.altWhen) return [`${capitalize(stance.altWhen)} would work well for me.`];
        return [pick(tone, { professional: "I'm fairly flexible — could you send over a couple of times that suit you?", friendly: "I'm pretty flexible — just send over a few times that work for you!", formal: 'I am fairly flexible; could you kindly propose a few times that suit you?', concise: 'I’m flexible — send me a few times that work.' })];
      }
      const when = whenCap(q.when.text);
      const still = a.intents.has('reschedule') || /\bstill\b/i.test(q.sentence) ? ' still' : '';
      if (stance.negative) {
        const alt = stance.altWhen ? ` Would ${humanWhen(stance.altWhen)} work instead?` : ' Could we find another time?';
        return [
          pick(tone, {
            professional: `Unfortunately, ${humanWhen(q.when.text)} doesn't work for me.${alt}`,
            friendly: `Sorry, ${humanWhen(q.when.text)} doesn't work for me.${alt}`,
            formal: `Unfortunately, I am not available ${humanWhen(q.when.text).replace(/^(\w+day)/i, 'on $1')}.${stance.altWhen ? ` Would ${humanWhen(stance.altWhen)} be convenient instead?` : ' Would it be possible to arrange an alternative time?'}`,
            concise: `${when} doesn't work for me.${alt}`,
          }),
        ];
      }
      const out = [pick(tone, { professional: `${when}${still} works for me.`, friendly: `${when}${still} works great for me!`, formal: `${when} would${still} suit me well.`, concise: `${when}${still} works.` })];
      if (q.purpose && tone !== 'concise') {
        out.push(pick(tone, { professional: `Happy to ${q.purpose} then.`, friendly: `Happy to ${q.purpose} then!`, formal: `I would be glad to ${q.purpose} at that time.`, concise: '' }));
      } else if (q.activity && tone !== 'concise') {
        const act = q.activity.replace(/^(quick|short|brief) /, '');
        out.push(pick(tone, { professional: `Looking forward to the ${act}.`, friendly: `Looking forward to the ${act}!`, formal: `I look forward to the ${act}.`, concise: '' }));
      }
      return out.filter(Boolean);
    }
    case 'confirm':
      if (stance.negative) return [`I need to double-check that ${q.clause} — I'll get back to you${later}.`];
      return [pick(tone, { professional: `I can confirm that ${q.clause}.`, friendly: `Yes — I can confirm that ${q.clause}.`, formal: `I am pleased to confirm that ${q.clause}.`, concise: `Confirmed: ${q.clause}.` })];
    case 'whether':
      return [pick(tone, { professional: `I'll check whether ${q.clause} and get back to you${later}.`, friendly: `Let me check whether ${q.clause} and I'll get back to you${later}!`, formal: `I will confirm whether ${q.clause} and revert to you${later}.`, concise: `I'll confirm whether ${q.clause}${later}.` })];
    case 'send':
      if (stance.negative) return [`Unfortunately I can't share ${q.clause} just yet — I'll let you know as soon as I can.`];
      return [pick(tone, { professional: `I'll send over ${q.clause}${later}.`, friendly: `Sure — I'll send ${q.clause} over${later}!`, formal: `I will send ${q.clause}${later}.`, concise: `Will send ${q.clause}${later}.` })];
    case 'do':
      if (stance.negative) return [`Unfortunately I won't be able to ${q.clause}.`];
      return [pick(tone, { professional: `Sure, I'll ${q.clause}.`, friendly: `Absolutely, I'll ${q.clause}!`, formal: `Certainly, I will ${q.clause}.`, concise: `Will do — I'll ${q.clause}.` })];
    case 'update':
      return [
        pick(tone, {
          professional: q.clause ? `I'm looking into ${q.clause} and will send you an update${later}.` : `I'm on it and will send you an update${later}.`,
          friendly: q.clause ? `I'm working on ${q.clause} and will update you${later}!` : `I'm on it and will update you${later}!`,
          formal: q.clause ? `I am currently reviewing ${q.clause} and will provide an update${later}.` : `I will provide an update${later}.`,
          concise: q.clause ? `Update on ${q.clause} coming${later}.` : `Update coming${later}.`,
        }),
      ];
    case 'shall_we':
      if (stance.negative) return [`I'd rather hold off on that for now.`];
      return [pick(tone, { professional: `Yes, let's ${q.clause}.`, friendly: `Yes, let's ${q.clause}!`, formal: `Yes, I agree we should ${q.clause}.`, concise: `Yes, let's ${q.clause}.` })];
    case 'yes_no': {
      const [aux, subj] = (q.aux ?? '').split(' ');
      if (subj === 'you') {
        if (/get a chance to (review|look at|read|check)/i.test(q.clause)) {
          const obj = q.clause.replace(/^.*?get a chance to\s+/i, '');
          return [stance.negative || !stance.positive ? `Not yet — I'll ${flipPerspective(obj)} and get back to you${later}.` : `Yes, I've had a chance to ${flipPerspective(obj)}.`];
        }
        if (stance.negative) return [`No, I don't think so — I'll follow up with more detail${later}.`];
        const verb = ({ are: "I'm", is: "I'm", was: 'I was', were: 'I was', will: "I'll", would: "I'd", have: "I've", has: "I've", had: 'I had' } as Record<string, string>)[aux] ?? 'I';
        if (aux === 'do' || aux === 'did' || aux === 'does') return [`Yes, I ${flipPerspective(q.clause)}.`];
        return [`Yes, ${verb} ${flipPerspective(q.clause)}.`];
      }
      return [`Regarding your question — "${q.sentence}" — I'll look into it and get back to you${later}.`];
    }
    case 'wh': {
      const topic = q.clause.replace(/^(the|a|an)\s+/i, 'the ').trim();
      if (!topic || topic.split(' ').length > 14) return [`I'll look into your question and get back to you${later}.`];
      return [pick(tone, { professional: `On ${q.aux} ${topic}: I'll confirm the details and get back to you${later}.`, friendly: `Good question on ${q.aux} ${topic} — I'll get back to you${later}!`, formal: `Regarding ${q.aux} ${topic}, I will confirm the details and respond${later}.`, concise: `Re ${q.aux} ${topic}: will confirm${later}.` })];
    }
    default:
      return [`I'll look into this and get back to you${later}.`];
  }
}

/* ───────────── Instruction → sentences ───────────── */

const INSTR_VERBS = '(?:say|tell|ask|mention|suggest|propose|let|thank|apologi[sz]e|confirm|decline|accept|remind|explain|offer|request)\\b';
const INSTR_SPLIT = new RegExp(`(?:[.;\\n]+\\s*|,\\s*(?:and\\s+)?(?=${INSTR_VERBS})|\\s+(?:and|then)\\s+(?=${INSTR_VERBS}))`, 'i');

function thirdToSecond(s: string): string {
  return s
    .replace(/\b(he|she) is\b/gi, 'you are')
    .replace(/\b(he|she)'s\b/gi, "you're")
    .replace(/\b(he|she) has\b/gi, 'you have')
    .replace(/\b(he|she) was\b/gi, 'you were')
    .replace(/\b(he|she) (does|doesn't)\b/gi, (_m, _p, v: string) => (v.toLowerCase() === 'does' ? 'you do' : "you don't"))
    .replace(/\b(he|she)\b/gi, 'you')
    .replace(/\bhis\b/gi, 'your')
    .replace(/\bhim\b/gi, 'you')
    .replace(/\bher\b(?=\s+(?!(?:a|an|the|to|for|and|or|with|by|in|on|at|about|know|that|if|whether)\b)[a-z])/gi, 'your')
    .replace(/\bher\b/gi, 'you');
}

const RECIPIENT = /^(?:him|her|them|everyone|the team|[A-Z][a-z]+)\s+/;

export function stanceFromInstruction(instruction = '', ref: Date): Stance {
  const negative = /\b(decline|say no|can'?t|cannot|not available|unavailable|won'?t|reject|turn (it )?down|no thanks|not interested|unable|doesn'?t work|does not work|busy)\b/i.test(instruction);
  const positive = !negative && /\b(accept|agree|say yes|yes|confirm|sounds good|go ahead|approve|works?)\b/i.test(instruction);
  let altWhen: string | undefined;
  const dates = chrono.parse(instruction, ref, { forwardDate: true });
  const alt = dates.length > 1 ? dates[dates.length - 1] : dates[0];
  if (alt && /\b(suggest|propose|instead|how about|offer|alternative|move|reschedule|rather|prefer)\b/i.test(instruction)) altWhen = humanWhen(alt.text);
  return { negative, positive, altWhen };
}

export function instructionSentences(instruction: string, tone: Tone, ref: Date): { sentences: string[]; recipient?: string } {
  let recipient: string | undefined;
  const sentences: string[] = [];
  const cleaned = instruction
    .trim()
    .replace(/^(please\s+)?(write|draft|compose)\s+(an?\s+)?(email|reply|response|message|note)\s*(to\s+([A-Z][a-z]+)\s*)?(saying|that|about|asking|to)?\s*/i, (...args: unknown[]) => {
      const name = args[6] as string | undefined;
      const how = args[7] as string | undefined;
      if (name) recipient = name;
      return how && /asking/i.test(how) ? 'ask ' : '';
    });
  for (const rawPart of cleaned.split(INSTR_SPLIT)) {
    const part = (rawPart ?? '').trim().replace(/^(and|then|also)\s+/i, '');
    if (!part) continue;
    const nameMatch = part.match(/^(?:ask|tell|email|remind|thank|invite|let|update|ping|message)\s+([A-Z][a-z]+)\b/);
    if (nameMatch && !['I', 'Me'].includes(nameMatch[1])) recipient ??= nameMatch[1];
    let m: RegExpMatchArray | null;
    if ((m = part.match(/^(?:say|mention|explain|reply|respond|write|note|tell\s+(?:him|her|them|everyone|the team|[A-Z][a-z]+)|let\s+(?:him|her|them|everyone|the team|[A-Z][a-z]+)\s+know)\s+(?:that\s+)?(.+)$/i))) {
      sentences.push(ensureTerminalPunctuation(capitalize(thirdToSecond(m[1]))));
    } else if ((m = part.match(/^(?:ask|request)\s+(?:him\s+|her\s+|them\s+|[A-Z][a-z]+\s+)?to\s+(.+)$/i))) {
      sentences.push(pick(tone, { professional: `Could you ${thirdToSecond(m[1])}?`, friendly: `Could you ${thirdToSecond(m[1])}?`, formal: `Would you kindly ${thirdToSecond(m[1])}?`, concise: `Can you ${thirdToSecond(m[1])}?` }));
    } else if ((m = part.match(/^(?:ask|request)\s+(?:him\s+|her\s+|them\s+|[A-Z][a-z]+\s+)?for\s+(.+)$/i))) {
      sentences.push(pick(tone, { professional: `Could you send me ${thirdToSecond(m[1])}?`, friendly: `Could you send over ${thirdToSecond(m[1])}?`, formal: `Would you kindly send me ${thirdToSecond(m[1])}?`, concise: `Can you send ${thirdToSecond(m[1])}?` }));
    } else if ((m = part.match(/^(?:ask|check)\s+(?:him\s+|her\s+|them\s+|[A-Z][a-z]+\s+)?(?:if|whether)\s+(.+)$/i))) {
      sentences.push(`Could you let me know whether ${thirdToSecond(m[1]).replace(/[?.]$/, '')}?`);
    } else if ((m = part.match(/^(?:ask|check)\s+(?:him\s+|her\s+|them\s+|[A-Z][a-z]+\s+)?about\s+(.+)$/i))) {
      sentences.push(`Could you give me an update on ${thirdToSecond(m[1]).replace(/[?.]$/, '')}?`);
    } else if ((m = part.match(/^(?:suggest|propose|offer)\s+(.+)$/i))) {
      const d = chrono.parse(m[1], ref, { forwardDate: true })[0];
      sentences.push(d ? `Would ${humanWhen(m[1].replace(/\s+instead$/i, ''))} work for you instead?` : `How about ${m[1].replace(/[.?]$/, '')}?`);
    } else if ((m = part.match(/^thank\s+(?:him|her|them|everyone|the team|[A-Z][a-z]+)?\s*(?:for\s+(.+))?$/i))) {
      sentences.push(m[1] ? pick(tone, { professional: `Thank you for ${thirdToSecond(m[1])}.`, friendly: `Thanks so much for ${thirdToSecond(m[1])}!`, formal: `Thank you very much for ${thirdToSecond(m[1])}.`, concise: `Thanks for ${thirdToSecond(m[1])}.` }) : 'Thank you.');
    } else if ((m = part.match(/^(?:apologi[sz]e|say sorry)\s*(?:for\s+(.+))?$/i))) {
      sentences.push(m[1] ? pick(tone, { professional: `Apologies for ${thirdToSecond(m[1])}.`, friendly: `Sorry about ${thirdToSecond(m[1])}!`, formal: `Please accept my apologies for ${thirdToSecond(m[1])}.`, concise: `Sorry for ${thirdToSecond(m[1])}.` }) : 'Apologies for any inconvenience.');
    } else if ((m = part.match(/^remind\s+(?:him\s+|her\s+|them\s+|everyone\s+|the team\s+|[A-Z][a-z]+\s+)?(?:about|of)\s+(.+)$/i))) {
      sentences.push(`Just a quick reminder about ${thirdToSecond(m[1])}.`);
    } else if ((m = part.match(/^remind\s+(?:him\s+|her\s+|them\s+|everyone\s+|the team\s+|[A-Z][a-z]+\s+)?(to|that)\s+(.+)$/i))) {
      sentences.push(`Just a friendly reminder ${m[1].toLowerCase()} ${thirdToSecond(m[2])}.`);
    } else if ((m = part.match(/^(?:follow up|check in)\s+(?:on|about|regarding)\s+(.+)$/i))) {
      sentences.push(`I wanted to follow up on ${thirdToSecond(m[1])}.`);
    } else if ((m = part.match(/^invite\s+(?:him\s+|her\s+|them\s+|everyone\s+|the team\s+|[A-Z][a-z]+\s+)?to\s+(.+)$/i))) {
      sentences.push(pick(tone, { professional: `I'd like to invite you to ${m[1]}.`, friendly: `I'd love for you to join ${m[1]}!`, formal: `I would like to invite you to ${m[1]}.`, concise: `You're invited to ${m[1]}.` }));
    } else if ((m = part.match(/^introduce\s+(?:myself|me)\b(.*)$/i))) {
      sentences.push(`I wanted to briefly introduce myself${m[1] ? m[1].replace(/^\s*(as|—|-)\s*/, ' — ') : ''}.`);
    } else if (/^(decline|say no|reject|turn (it )?down)\b/i.test(part)) {
      const what = part.replace(/^(decline|say no( to)?|reject|turn (it )?down)\s*/i, '');
      sentences.push(pick(tone, { professional: `Unfortunately, I won't be able to ${what ? `take on ${what}` : 'make it'} this time.`, friendly: `Sadly I won't be able to ${what ? `do ${what}` : 'make it'} this time.`, formal: `Regrettably, I will be unable to ${what ? `accept ${what}` : 'attend'} on this occasion.`, concise: `I'll have to pass${what ? ` on ${what}` : ''} this time.` }));
    } else if (/^(accept|agree|say yes|confirm)\b/i.test(part)) {
      const what = part.replace(/^(accept|agree( to)?|say yes( to)?|confirm)\s*/i, '');
      if (what) sentences.push(`I'm happy to confirm ${thirdToSecond(what)}.`);
    } else {
      const firstWord = part.split(/\s+/)[0].toLowerCase();
      if (/^(send|share|review|finali[sz]e|update|schedule|book|sign|pay|submit|complete|prepare|check|call|approve|provide|forward|arrange|draft|follow|look|set|add|fix|bring|order|renew|upload|investigate|contact|loop|plan)$/.test(firstWord)) {
        sentences.push(`I'll ${thirdToSecond(part).replace(/[.!]$/, '')}.`);
      } else {
        sentences.push(ensureTerminalPunctuation(capitalize(thirdToSecond(part.replace(RECIPIENT, (x) => (/^(him|her|them)\s/i.test(x) ? '' : x))))));
      }
    }
  }
  return { sentences: sentences.filter(Boolean), recipient };
}

export function subjectFromInstruction(instruction: string, ref: Date): string {
  let s = instruction.trim().split(INSTR_SPLIT)[0] ?? instruction.trim();
  const lead = s.match(/^(?:please\s+)?(?:write|draft|compose|send)?\s*(?:an?\s+)?(?:email|note|message)?\s*(?:to\s+[A-Z][a-z]+\s*)?(?:saying|about|asking|that)?\s*/i);
  if (lead) s = s.slice(lead[0].length);
  const verb = s.match(/^(ask|tell|remind|invite|thank|follow up|check in|introduce|request|apologi[sz]e|confirm|decline|let)\b/i)?.[1]?.toLowerCase();
  s = s
    .replace(/^(ask|tell|remind|invite|thank|follow up|check in|introduce|request|apologi[sz]e|confirm|decline|let)\s+/i, '')
    .replace(/^(him|her|them|everyone|the team|[A-Z][a-z]+)\s+/, '')
    .replace(/^(know|to|for|about|on|that|if|whether|of|regarding)\s+/i, '');
  for (const d of chrono.parse(s, ref)) s = s.replace(d.text, '');
  s = s
    .replace(/\b(asap|soon|please|today|tomorrow)\b/gi, '')
    .replace(/^(the|a|an|my|our|your|some)\s+/i, '')
    .replace(/\s+(is|are|was|were)\s+(attached|below|enclosed|ready|done|here)\b.*$/i, '')
    .replace(/\s+(by|on|at|before|until|for)\s*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/[.!?,;:]+$/, '')
    .trim();
  const topic = capitalize(s.split(/\s+/).slice(0, 7).join(' '));
  switch (verb) {
    case 'remind':
      return topic ? `Reminder: ${topic}` : 'Quick reminder';
    case 'invite':
      return topic ? `Invitation: ${topic}` : 'Invitation';
    case 'thank':
      return topic ? `Thank you — ${topic}` : 'Thank you';
    case 'follow up':
    case 'check in':
      return topic ? `Following up: ${topic}` : 'Following up';
    case 'introduce':
      return topic ? `Introduction: ${topic}` : 'Introduction';
    case 'apologize':
    case 'apologise':
      return 'Apologies';
    default:
      return topic || 'Quick note';
  }
}

/* ───────────── Draft ───────────── */

export function composeDraft(input: ComposeInput): ComposeOutput {
  const tone = input.tone;
  const now = input.now ?? new Date();
  const msg = input.message;
  const ref = msg ? new Date(msg.date) : now;
  const stance = stanceFromInstruction(input.instruction, ref);
  const name = input.style.signName || input.userFirstName;
  const usedAttachments: string[] = [];

  /* ── forward ── */
  if (input.mode === 'forward' && msg) {
    const narrated = summarizeMessageLocal({ ...msg, isOutgoing: false, attachments: input.attachments }).summary;
    const summary = /\bwrote:/.test(narrated) ? topSentences(splitSentences(msg.text), 2).join(' ') : narrated;
    const instr = input.instruction ? instructionSentences(input.instruction, tone, ref) : null;
    const lines = [instr?.recipient ? greetingLine(tone, input.style, instr.recipient) : pick(tone, { professional: 'Hi,', friendly: 'Hi!', formal: 'Hello,', concise: 'Hi,' })];
    lines.push(`Forwarding "${msg.subject}" from ${msg.fromName || msg.fromAddress} (${formatDay(msg.date)}).${summary ? ` In short: ${summary}` : ''}`);
    if (instr) lines.push(instr.sentences.join(' '));
    else lines.push(pick(tone, { professional: 'Sharing for visibility — let me know your thoughts.', friendly: 'Thought you’d want to see this — let me know what you think!', formal: 'I am forwarding this for your information; please let me know your thoughts.', concise: 'FYI.' }));
    lines.push(signoffLines(tone, input.style, name));
    return { text: lines.filter(Boolean).join('\n\n'), usedAttachments };
  }

  /* ── new message ── */
  if (input.mode === 'new' || !msg) {
    const instr = input.instruction ? instructionSentences(input.instruction, tone, now) : { sentences: [] as string[], recipient: undefined };
    const parts: string[] = [greetingLine(tone, input.style, instr.recipient ?? '')];
    const opener = pick(tone, { professional: 'I hope you’re doing well.', friendly: 'Hope you’re doing well!', formal: 'I hope this message finds you well.', concise: '' });
    const body = [opener, ...instr.sentences].filter(Boolean);
    const facts = input.attachments.map((f) => attachmentFacts(f.filename, f.text)).filter((f): f is NonNullable<typeof f> => !!f);
    if (facts.length) {
      body.push(facts.map((f) => f.sentences[0]?.replace(/^I've (gone through|checked|read through) /, "I've attached ").replace(/^From ([^:]+): /, "I've attached $1: ") ?? '').join(' '));
      usedAttachments.push(...facts.map((f) => f.filename));
    }
    if (input.currentDraft?.trim()) body.unshift(input.currentDraft.trim());
    parts.push(body.join(' '));
    if (input.length !== 'short' && tone !== 'concise') parts.push(CLOSINGS[tone][0]);
    parts.push(signoffLines(tone, input.style, name));
    return {
      subject: input.instruction ? subjectFromInstruction(input.instruction, now) : undefined,
      text: parts.filter(Boolean).join('\n\n'),
      usedAttachments,
    };
  }

  /* ── reply ── */
  const a = analyzeMessage(msg.text, ref, { hasAttachments: msg.hasAttachments, automated: msg.automated });
  const deadlineFor = (sentence: string) => {
    const d = a.dates.find((x) => x.sentence === sentence && /\b(by|before|until|no later than|for)\s*$/i.test(sentence.slice(Math.max(0, x.index - 14), x.index)));
    return d ? `by ${humanWhen(d.text)}` : undefined;
  };

  const opening = openingLine(a, tone, input);
  // Instruction first — it's what the user explicitly wants to say
  const instr = input.instruction ? instructionSentences(input.instruction, tone, ref).sentences : [];

  // Attachment facts (from the incoming message's attachments or the user's uploads)
  const factSentences: string[] = [];
  for (const f of input.attachments) {
    const facts = attachmentFacts(f.filename, f.text);
    if (facts && facts.sentences.length) {
      factSentences.push(...facts.sentences);
      usedAttachments.push(f.filename);
    }
  }

  const answers: string[] = [];
  for (const q of input.instructionOnly ? [] : a.questions) {
    const otherDated = a.sentences.find((s) => s !== q.sentence && a.dates.some((d) => d.sentence === s));
    for (const s of answerQuestion(q, tone, a, stance, deadlineFor(q.sentence) ?? (otherDated ? deadlineFor(otherDated) : undefined))) {
      if (!instr.some((i) => jaccard(i, s) > 0.5 || topicOverlap(i, q.sentence) >= 2)) answers.push(s);
    }
  }
  // Sender deadlines ("We would like to sign by Friday.") → reassure
  for (const s of a.sentences) {
    const m = s.match(/^(?:we|i)\s+(?:would like|'d like|want|need|plan|hope|intend|aim|are hoping|expect)\s+to\s+(.+?\b(?:by|before|until|no later than)\b.+?)[.!]?$/i);
    if (m && !stance.negative && a.dates.some((d) => d.sentence === s)) {
      const x = flipPerspective(m[1]);
      answers.push(pick(tone, { professional: `Noted that you'd like to ${x} — I'll make sure everything is ready in time.`, friendly: `${capitalize(x)} sounds good — I'll make sure everything's ready!`, formal: `I note that you would like to ${x}; I will ensure everything is in place in good time.`, concise: `${capitalize(x)} works.` }));
    }
  }
  if (a.forUser && !stance.negative) {
    answers.push(pick(tone, { professional: `I'll ${a.forUser}.`, friendly: `I'll ${a.forUser}!`, formal: `I will ${a.forUser}.`, concise: `Will ${a.forUser}.` }));
  }
  const commitments = a.requests.filter((r) => !a.forUser || jaccard(r, a.forUser) < 0.5);
  if (commitments.length && !stance.negative) {
    const joined = commitments.length === 1 ? commitments[0] : `${commitments.slice(0, -1).join(', ')} and ${commitments[commitments.length - 1]}`;
    const j = joined.replace(/[.!]$/, '');
    answers.push(pick(tone, { professional: `I'll ${j}.`, friendly: `On it — I'll ${j}.`, formal: `I will ${j}.`, concise: `Will ${j}.` }));
  }
  if (a.confirmedWhen && !a.questions.some((q) => q.kind === 'availability') && !stance.negative) {
    const when = humanWhen(a.confirmedWhen.text);
    const on = /^\w+day\b/i.test(when) ? 'on ' : '';
    answers.push(pick(tone, { professional: `See you ${on}${when}.`, friendly: `See you ${on}${when}!`, formal: `I look forward to meeting ${on}${when}.`, concise: `See you ${when}.` }));
  }
  if (a.intents.has('invoice') && !a.questions.length && !stance.negative) {
    const due = a.dates.find((d) => /\b(due|payment|pay)\b/i.test(d.sentence));
    const by = due ? ` by ${humanWhen(due.text)}` : '';
    answers.push(pick(tone, { professional: `I'll make sure it's paid${by || ' on time'}.`, friendly: `I'll get it paid${by || ' on time'}!`, formal: `I will arrange payment${by || ' within the stated terms'}.`, concise: `Will pay${by}.` }));
  }
  if (answers.length === 0 && instr.length === 0 && factSentences.length === 0) {
    answers.push(
      stance.negative
        ? pick(tone, { professional: "Unfortunately, that won't work for me.", friendly: "Sadly that won't work for me.", formal: 'Unfortunately, I am unable to proceed with this.', concise: "That won't work for me." })
        : pick(tone, { professional: 'Noted — I’ll take a look and follow up if anything else is needed.', friendly: 'Sounds good — I’ll take a look and shout if I need anything!', formal: 'I have noted this and will follow up should anything further be required.', concise: 'Noted, thanks.' }),
    );
  }

  const core = dedupeStrings([...instr, ...answers]);
  const paragraphs: string[][] = [];
  if (input.length === 'short') {
    paragraphs.push([...(opening && tone !== 'concise' ? [opening] : []), ...factSentences.slice(0, 1), ...core.slice(0, 2)]);
  } else {
    const firstPara = [opening, ...factSentences].filter((s): s is string => !!s);
    if (firstPara.length) paragraphs.push(firstPara);
    if (core.length > 3) {
      paragraphs.push(core.slice(0, Math.ceil(core.length / 2)));
      paragraphs.push(core.slice(Math.ceil(core.length / 2)));
    } else if (core.length) paragraphs.push(core);
    if (input.length === 'long') {
      const recap = a.questions.length + a.requests.length > 1 ? pick(tone, { professional: 'I’ll keep you posted on each of the points above.', friendly: 'I’ll keep you posted on all of the above!', formal: 'I will keep you informed on each of the matters above.', concise: '' }) : '';
      const extra = [recap, ...CLOSINGS[tone]].filter(Boolean);
      if (extra.length) paragraphs.push(extra);
    } else if (tone !== 'concise' && (a.questions.length > 1 || factSentences.length > 0)) {
      paragraphs.push([CLOSINGS[tone][0]]);
    }
  }

  let bodyText = paragraphs
    .map((p) => normalizeSpaces(p.join(' ')))
    .filter(Boolean)
    .join('\n\n');

  if (input.currentDraft?.trim()) {
    const draft = input.currentDraft.trim();
    const missing = core.filter((s) => !splitSentences(draft).some((d) => jaccard(d, s) > 0.45));
    bodyText = [draft.replace(/\n{2,}(best|kind regards|regards|thanks|cheers|sincerely)[\s\S]*$/i, ''), missing.join(' ')].filter(Boolean).join('\n\n');
  }

  const startsWithGreeting = !!input.currentDraft && /^(hi|hello|hey|dear)\b/i.test(input.currentDraft.trim());
  const text = [startsWithGreeting ? '' : greetingLine(tone, input.style, msg.fromFirst), bodyText, signoffLines(tone, input.style, name)].filter(Boolean).join('\n\n');
  return { text, usedAttachments };
}

/* ───────────── Quick replies ───────────── */

export interface QuickReply {
  label: string;
  body: string;
}

export function quickReplies(input: ComposeInput): QuickReply[] {
  const msg = input.message;
  if (!msg) return [];
  const tone = input.tone;
  const a = analyzeMessage(msg.text, new Date(msg.date), { hasAttachments: msg.hasAttachments, automated: msg.automated });
  const out: QuickReply[] = [];
  const avail = a.questions.find((q) => q.kind === 'availability' && q.when);
  if (avail?.when) {
    const when = humanWhen(avail.when.text);
    out.push({ label: `${capitalize(when)} works`, body: `${capitalize(when)} works for me — see you then.` });
    out.push({ label: 'Suggest another time', body: `Unfortunately ${when} doesn't work for me. Could we find another time?` });
  } else if (a.confirmedWhen) {
    const when = humanWhen(a.confirmedWhen.text);
    out.push({ label: 'See you then', body: `Great, see you ${/^\w+day\b/i.test(when) ? 'on ' : ''}${when}.` });
  }
  if (a.intents.has('invoice')) {
    const due = a.dates.find((d) => /\b(due|payment)\b/i.test(d.sentence));
    out.push({ label: 'Will pay on time', body: `Thanks — received. I'll arrange payment${due ? ` by ${humanWhen(due.text)}` : ''}.` });
  }
  if (a.intents.has('attachment') || msg.hasAttachments) {
    const np = a.attachmentPhrase ?? input.attachments[0]?.filename ?? 'the attachment';
    out.push({ label: 'Thanks, will review', body: `Thanks for sending ${np} — I'll review it and get back to you.` });
  }
  const confirm = a.questions.find((q) => q.kind === 'confirm' || q.kind === 'whether');
  if (confirm) out.push({ label: 'Will confirm shortly', body: `Thanks for the questions — I'll confirm ${confirm.kind === 'whether' ? `whether ${confirm.clause}` : `that ${confirm.clause}`} shortly.` });
  const send = a.questions.find((q) => q.kind === 'send' || q.kind === 'do');
  if (send) out.push({ label: send.kind === 'send' ? 'Will send it' : 'Will do', body: send.kind === 'send' ? `Sure — I'll send over ${send.clause} shortly.` : `Sure, I'll ${send.clause}.` });
  if (a.requests.length) out.push({ label: 'On it', body: `Will do — I'll ${a.requests[0].replace(/[.!]$/, '')}.` });
  if (a.intents.has('follow_up')) out.push({ label: 'Update coming', body: "Thanks for following up — I'll send you an update shortly." });
  if (a.intents.has('reschedule')) out.push({ label: 'No problem', body: 'No problem at all — thanks for letting me know.' });
  if (avail && out.length < 3) out.push({ label: 'Let me check', body: 'Thanks — let me check my calendar and get back to you shortly.' });
  if (a.questions.some((q) => q.kind !== 'availability') && out.length < 3) {
    const topic = a.questions[0].kind === 'wh' ? a.questions[0].clause : '';
    out.push({ label: 'Ask for details', body: `Thanks for reaching out. Could you share a bit more detail${topic ? ` on ${topic}` : ''} so I can give you an accurate answer?` });
  }
  if (out.length < 3) out.push({ label: 'Thanks!', body: a.intents.has('automated') ? 'Thanks for the update.' : 'Thanks for letting me know!' });
  if (out.length < 3) out.push({ label: 'Sounds good', body: 'Sounds good, thanks!' });
  if (out.length < 3) out.push({ label: 'Will get back to you', body: "Thanks — I'll take a look and get back to you shortly." });

  const name = input.style.signName || input.userFirstName;
  return out.slice(0, 3).map((r) => ({
    label: r.label.length > 32 ? r.label.slice(0, 31) + '…' : r.label,
    body: [greetingLine(tone === 'formal' ? 'formal' : 'professional', input.style, msg.fromFirst), r.body, signoffLines(tone, input.style, name)].join('\n\n'),
  }));
}
