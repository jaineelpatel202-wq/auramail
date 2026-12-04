/**
 * Plain-language calendar commands for the AI assistant: "add this appointment to my calendar", "remind me twice,
 * one day before".
 *
 * Only the reading of the words lives here (no dates, no database), so the web app can tell a calendar command from
 * a reply instruction before it sends anything, and the server reads the same words the same way.
 */

/** Longest reminder AuraMail will set: four weeks ahead. */
export const MAX_REMINDER_MINUTES = 4 * 7 * 24 * 60;
/** Calendar apps show a handful at most. */
export const MAX_REMINDERS = 5;
/** What "remind me" means with no time given, and what fills up "remind me twice" when only one time is given. */
export const DEFAULT_REMINDER_LADDER = [24 * 60, 60, 15, 2 * 24 * 60, 7 * 24 * 60];

const CALENDAR_WORD = '(?:calend[ae]r|calandar|calander|calendars|diary|agenda|schedule)';
const ADD_VERB = '(?:add|put|save|create|schedule|book|pop|stick|place|make|set\\s*up|enter|log|copy|move)';

const ADD_TO_CALENDAR = new RegExp(`\\b${ADD_VERB}\\b[^.?!\\n]{0,120}?\\b(?:to|in|into|on|onto)\\s+(?:my|the|our|your)?\\s*${CALENDAR_WORD}\\b`, 'i');
const CALENDAR_IT = new RegExp(`\\b(?:${CALENDAR_WORD})\\s+(?:it|this|that)\\b|\\b(?:make|create|add)\\s+(?:a|an)\\s+(?:calendar\\s+)?(?:event|appointment|entry)\\b`, 'i');
const REMIND = /\b(?:remind(?:s|ed|er|ers)?\s+me|set\s+(?:up\s+)?(?:a|an|two|three|\d)?\s*(?:reminders?|alerts?|alarms?|notifications?)|add\s+(?:a|an|two|three|\d)?\s*(?:more\s+)?(?:reminders?|alerts?|alarms?|notifications?)|(?:reminders?|alerts?|alarms?|notifications?)\s+(?:for|on|to)\s+(?:it|this|that|the)|needs?\s+to\s+be\s+remind(?:ed)?|remind(?:ed)?\s+(?:twice|once|three times|\d+\s+times))\b/i;

/** True when the text asks to put something in the calendar. */
export function isAddToCalendar(text: string): boolean {
  return ADD_TO_CALENDAR.test(text) || CALENDAR_IT.test(text);
}

/** True when the text asks for reminders (alerts) on an appointment. */
export function asksForReminders(text: string): boolean {
  return REMIND.test(text);
}

/** True when the text is a calendar command rather than a question about mail or an instruction for a reply. */
export function looksLikeCalendarCommand(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 600) return false;
  return isAddToCalendar(t) || asksForReminders(t);
}

const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty-five': 45, 'forty five': 45, 'half an': 0.5, 'half a': 0.5, couple: 2, 'a couple of': 2, few: 3,
};
const UNIT_MINUTES: Record<string, number> = { min: 1, minute: 1, hr: 60, hour: 60, day: 1440, night: 1440, week: 10080 };
const QTY = '(\\d+(?:\\.\\d+)?|a couple of|half an?|forty[- ]five|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|couple|few)';
const UNIT = '(mins?|minutes?|hrs?|hours?|days?|dats?|nights?|weeks?)';
const BEFORE = '(?:before|beforehand|prior|ahead|in advance|earlier|early)';
const PAIR = new RegExp(`${QTY}\\s*-?\\s*${UNIT}\\b`, 'gi');
/** A run of "1 day and 2 hours" ending in "before". */
const PAIRS_BEFORE = new RegExp(`((?:${QTY}\\s*-?\\s*${UNIT}\\b(?:\\s*(?:,|and|&|\\+|plus|or|then|also)?\\s*(?:another\\s+|again\\s+)?)?)+)\\s*${BEFORE}`, 'gi');
const COUNTS: [RegExp, number][] = [
  [/\b(?:once|one (?:reminder|alert|alarm|notification))\b/i, 1],
  [/\b(?:twice|two (?:reminders|alerts|alarms|notifications|times)|2 (?:reminders|alerts|alarms|notifications|times)|double)\b/i, 2],
  [/\b(?:thrice|three (?:reminders|alerts|alarms|notifications|times)|3 (?:reminders|alerts|alarms|notifications|times))\b/i, 3],
  [/\b(?:four (?:reminders|alerts|alarms|notifications|times)|4 (?:reminders|alerts|alarms|notifications|times))\b/i, 4],
  [/\b(?:five (?:reminders|alerts|alarms|notifications|times)|5 (?:reminders|alerts|alarms|notifications|times))\b/i, 5],
];

