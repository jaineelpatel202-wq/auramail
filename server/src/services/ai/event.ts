/**
 * Calendar event detection.
 *
 * `detectEvent` is heuristic only (chrono-node + keyword scoring) because notifications run it over every new-mail
 * batch: it must stay fast and never call a model. It deliberately errs towards silence — a date in an email is not
 * an appointment, and a newsletter saying "sale ends Friday" is not something to put in a calendar. On top of that,
 * `extractCalendarEventImpl` (the path the mail UI uses) asks the AI to confirm a genuine meeting or appointment
 * before the suggestion is offered, whenever a model is available.
 */
import * as chrono from 'chrono-node';
import { isValidTimeZone, zonedToUtc } from '../calendar/ics';
import { readTimeZone } from '../settings';
import type { CalendarEventDraft } from '@shared/types';
import { getMessageRow, decodeMeta, normalizeSubject, type StoredBody } from '../store';
import { tryDecryptJson } from '../../crypto/cipher';
import { bodyText, capitalize, capText, splitSentences, stripGreetingAndSignoff, stripQuotedAndSignature } from './text';
import { topSentences } from './engine/analyze';
import { sha } from './context';
import { isNoReplyAddress } from './text';
import { cached } from './cache';
import { resolveProvider, runAI } from './providers';
import { parseJsonLoose, SYSTEM_BASE } from './prompts';

const EVENT_WORDS = /\b(meet|meeting|call|chat|catch[- ]?up|sync|stand-?up|lunch|dinner|breakfast|coffee|drinks|appointment|interview|webinar|workshop|demo|kick-?off|review|presentation|conference|session|event|party|celebration|flight|departs?|departure|boarding|check-?in|reservation|booking|train|concert|class|training|onboarding|walk ?through|visit|deadline|due|expires?|renewal)\b/i;
const DEADLINE_WORDS = /\b(due|deadline|expires?|no later than|payment|renewal|submit by|sign by)\b/i;
const NEGATIVE_CONTEXT = /\b(sent|received|posted|published|ago|last (week|month|year)|yesterday|was held|took place|since)\b/i;
const DURATION = /\bfor\s+(?:about\s+|around\s+)?(an?|one|two|three|half an?|\d+(?:\.\d+)?)\s*(-\s*)?(minutes?|mins?|hours?|hrs?|h)\b|\((\d+)\s*(min|mins|minutes|h|hr|hours)\)|\b(\d+)[- ](minute|min|hour)\b/i;
const WORD_NUM: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, 'half a': 0.5, 'half an': 0.5 };

function durationMinutes(text: string): number | null {
  const m = text.match(DURATION);
  if (!m) return null;
  if (m[1]) {
    const n = WORD_NUM[m[1].toLowerCase()] ?? Number(m[1]);
    const unit = m[3].toLowerCase();
    return Math.round(unit.startsWith('h') ? n * 60 : n);
  }
  if (m[4]) return Math.round(/^h/i.test(m[5]) ? Number(m[4]) * 60 : Number(m[4]));
  if (m[6]) return /^h/i.test(m[7]) ? Number(m[6]) * 60 : Number(m[6]);
  return null;
}

const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec';
const NOT_PLACE = new RegExp(`^(${MONTHS}|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|Noon|Midnight|Least|Most|All|Your|My|Our|The End|This|That|Which|Some|Any|Least|Once|First|Last|Next|Home|Work|Night|Lunch|Dinner)\\b`, 'i');

