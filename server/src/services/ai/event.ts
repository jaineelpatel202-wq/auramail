/**
 * Calendar event detection — heuristic only (chrono-node + keyword scoring). Called for every new-mail batch by
 * notifications, so it must stay fast and never call an LLM.
 */
import * as chrono from 'chrono-node';
import type { CalendarEventDraft } from '@shared/types';
import { getMessageRow, decodeMeta, normalizeSubject, type StoredBody } from '../store';
import { tryDecryptJson } from '../../crypto/cipher';
import { bodyText, capitalize, capText, splitSentences, stripGreetingAndSignoff, stripQuotedAndSignature } from './text';
import { topSentences } from './engine/analyze';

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
}

/** Pure detection over text (exported for tests / other callers). */
export function detectEvent(src: EventSource, now = Date.now()): CalendarEventDraft | null {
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
  if (best.score < 5 || (!hasTime && !DEADLINE_WORDS.test(best.sentence) && !eventish)) return null;
  if (!hasTime && !best.r.start.isCertain('day') && !best.r.start.isCertain('weekday')) return null;

  const start = best.r.start.date();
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
    const day = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    const next = new Date(day.getTime());
    next.setDate(next.getDate() + 1);
    const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    return { title, start: ymd(day), end: ymd(next), allDay: true, location, description: capText(description, 500), sourceMessageId: src.messageId };
  }
  let end = best.r.end?.date();
  if (!end || end.getTime() <= start.getTime()) {
    const mins = durationMinutes(best.sentence) ?? durationMinutes(body) ?? 60;
    end = new Date(start.getTime() + Math.max(5, Math.min(mins, 24 * 60)) * 60_000);
  }
  return { title, start: start.toISOString(), end: end.toISOString(), allDay: false, location, description: capText(description, 500), sourceMessageId: src.messageId };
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
  const event = detectEvent({ subject: meta.subject, text, date: row.date, fromName: meta.from.name || meta.from.address, messageId });
  if (body) {
    if (memo.size > 2000) memo.delete(memo.keys().next().value as string);
    memo.set(key, event);
  }
  return event;
}

export function forgetEvents(userId: string) {
  for (const k of memo.keys()) if (k.startsWith(userId + ':')) memo.delete(k);
}
