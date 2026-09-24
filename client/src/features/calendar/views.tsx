import { useMemo } from 'react';
import type { CalendarEntry } from '@shared/types';
import { cn } from '@/lib/utils';

export const DAY = 86_400_000;
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export type CalendarView = 'day' | 'week' | 'month' | 'year';

export const startOfDay = (ms: number) => new Date(new Date(ms).setHours(0, 0, 0, 0)).getTime();
export const monthStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1).getTime();
export const monthEnd = (d: Date) => new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
/** Monday, because the week grid is Monday-first like the month grid. */
export const weekStart = (ms: number) => startOfDay(ms - ((new Date(ms).getDay() + 6) % 7) * DAY);

export const time = (ms: number) => new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(ms);

/** The Monday-to-Sunday grid covering a whole month, including the days either side that fill the corners. */
export function gridDays(month: Date): number[] {
  const first = new Date(monthStart(month));
  const lead = (first.getDay() + 6) % 7;
  const start = startOfDay(first.getTime() - lead * DAY);
  return Array.from({ length: 42 }, (_, i) => start + i * DAY);
}

/** The window of time a view needs, with a margin so edges aren't empty. */
export function rangeFor(view: CalendarView, anchor: number): { from: number; to: number } {
  const d = new Date(anchor);
  if (view === 'day') return { from: startOfDay(anchor) - DAY, to: startOfDay(anchor) + 2 * DAY };
  if (view === 'week') return { from: weekStart(anchor) - DAY, to: weekStart(anchor) + 8 * DAY };
  if (view === 'year') return { from: new Date(d.getFullYear(), 0, 1).getTime(), to: new Date(d.getFullYear() + 1, 0, 1).getTime() };
  return { from: monthStart(d) - 7 * DAY, to: monthEnd(d) + 7 * DAY };
}

/** Step one unit of the current view. */
export function step(view: CalendarView, anchor: number, dir: 1 | -1): number {
  const d = new Date(anchor);
  if (view === 'day') return startOfDay(anchor) + dir * DAY;
  if (view === 'week') return weekStart(anchor) + dir * 7 * DAY;
  if (view === 'year') return new Date(d.getFullYear() + dir, d.getMonth(), 1).getTime();
  return new Date(d.getFullYear(), d.getMonth() + dir, 1).getTime();
}

export function titleFor(view: CalendarView, anchor: number): string {
  const d = new Date(anchor);
  if (view === 'day') return new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(d);
  if (view === 'week') {
    const s = weekStart(anchor);
    const e = s + 6 * DAY;
    const sameMonth = new Date(s).getMonth() === new Date(e).getMonth();
    const a = new Intl.DateTimeFormat(undefined, { day: 'numeric', ...(sameMonth ? {} : { month: 'short' }) }).format(s);
    const b = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }).format(e);
    return `${a} – ${b}`;
  }
  if (view === 'year') return String(d.getFullYear());
  return new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(d);
}

/** Events keyed by the day they fall on; anything spanning days appears on each. */
export function groupByDay(entries: CalendarEntry[]): Map<number, CalendarEntry[]> {
  const map = new Map<number, CalendarEntry[]>();
  for (const e of entries) {
    for (let d = startOfDay(e.start); d < e.end; d += DAY) {
      const list = map.get(d) ?? [];
      list.push(e);
      map.set(d, list);
      if (list.length > 40) break;
    }
  }
  for (const list of map.values()) list.sort((a, b) => a.start - b.start);
  return map;
}

const chipClass = (e: CalendarEntry) =>
  e.status === 'cancelled' ? 'text-fg-3 line-through' : e.source === 'meeting' ? 'bg-accent/15 text-accent-text' : 'bg-fill-active text-fg';

/** Which mailbox an entry belongs to, as a colour. Supplied by the page, which is the only thing that has the accounts. */
export type ColorOf = (accountId: string) => string | undefined;

/** The mailbox colour beside an entry, so an appointment says which account it came to. */
export function AccountDot({ color, className }: { color?: string; className?: string }) {
  if (!color) return null;
  return <span className={cn('inline-block size-1.5 shrink-0 rounded-full', className)} style={{ background: color }} aria-hidden />;
}

/* ─────────────────────────── day and week ─────────────────────────── */

const HOUR_PX = 44;
/** The working day, so a week doesn't open scrolled to an empty 3am. */
const FIRST_HOUR = 7;

/**
 * A timed grid for one day or a whole week: an hour axis with each event drawn where it actually sits.
 *
 * A month grid answers "what is this month like"; it cannot answer "is 2pm free", which is the question anyone
 * has when they are being asked to a meeting. Overlapping events are laid out side by side so a double-booking
 * is visible rather than hidden behind whichever was drawn last.
 */
