import { useMemo, useRef, useState } from 'react';
import { format } from 'date-fns';
import { AnimatePresence, motion } from 'motion/react';
import type { DashboardOverview } from '@shared/types';
import { Skeleton } from '@/components/ui';
import { cn } from '@/lib/utils';
import { CardEmpty, ChartCard } from './ChartCard';
import { parseISODate, weekDays } from './weeks';

/** Quantise a count into 5 sequential steps relative to the week's busiest cell (0 = no mail). */
function bin(count: number, max: number): number {
  if (count <= 0) return 0;
  if (max <= 5) return Math.min(5, count);
  return Math.max(1, Math.min(5, Math.ceil((count / max) * 5)));
}

interface Tip {
  x: number;
  y: number;
  count: number;
  who: string;
  day: string;
}

export function SenderHeatmap({
  data,
  week,
  loading,
  dimmed,
  index,
  selected,
  onSelect,
}: {
  data: DashboardOverview | undefined;
  week: string;
  loading: boolean;
  dimmed: boolean;
  index: number;
  selected?: string;
  onSelect: (address: string | undefined) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<Tip | null>(null);

  const days = useMemo(() => {
    const src = data?.byDay?.length === 7 ? data.byDay.map((d) => parseISODate(d.date)) : weekDays(week);
    return src.map((d) => ({ short: format(d, 'EEE'), num: format(d, 'd'), full: format(d, 'EEEE, MMM d') }));
  }, [data, week]);

  const rows = data?.senderByDay ?? [];
  const max = Math.max(0, ...rows.flatMap((r) => r.counts));

  const showTip = (el: HTMLElement, t: Omit<Tip, 'x' | 'y'>) => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const a = wrap.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    setTip({ ...t, x: b.left - a.left + b.width / 2, y: b.top - a.top });
  };

  return (
    <ChartCard index={index} id="heatmap" title="Sender activity by day" description="When your top senders reached you this week" dimmed={dimmed} className="viz">
      {loading ? (
        <Skeleton className="h-[300px] w-full rounded-2xl" />
      ) : rows.length === 0 ? (
        <CardEmpty>No sender activity to map yet.</CardEmpty>
      ) : (
        <div ref={wrapRef} className="relative flex flex-col gap-4" onPointerLeave={() => setTip(null)}>
          <div className="scroll-area -mx-1 px-1">
            <table className="w-full min-w-[560px] border-separate border-spacing-[3px] text-sm">
              <caption className="sr-only">Emails received per sender per day. Each cell shows the count.</caption>
              <thead>
                <tr>
                  <th scope="col" className="w-[28%] pb-1 text-left text-xs font-medium text-fg-3">
                    <span className="sr-only">Sender</span>
                  </th>
                  {days.map((d) => (
                    <th key={d.full} scope="col" abbr={d.full} className="pb-1 text-center text-xs font-medium text-fg-2">
                      <span className="block">{d.short}</span>
                      <span className="block text-fg-3 tabular-nums">{d.num}</span>
                    </th>
                  ))}
                  <th scope="col" className="w-12 pb-1 text-right text-xs font-medium text-fg-2">
                    Total
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, ri) => {
                  const total = r.counts.reduce((a, b) => a + b, 0);
                  const who = r.name || r.address;
                  const isSel = selected?.toLowerCase() === r.address.toLowerCase();
                  return (
                    <tr key={r.address}>
                      <th scope="row" className="max-w-0 pr-2 text-left font-normal">
                        <button
                          type="button"
                          onClick={() => onSelect(isSel ? undefined : r.address)}
                          aria-pressed={isSel}
                          title={r.address}
                          className={cn('block w-full truncate rounded-lg px-2 py-1 text-left text-[0.8125rem] font-medium transition-colors', isSel ? 'bg-accent-soft text-accent-text' : 'text-fg hover:bg-fill-hover')}
                        >
                          {who}
                        </button>
                      </th>
                      {r.counts.slice(0, 7).map((c, di) => {
                        const level = bin(c, max);
                        const day = days[di]?.full ?? '';
                        const label = `${c} email${c === 1 ? '' : 's'} from ${who} on ${day}`;
                        return (
                          <td key={di} className="p-0">
                            <motion.div
                              tabIndex={0}
                              role="img"
                              aria-label={label}
                              initial={{ opacity: 0, scale: 0.6 }}
                              animate={{ opacity: 1, scale: 1 }}
                              transition={{ type: 'spring', stiffness: 380, damping: 28, delay: Math.min(0.6, ri * 0.03 + di * 0.02) }}
                              onPointerEnter={(e) => showTip(e.currentTarget, { count: c, who, day })}
                              onFocus={(e) => showTip(e.currentTarget, { count: c, who, day })}
                              onBlur={() => setTip(null)}
                              className={cn(
                                `heat-${level}`,
                                'flex h-9 items-center justify-center rounded-[8px] text-xs font-semibold tabular-nums outline-none transition-[transform,box-shadow] duration-150 hover:scale-[1.06] hover:shadow-[0_0_0_2px_var(--glass-strong),0_0_0_3.5px_var(--text-secondary)] focus-visible:shadow-[0_0_0_2px_var(--glass-strong),0_0_0_4px_var(--accent)]',
                                selected && !isSel && 'opacity-50',
                              )}
                            >
                              {c > 0 ? c : ''}
                            </motion.div>
                          </td>
                        );
                      })}
                      <td className="pl-1 text-right text-[0.8125rem] font-semibold tabular-nums text-fg">{total}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-end gap-2 text-xs text-fg-2" aria-hidden>
            Fewer
            {[1, 2, 3, 4, 5].map((l) => (
              <span key={l} className={cn(`heat-${l}`, 'size-3.5 rounded-[4px]')} />
            ))}
            More
          </div>
          <AnimatePresence>
            {tip && (
              <motion.div
                key="tip"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.12 }}
                className="glass-strong pointer-events-none absolute z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-xl px-3 py-2 text-[0.8125rem]"
                style={{ left: tip.x, top: tip.y - 8 }}
                role="presentation"
              >
                <span className="font-semibold tabular-nums text-fg">{tip.count}</span> <span className="text-fg-2">email{tip.count === 1 ? '' : 's'}</span>
                <div className="max-w-[260px] truncate text-xs text-fg-2">
                  {tip.who} · {tip.day}
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </ChartCard>
  );
}
