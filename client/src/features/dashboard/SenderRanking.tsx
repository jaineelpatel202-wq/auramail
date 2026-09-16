import { motion } from 'motion/react';
import { Check } from 'lucide-react';
import type { DashboardOverview } from '@shared/types';
import { Avatar, Skeleton } from '@/components/ui';
import { cn } from '@/lib/utils';
import { CardEmpty, ChartCard } from './ChartCard';
import { softSpring } from './motion';

const TOP = 10;

/**
 * "Emails received by sender" — a horizontal bar ranking. One series → one color.
 * Rows are buttons: clicking a sender toggles the dashboard's sender filter; the selected row keeps full color, others recede.
 */
export function SenderRanking({
  data,
  loading,
  dimmed,
  index,
  selected,
  onSelect,
}: {
  data: DashboardOverview | undefined;
  loading: boolean;
  dimmed: boolean;
  index: number;
  selected?: string;
  onSelect: (address: string | undefined) => void;
}) {
  const senders = (data?.bySender ?? []).slice(0, TOP);
  const max = Math.max(1, ...senders.map((s) => s.count));
  return (
    <ChartCard
      index={index}
      id="by-sender"
      title="Emails received by sender"
      description={selected ? 'Click the highlighted sender again to clear the filter' : 'Top senders this week · click one to filter the dashboard'}
      dimmed={dimmed}
      className="viz"
    >
      {loading ? (
        <div className="flex flex-col gap-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-9 w-full" />
          ))}
        </div>
      ) : senders.length === 0 ? (
        <CardEmpty>No received emails match these filters.</CardEmpty>
      ) : (
        <ol className="flex flex-col gap-1" aria-label="Senders ranked by emails received">
          {senders.map((s, i) => {
            const isSel = selected?.toLowerCase() === s.address.toLowerCase();
            const faded = !!selected && !isSel;
            const width = `${Math.max(2, (s.count / max) * 100)}%`;
            return (
              <li key={s.address}>
                <button
                  type="button"
                  onClick={() => onSelect(isSel ? undefined : s.address)}
                  aria-pressed={isSel}
                  title={`${s.name ? `${s.name} <${s.address}>` : s.address} — ${s.count} email${s.count === 1 ? '' : 's'}`}
                  className={cn(
                    'group grid w-full grid-cols-[minmax(0,11rem)_minmax(0,1fr)] items-center gap-3 rounded-xl px-2 py-1.5 text-left transition-colors sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)]',
                    isSel ? 'bg-accent-soft' : 'hover:bg-fill-hover',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span className="w-4 shrink-0 text-right text-xs font-medium tabular-nums text-fg-3">{i + 1}</span>
                    <Avatar name={s.name} email={s.address} size={26} />
                    <span className="flex min-w-0 flex-col leading-tight">
                      <span className={cn('truncate text-[0.8125rem] font-semibold', isSel ? 'text-accent-text' : 'text-fg')}>{s.name || s.address.split('@')[0]}</span>
                      <span className="truncate text-xs text-fg-2">{s.address}</span>
                    </span>
                  </span>
                  <span className="flex min-w-0 items-center gap-2.5">
                    <span className="relative h-[18px] min-w-0 flex-1">
                      <motion.span
                        className="absolute inset-y-0 left-0 rounded-r-[4px] rounded-l-[2px]"
                        style={{ background: 'var(--viz-received)', opacity: faded ? 0.35 : 1 }}
                        initial={{ width: 0 }}
                        animate={{ width }}
                        transition={{ ...softSpring, delay: 0.05 * i }}
                      />
                    </span>
                    <span className="flex w-10 shrink-0 items-center justify-end gap-1 text-[0.8125rem] font-semibold tabular-nums text-fg">
                      {isSel && <Check className="size-3.5 text-accent-text" strokeWidth={2.6} />}
                      {s.count.toLocaleString()}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </ChartCard>
  );
}