function findLocation(text: string): string | undefined {
  const url = text.match(/https?:\/\/[^\s<>"]*(zoom\.us|teams\.microsoft\.com|teams\.live\.com|meet\.google\.com|webex\.com|whereby\.com|gotomeeting\.com|meet\.jit\.si)[^\s<>")]*/i);
  if (url) return url[0];
  const platform = text.match(/\b(Zoom|Microsoft Teams|Teams|Google Meet|Webex|Skype|Slack huddle|FaceTime|WhatsApp)\b/);
  const room = text.match(/\b((?:Room|Conference Room|Meeting Room|Boardroom|Suite|Floor)\s+[\w-]{1,12})\b/);
  if (room) return room[1];
  const at = text.match(/\b(?:at|in|@)\s+((?:the\s+)?[A-Z][\w'&.-]*(?:\s+(?:[A-Z0-9][\w'&.-]*|of|de|&))*(?:,\s*(?:Terminal|Gate|Floor|Level)\s*\w+)?)/);
  if (at && !NOT_PLACE.test(at[1].replace(/^the\s+/i, '')) && !/^\d/.test(at[1]) && at[1].length <= 60) return at[1].replace(/[.,]$/, '');
  const from = text.match(/\bfrom\s+([A-Z][\w'.-]*(?:\s+[A-Z][\w'.-]*){0,3}(?:,\s*Terminal\s*\w+)?)/);
  if (from && /\b(flight|departs?|train|boarding)\b/i.test(text) && !NOT_PLACE.test(from[1])) return from[1];
  if (platform) return platform[1];
  return undefined;
}

export interface EventSource {
  subject: string;
  text: string;
  date: number;
  fromName?: string;
  messageId?: string;
  /** newsletters, no-reply senders, promotions — their dates are almost never the reader's appointments */
  automated?: boolean;
  /**
   * The reader's IANA zone. "11:00" in an email is a wall-clock time in somebody's day, not an instant: read in
   * the wrong zone it lands an hour out for a reader in British Summer Time on a server keeping UTC, which is
   * exactly how an 11:00 appointment turned up in the calendar at 12:00.
   */
  timeZone?: string;
}

/**
 * Re-read a date chrono produced as wall-clock time in the READER's zone.
 *
 * chrono parses "11:00" against whatever zone the Node process happens to keep, so the same email gives a
 * different instant on a laptop in London and a host in Frankfurt. The digits it read are right; only the zone
 * they were read in is wrong. So take the components back out and rebuild the instant in the reader's zone.
 */
export function inReaderZone(d: Date, tz: string | undefined): Date {
  if (!tz || !isValidTimeZone(tz)) return d;
  return new Date(zonedToUtc(d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds(), tz));
}

/** Phrases that mean somebody is actually being scheduled, rather than a date merely being mentioned. */
const INVITATION_CUES =
  /\b(invit\w+|you'?re invited|please join|join (us|me|the)|are you (free|available)|let'?s (meet|catch up|chat|sync)|shall we meet|booked? (a|an|your|the)\s*\w*|your (appointment|booking|reservation|interview)|appointment (with|at|on|for)|scheduled (for|on|at)|is confirmed for|confirming (our|your|the)|re-?scheduled|calendar invite|meeting (request|invitation)|see you (on|at)|this (meeting|call|appointment))\b/i;

/** Pure detection over text (exported for tests / other callers). */
export function detectEvent(src: EventSource, now = Date.now()): CalendarEventDraft | null {
  return detectEventDetailed(src, now)?.draft ?? null;
}