export function TimeGrid({
  days,
  byDay,
  onOpen,
  onPickDay,
  selectedDay,
  colorOf,
}: {
  days: number[];
  byDay: Map<number, CalendarEntry[]>;
  onOpen: (e: CalendarEntry) => void;
  onPickDay: (day: number) => void;
  selectedDay: number;
  colorOf: ColorOf;
}) {
  const today = startOfDay(Date.now());
  const hours = Array.from({ length: 24 }, (_, i) => i);
  const now = Date.now();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* day headings */}
      <div className="flex shrink-0 pr-2 pl-12">
        {days.map((day) => (
          <button
            key={day}
            type="button"
            onClick={() => onPickDay(day)}
            className={cn(
              'flex-1 rounded-t-[10px] border-b-2 px-1 py-1.5 text-center transition-colors',
              day === selectedDay ? 'border-accent bg-accent-soft' : 'border-transparent hover:bg-fill-hover',
            )}
          >
            <div className="text-[0.6875rem] font-medium text-fg-2">{WEEKDAYS[(new Date(day).getDay() + 6) % 7]}</div>
            <div className={cn('text-sm font-semibold', day === today ? 'text-accent-text' : 'text-fg')}>{new Date(day).getDate()}</div>
          </button>
        ))}
      </div>

      {/* all-day row, so an all-day entry isn't crushed into midnight */}
      {days.some((d) => (byDay.get(d) ?? []).some((e) => e.allDay)) && (
        <div className="flex shrink-0 border-b border-separator pr-2 pl-12">
          {days.map((day) => (
            <div key={day} className="flex min-w-0 flex-1 flex-col gap-0.5 p-1">
              {(byDay.get(day) ?? [])
                .filter((e) => e.allDay)
                .map((e) => (
                  <button
                    key={`${e.id}-${day}`}
                    type="button"
                    onClick={() => onOpen(e)}
                    className={cn('flex items-center gap-1 truncate rounded px-1.5 py-0.5 text-left text-[0.6875rem]', chipClass(e))}
                  >
                    <AccountDot color={colorOf(e.accountId)} />
                    <span className="truncate">{e.title}</span>
                  </button>
                ))}
            </div>
          ))}
        </div>
      )}

      <div className="scroll-area relative min-h-0 flex-1" ref={(el) => el?.scrollTo({ top: FIRST_HOUR * HOUR_PX })}>
        <div className="relative flex" style={{ height: 24 * HOUR_PX }}>
          {/* hour axis */}
          <div className="relative w-12 shrink-0">
            {hours.map((h) => (
              <div key={h} className="absolute right-1 -translate-y-1/2 text-[0.6875rem] tabular-nums text-fg-3" style={{ top: h * HOUR_PX }}>
                {h === 0 ? '' : `${String(h).padStart(2, '0')}:00`}
              </div>
            ))}
          </div>

          <div className="relative flex flex-1 pr-2">
            {/* hour lines */}
            {hours.map((h) => (
              <div key={h} className="pointer-events-none absolute inset-x-0 border-t border-separator/70" style={{ top: h * HOUR_PX }} />
            ))}

            {days.map((day) => {
              const timed = (byDay.get(day) ?? []).filter((e) => !e.allDay);
              const laid = layout(timed, day);
              return (
                <button
                  key={day}
                  type="button"
                  onClick={() => onPickDay(day)}
                  className={cn('relative min-w-0 flex-1 border-l border-separator/70 text-left', day === selectedDay && 'bg-accent-soft/40')}
                >
                  {day === today && now >= day && now < day + DAY && (
                    <div className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-danger" style={{ top: ((now - day) / DAY) * 24 * HOUR_PX }}>
                      <span className="absolute -top-1 -left-1 size-2 rounded-full bg-danger" />
                    </div>
                  )}
                  {laid.map(({ e, top, height, left, width }) => (
                    <span
                      key={`${e.id}-${day}`}
                      role="button"
                      tabIndex={0}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        onOpen(e);
                      }}
                      onKeyDown={(ev) => {
                        if (ev.key === 'Enter') {
                          ev.stopPropagation();
                          onOpen(e);
                        }
                      }}
                      title={`${time(e.start)} – ${time(e.end)}  ${e.title}`}
                      className={cn(
                        'absolute overflow-hidden rounded-[6px] px-1.5 py-0.5 text-[0.6875rem] leading-tight shadow-[0_1px_2px_rgba(15,23,42,0.12)]',
                        e.status === 'cancelled' ? 'bg-fill text-fg-3 line-through' : e.source === 'meeting' ? 'bg-accent text-on-accent' : 'bg-accent-soft text-accent-text',
                      )}
                      style={{
                        top,
                        height: Math.max(height, 16),
                        left: `${left}%`,
                        width: `calc(${width}% - 3px)`,
                        // A stripe down the leading edge in the mailbox's colour — which account this came to.
                        boxShadow: colorOf(e.accountId) ? `inset 3px 0 0 ${colorOf(e.accountId)}` : undefined,
                      }}
                    >
                      <span className="block truncate pl-1 font-semibold">{e.title}</span>
                      {height > 30 && <span className="block truncate pl-1 opacity-80">{time(e.start)}</span>}
                    </span>
                  ))}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Place overlapping events side by side, so a clash is visible instead of one hiding the other. */
function layout(events: CalendarEntry[], day: number) {
  const px = (ms: number) => ((Math.min(Math.max(ms, day), day + DAY) - day) / DAY) * 24 * HOUR_PX;
  const sorted = [...events].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: { e: CalendarEntry; top: number; height: number; left: number; width: number }[] = [];
  // A cluster is a run of events that overlap something in the run; they share the width between them.
  let cluster: CalendarEntry[] = [];
  let clusterEnd = -Infinity;
  const flush = () => {
    if (!cluster.length) return;
    const columns: CalendarEntry[][] = [];
    for (const e of cluster) {
      const col = columns.find((c) => c[c.length - 1].end <= e.start);
      if (col) col.push(e);
      else columns.push([e]);
    }
    const width = 100 / columns.length;
    columns.forEach((col, i) =>
      col.forEach((e) => out.push({ e, top: px(e.start), height: px(e.end) - px(e.start), left: i * width, width })),
    );
    cluster = [];
    clusterEnd = -Infinity;
  };
  for (const e of sorted) {
    if (cluster.length && e.start >= clusterEnd) flush();
    cluster.push(e);
    clusterEnd = Math.max(clusterEnd, e.end);
  }
  flush();
  return out;
}

/* ─────────────────────────── year ─────────────────────────── */

/** Twelve small months. Busy days are tinted, so a year tells you where the pressure is at a glance. */
export function YearGrid({
  year,
  byDay,
  onPickDay,
  onOpen,
  selectedDay,
  colorOf,
}: {
  year: number;
  byDay: Map<number, CalendarEntry[]>;
  onPickDay: (day: number, view: CalendarView) => void;
  onOpen: (e: CalendarEntry) => void;
  selectedDay: number;
  colorOf: ColorOf;
}) {
  const today = startOfDay(Date.now());
  const months = useMemo(() => Array.from({ length: 12 }, (_, m) => new Date(year, m, 1)), [year]);

  return (
    <div className="scroll-area grid min-h-0 flex-1 gap-4 p-1 sm:grid-cols-2 xl:grid-cols-3">
      {months.map((m) => (
        <div key={m.getMonth()} className="flex flex-col gap-1">
          <button
            type="button"
            onClick={() => onPickDay(m.getTime(), 'month')}
            className="self-start rounded px-1 text-[0.8125rem] font-semibold text-fg hover:text-accent-text"
          >
            {new Intl.DateTimeFormat(undefined, { month: 'long' }).format(m)}
          </button>
          <div className="grid grid-cols-7 gap-px">
            {WEEKDAYS.map((d) => (
              <div key={d} className="pb-0.5 text-center text-[0.5625rem] font-medium text-fg-3">
                {d[0]}
              </div>
            ))}
            {gridDays(m).slice(0, 42).map((day) => {
              const inMonth = new Date(day).getMonth() === m.getMonth();
              const list = byDay.get(day) ?? [];
              if (!inMonth) return <span key={day} />;
              const n = list.length;
              return (
                <button
                  key={day}
                  type="button"
                  // One appointment opens straight from the year; several open that day.
                  onClick={() => (n === 1 ? onOpen(list[0]) : onPickDay(day, n === 0 ? 'day' : 'day'))}
                  title={n ? list.map((e) => `${e.allDay ? 'All day' : time(e.start)} — ${e.title}`).join('\n') : undefined}
                  className={cn(
                    'flex flex-col items-center rounded-[4px] px-px pt-0.5 pb-[3px] text-center text-[0.625rem] leading-[1.35] transition-colors',
                    day === today && 'ring-1 ring-accent',
                    day === selectedDay && 'ring-2 ring-accent',
                    n === 0 ? 'text-fg-2 hover:bg-fill-hover' : 'font-semibold text-fg hover:bg-fill-hover',
                  )}
                >
                  <span>{new Date(day).getDate()}</span>
                  {/* A dot per appointment, in the colour of the mailbox it came to. */}
                  <span className="flex h-1.5 items-center justify-center gap-px">
                    {list.slice(0, 3).map((e) => (
                      <span
                        key={e.id}
                        className={cn('size-1 rounded-full', e.status === 'cancelled' && 'opacity-40')}
                        style={{ background: colorOf(e.accountId) ?? 'var(--accent)' }}
                      />
                    ))}
                    {n > 3 && <span className="size-1 rounded-full bg-fg-3" />}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
