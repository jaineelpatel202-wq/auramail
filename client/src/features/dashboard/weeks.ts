import { addDays, addWeeks, format, isValid, parse, startOfWeek } from 'date-fns';

/** Weeks start on Monday. All week keys are local calendar dates (YYYY-MM-DD). */
const WEEK_OPTS = { weekStartsOn: 1 } as const;

export const toISODate = (d: Date) => format(d, 'yyyy-MM-dd');

export function parseISODate(s: string): Date {
  return parse(s, 'yyyy-MM-dd', new Date());
}

export function currentWeekStart(): string {
  return toISODate(startOfWeek(new Date(), WEEK_OPTS));
}

/** Normalises any YYYY-MM-DD (or garbage) to the Monday that starts its week. */
export function normalizeWeek(s: string | null | undefined): string {
  if (!s) return currentWeekStart();
  const d = parseISODate(s);
  if (!isValid(d)) return currentWeekStart();
  return toISODate(startOfWeek(d, WEEK_OPTS));
}

export function shiftWeek(week: string, delta: number): string {
  return toISODate(addWeeks(parseISODate(week), delta));
}

export function weekDays(week: string): Date[] {
  const start = parseISODate(week);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

/** "Sep 14 – 20, 2026" · "Aug 31 – Sep 6, 2026" · "Dec 29, 2025 – Jan 4, 2026" */
export function weekLabel(week: string): string {
  const s = parseISODate(week);
  const e = addDays(s, 6);
  if (s.getFullYear() !== e.getFullYear()) return `${format(s, 'MMM d, yyyy')} – ${format(e, 'MMM d, yyyy')}`;
  if (s.getMonth() !== e.getMonth()) return `${format(s, 'MMM d')} – ${format(e, 'MMM d, yyyy')}`;
  return `${format(s, 'MMM d')} – ${format(e, 'd, yyyy')}`;
}

/** Timezone offset (minutes, Date#getTimezoneOffset) at the start of the given week — DST-safe. */
export function weekTzOffset(week: string): number {
  return parseISODate(week).getTimezoneOffset();
}