/** As detectEvent, plus the sentence the date/time was read from (the automatic calendar checks what it says). */
export function detectEventDetailed(src: EventSource, now = Date.now()): { draft: CalendarEventDraft; sentence: string; subject: string; dated: boolean } | null {
  const body = stripQuotedAndSignature(src.text).slice(0, 8000);
  const ref = new Date(src.date);
  const subjectClean = normalizeSubject(src.subject);
  const candidates: { r: chrono.ParsedResult; sentence: string; score: number; fromSubject: boolean }[] = [];
  const sentences = [subjectClean, ...splitSentences(body)];
  sentences.forEach((sentence, idx) => {
    let results: chrono.ParsedResult[] = [];
    try {
      results = chrono.parse(sentence, ref, { forwardDate: true });
    } catch {
      return;
    }
    for (const r of results) {
      const t = r.text.trim();
      if (/^(for\s+)?(about\s+)?(an?|\d+|half an?)\s*(min|mins|minutes?|hours?|hrs?|h)\b/i.test(t)) continue;
      if (/^(now|today|tonight|this morning)$/i.test(t) && !/\b(at|by)\s+\d/i.test(sentence)) continue;
      if (/^\d{1,2}$/.test(t) || /^\d{4}$/.test(t)) continue;
      const hasTime = r.start.isCertain('hour');
      const hasDay = r.start.isCertain('day') || r.start.isCertain('weekday');
      let score = 0;
      if (hasTime) score += 3;
      if (hasDay) score += 2;
      if (EVENT_WORDS.test(sentence)) score += 3;
      if (idx === 0) score += 1;
      if (r.end) score += 1;
      if (NEGATIVE_CONTEXT.test(sentence)) score -= 4;
      const start = r.start.date().getTime();
      if (start < src.date - 12 * 3_600_000) score -= 5; // refers to the past relative to the email
      if (start > now) score += 1; // prefer events still ahead of us
      if (start > src.date + 400 * 86_400_000) score -= 3;
      if (/\?\s*$/.test(sentence) && !EVENT_WORDS.test(sentence)) score -= 1;
      candidates.push({ r, sentence, score, fromSubject: idx === 0 });
    }
  });
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score || a.r.start.date().getTime() - b.r.start.date().getTime());
  const best = candidates[0];
  const hasTime = best.r.start.isCertain('hour');
  const eventish = EVENT_WORDS.test(best.sentence) || EVENT_WORDS.test(subjectClean);
  const invited = INVITATION_CUES.test(best.sentence) || INVITATION_CUES.test(subjectClean) || INVITATION_CUES.test(body.slice(0, 1200));
  if (best.score < 5 || (!hasTime && !DEADLINE_WORDS.test(best.sentence) && !eventish)) return null;
  if (!hasTime && !best.r.start.isCertain('day') && !best.r.start.isCertain('weekday')) return null;
  // A date is not an appointment: ask for something that says a person is being scheduled…
  if (!invited && !(eventish && hasTime)) return null;
  // …and from bulk senders, insist on both a precise time and an explicit invitation.
  if (src.automated && !(hasTime && invited)) return null;
  // Something already over is a record, not a plan
  if (best.r.start.date().getTime() < now - 24 * 3_600_000) return null;

  const start = inReaderZone(best.r.start.date(), src.timeZone);
  const location = findLocation(best.sentence) ?? findLocation(body);
  let title = subjectClean || capText(best.sentence, 60);
  if (!hasTime && !best.fromSubject) {
    // "…: finalise the onboarding flow by Thursday and …" → "Finalise the onboarding flow"
    const before = best.sentence.slice(0, best.r.index).match(/(?:^|[:;,]\s*|\band\s+)([^:;,]*?)\s+(?:by|before|until|due|on)\s*$/i);
    const clause = before?.[1]?.trim().replace(/^(please|also|and)\s+/i, '');
    if (clause && clause.split(/\s+/).length >= 2 && clause.length <= 70 && !/^(we|i|it|this|that|payment|invoice)\b/i.test(clause)) title = capitalize(clause);
    else if (DEADLINE_WORDS.test(best.sentence) && !/\b(due|deadline)\b/i.test(title)) title = `Due: ${title}`;
  }
  const description = [src.fromName ? `From ${src.fromName}` : '', topSentences(splitSentences(stripGreetingAndSignoff(body)), 2).join(' ')].filter(Boolean).join(' — ');

  if (!hasTime) {
    // The calendar day comes from what chrono read, not from the shifted instant: "Friday the 2nd" is the 2nd
    // wherever you are, and re-reading a midday default in a zone thirteen hours away would move it to the 1st.
    const raw = best.r.start.date();
    const day = new Date(raw.getFullYear(), raw.getMonth(), raw.getDate());
    const next = new Date(day.getTime());
    next.setDate(next.getDate() + 1);
    const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { draft: { title, start: ymd(day), end: ymd(next), allDay: true, location, description: capText(description, 500), sourceMessageId: src.messageId }, sentence: best.sentence, subject: subjectClean, dated: best.r.start.isCertain('day') || best.r.start.isCertain('weekday') };
  }
  let end = best.r.end ? inReaderZone(best.r.end.date(), src.timeZone) : undefined;
  if (!end || end.getTime() <= start.getTime()) {
    const mins = durationMinutes(best.sentence) ?? durationMinutes(body) ?? 60;
    end = new Date(start.getTime() + Math.max(5, Math.min(mins, 24 * 60)) * 60_000);
  }
  return { draft: { title, start: start.toISOString(), end: end.toISOString(), allDay: false, location, description: capText(description, 500), sourceMessageId: src.messageId }, sentence: best.sentence, subject: subjectClean, dated: best.r.start.isCertain('day') || best.r.start.isCertain('weekday') };
}