function qtyValue(raw: string): number {
  const q = raw.toLowerCase().replace(/-/g, ' ').trim();
  if (/^\d/.test(q)) return Number(q);
  return NUMBER_WORDS[q] ?? NUMBER_WORDS[q.replace(/\s+/g, ' ')] ?? 1;
}

function unitMinutes(raw: string): number {
  const u = raw.toLowerCase().replace(/s$/, '');
  return UNIT_MINUTES[u === 'mins' ? 'min' : u] ?? (u.startsWith('min') ? 1 : u.startsWith('h') ? 60 : u.startsWith('w') ? 10080 : 1440);
}

export interface ReminderRequest {
  /** Minutes before the start, largest first. Empty when no reminder was asked for. */
  minutes: number[];
  /** The text asked for reminders at all ("remind me", "two alerts", "1 hour before"). */
  asked: boolean;
  /** How many reminders were asked for in words ("twice"), when that was said. */
  count?: number;
  /** Times that were filled in because a count was given without them ("twice, one day before" → one hour before too). */
  filled: number[];
}

/**
 * Read the reminders a sentence asks for.
 *
 * "remind me twice, one day before" → [1 day, 1 hour]: two reminders were asked for and only one time was given, so
 * the second comes from the default ladder (1 day, 1 hour, 15 minutes…). "1 day and 2 hours before" → [1 day, 2 h].
 * "the day before and on the morning" → [1 day] (a morning-of time is relative to the day, not the start, so it is
 * left to the default ladder when a count asks for more).
 */
export function parseReminders(text: string): ReminderRequest {
  const t = text.replace(/\s+/g, ' ');
  const found: number[] = [];
  for (const m of t.matchAll(PAIRS_BEFORE)) {
    for (const p of m[1].matchAll(PAIR)) found.push(Math.round(qtyValue(p[1]) * unitMinutes(p[2])));
  }
  // "the day before", "the night before", "the week before"
  for (const m of t.matchAll(/\bthe\s+(day|night|evening|week)\s+before\b/gi)) found.push(m[1].toLowerCase() === 'week' ? 10080 : 1440);
  // "at the time", "when it starts"
  if (/\b(at the (?:time|start)|when it (?:starts|begins)|on time|at start time)\b/i.test(t)) found.push(0);
  // "1 day before" also matched by the first loop with "half an hour" etc.; keep them unique and in range
  const unique = [...new Set(found.filter((n) => Number.isFinite(n) && n >= 0 && n <= MAX_REMINDER_MINUTES))].sort((a, b) => b - a);

  let count: number | undefined;
  for (const [re, n] of COUNTS) if (re.test(t)) count = Math.max(count ?? 0, n);

  const asked = unique.length > 0 || count !== undefined || asksForReminders(t);
  const minutes = unique.slice(0, MAX_REMINDERS);
  const filled: number[] = [];
  const want = Math.min(MAX_REMINDERS, count ?? (asked && minutes.length === 0 ? 1 : minutes.length));
  for (const n of DEFAULT_REMINDER_LADDER) {
    if (minutes.length >= want) break;
    if (!minutes.includes(n)) {
      minutes.push(n);
      filled.push(n);
    }
  }
  minutes.sort((a, b) => b - a);
  return { minutes, asked, ...(count !== undefined ? { count } : {}), filled };
}

/** "1 day", "2 hours", "30 minutes", "1 week", "at the start time" */
export function describeReminder(minutes: number): string {
  if (minutes === 0) return 'at the start time';
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (minutes % 10080 === 0) return `${plural(minutes / 10080, 'week')} before`;
  if (minutes % 1440 === 0) return `${plural(minutes / 1440, 'day')} before`;
  if (minutes % 60 === 0) return `${plural(minutes / 60, 'hour')} before`;
  if (minutes > 60) return `${plural(Math.floor(minutes / 60), 'hour')} ${plural(minutes % 60, 'minute')} before`;
  return `${plural(minutes, 'minute')} before`;
}

/** "1 day before and 1 hour before" */
export function describeReminders(minutes: number[]): string {
  const parts = [...minutes].sort((a, b) => b - a).map(describeReminder);
  if (parts.length <= 1) return parts[0] ?? 'no reminders';
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** Clean a list of reminder minutes from anywhere (API input, stored data). */
export function normaliseReminders(minutes: unknown): number[] {
  if (!Array.isArray(minutes)) return [];
  const ok = minutes.map((n) => Math.round(Number(n))).filter((n) => Number.isFinite(n) && n >= 0 && n <= MAX_REMINDER_MINUTES);
  return [...new Set(ok)].sort((a, b) => b - a).slice(0, MAX_REMINDERS);
}