const memo = new Map<string, CalendarEventDraft | null>();

export async function extractCalendarEventImpl(userId: string, messageId: string): Promise<CalendarEventDraft | null> {
  const key = `${userId}:${messageId}`;
  if (memo.has(key)) return memo.get(key) ?? null;
  const row = getMessageRow(userId, messageId);
  if (!row) return null;
  if (row.is_spam) return null;
  const meta = decodeMeta(userId, row);
  const body = tryDecryptJson<StoredBody | null>(userId, row.body_enc, null);
  const text = body ? bodyText(body) : meta.snippet;
  const automated = isNoReplyAddress(meta.from.address) || !!meta.headers['list-unsubscribe'] || !!meta.headers['list-id'] || row.category === 'promotions';
  const event = detectEvent({ subject: meta.subject, text, date: row.date, fromName: meta.from.name || meta.from.address, messageId, automated, timeZone: readTimeZone(userId) });
  const confirmed = event && (await confirmWithAI(userId, meta.subject, text, event)) ? event : null;
  if (body) {
    if (memo.size > 2000) memo.delete(memo.keys().next().value as string);
    memo.set(key, confirmed);
  }
  return confirmed;
}

/**
 * Second opinion from the model: is this really an appointment the reader should put in their calendar? It keeps the
 * suggestion off order confirmations, newsletters and "reply by Friday" chasers that keywords can't tell apart.
 * With no model configured the heuristic stands alone, so nothing regresses when AI is switched off.
 */
export async function confirmWithAI(userId: string, subject: string, text: string, event: CalendarEventDraft): Promise<boolean> {
  try {
    const resolved = await resolveProvider(userId);
    if (!resolved.isLLM) return true;
    const inputs = { subject, body: sha(capText(text, 2000)), start: event.start };
    const { value } = await cached<{ ok: boolean }>(userId, 'event-check', resolved.provider.id, resolved.provider.model, inputs, async () => {
      const r = await runAI(resolved, {
        llm: async (p) => {
          const raw = await p.generate({
            system: `${SYSTEM_BASE} Decide whether an email invites the reader to a specific meeting or appointment they would put in their calendar. Marketing, newsletters, order and delivery updates, statements, and dates mentioned in passing are NOT appointments. Answer with JSON: {"appointment": true|false}.`,
            prompt: `Subject: ${subject}\n\n"""\n${capText(text, 2000)}\n"""\n\nDetected time: ${event.start}. Is this an appointment or meeting for the reader?`,
            maxTokens: 30,
            temperature: 0,
            json: true,
          });
          return { ok: parseJsonLoose<{ appointment?: boolean }>(raw)?.appointment !== false };
        },
        local: () => ({ ok: true }),
      });
      return { value: r.value, cacheable: r.cacheable };
    });
    return value.ok;
  } catch (err) {
    console.warn('[ai] event confirmation unavailable:', (err as Error).message);
    return true;
  }
}

export function forgetEvents(userId: string) {
  for (const k of memo.keys()) if (k.startsWith(userId + ':')) memo.delete(k);
}
