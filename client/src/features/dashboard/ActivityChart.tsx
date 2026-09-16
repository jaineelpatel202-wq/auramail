import { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { BarChart3, Table2 } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { DashboardOverview } from '@shared/types';
import { SegmentedControl, Skeleton } from '@/components/ui';
import { CardEmpty, ChartCard } from './ChartCard';
import { parseISODate } from './weeks';

const SERIES = [
  { key: 'received', label: 'Received', color: 'var(--viz-received)' },
  { key: 'sent', label: 'Sent', color: 'var(--viz-sent)' },
] as const;

interface Row {
  date: string;
  day: string;
  full: string;
  received: number;
  sent: number;
}

interface TooltipLikeProps {
  active?: boolean;
  payload?: ReadonlyArray<{ payload?: unknown }>;
}

function ActivityTooltip({ active, payload }: TooltipLikeProps) {
  const row = payload?.[0]?.payload as Row | undefined;
  if (!active || !row) return null;
  return (
    <div className="glass-strong min-w-[168px] rounded-xl px-3.5 py-3 text-[0.8125rem]">
      <div className="mb-2 font-medium text-fg-2">{row.full}</div>
      <div className="flex flex-col gap-1.5">
        {SERIES.map((s) => (
          <div key={s.key} className="flex items-center gap-2.5">
            <span className="h-0.5 w-3.5 rounded-full" style={{ background: s.color }} aria-hidden />
            <span className="text-base font-semibold leading-none tabular-nums text-fg">{row[s.key].toLocaleString()}</span>
            <span className="text-fg-2">{s.label.toLowerCase()}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ActivityChart({ data, loading, dimmed, index }: { data: DashboardOverview | undefined; loading: boolean; dimmed: boolean; index: number }) {
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const rows = useMemo<Row[]>(
    () =>
      (data?.byDay ?? []).map((d) => {
        const date = parseISODate(d.date);
        return { date: d.date, day: format(date, 'EEE d'), full: format(date, 'EEEE, MMM d'), received: d.received, sent: d.sent };
      }),
    [data],
  );
  const totals = { received: data?.totals.received ?? 0, sent: data?.totals.sent ?? 0 };
  const reduce = typeof document !== 'undefined' && document.documentElement.classList.contains('reduce-motion');
  const empty = rows.every((r) => r.received === 0 && r.sent === 0);

  return (
    <ChartCard
      index={index}
      id="activity"
      title="Daily activity"
      description="Emails received and sent each day"
      dimmed={dimmed}
      className="viz"
      actions={
        <SegmentedControl
          size="sm"
          value={view}
          onChange={setView}
          options={[
            { value: 'chart', label: 'Chart', icon: <BarChart3 /> },
            { value: 'table', label: 'Table', icon: <Table2 /> },
          ]}
        />
      }
    >
      {loading ? (
        <Skeleton className="h-[280px] w-full rounded-2xl" />
      ) : view === 'table' ? (
        <div className="overflow-hidden rounded-2xl border border-separator">
          <table className="w-full text-sm">
            <caption className="sr-only">Emails received and sent per day</caption>
            <thead>
              <tr className="bg-fill text-left text-xs font-semibold uppercase tracking-wide text-fg-2">
                <th scope="col" className="px-4 py-2.5">Day</th>
                <th scope="col" className="px-4 py-2.5 text-right">Received</th>
                <th scope="col" className="px-4 py-2.5 text-right">Sent</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.date} className="border-t border-separator">
                  <th scope="row" className="px-4 py-2.5 text-left font-medium text-fg">{r.full}</th>
                  <td className="px-4 py-2.5 text-right tabular-nums text-fg">{r.received.toLocaleString()}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-fg">{r.sent.toLocaleString()}</td>
                </tr>
              ))}
              <tr className="border-t border-separator bg-fill font-semibold">
                <th scope="row" className="px-4 py-2.5 text-left text-fg">Total</th>
                <td className="px-4 py-2.5 text-right tabular-nums text-fg">{totals.received.toLocaleString()}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-fg">{totals.sent.toLocaleString()}</td>
              </tr>
            </tbody>
          </table>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <ul className="flex flex-wrap items-center gap-x-5 gap-y-1" aria-label="Legend">
            {SERIES.map((s) => (
              <li key={s.key} className="flex items-center gap-2 text-[0.8125rem] text-fg-2">
                <span className="h-[3px] w-4 rounded-full" style={{ background: s.color }} aria-hidden />
                {s.label}
                <span className="font-semibold tabular-nums text-fg">{totals[s.key].toLocaleString()}</span>
              </li>
            ))}
          </ul>
          {empty ? (
            <CardEmpty>No emails this week for the current filters.</CardEmpty>
          ) : (
            <div className="h-[260px] w-full" role="img" aria-label={`Area chart: ${totals.received} received and ${totals.sent} sent this week. Switch to Table for exact values.`}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
                  <defs>
                    {SERIES.map((s) => (
                      <linearGradient key={s.key} id={`activity-${s.key}`} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={s.color} stopOpacity={0.16} />
                        <stop offset="100%" stopColor={s.color} stopOpacity={0.02} />
                      </linearGradient>
                    ))}
                  </defs>
                  <CartesianGrid vertical={false} stroke="var(--viz-grid)" />
                  <XAxis dataKey="day" tickLine={false} axisLine={{ stroke: 'var(--separator)' }} tick={{ fill: 'var(--text-secondary)', fontSize: 12 }} tickMargin={10} interval={0} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: 'var(--text-secondary)', fontSize: 12 }} width={44} />
                  <Tooltip
                    cursor={{ stroke: 'var(--viz-cursor)', strokeWidth: 1 }}
                    content={(p) => <ActivityTooltip active={p.active} payload={p.payload as TooltipLikeProps['payload']} />}
                    wrapperStyle={{ outline: 'none' }}
                  />
                  {SERIES.map((s) => (
                    <Area
                      key={s.key}
                      type="monotone"
                      dataKey={s.key}
                      name={s.label}
                      stroke={s.color}
                      strokeWidth={2}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      fill={`url(#activity-${s.key})`}
                      dot={false}
                      activeDot={{ r: 5, fill: s.color, stroke: 'var(--glass-strong)', strokeWidth: 2 }}
                      isAnimationActive={!reduce}
                      animationDuration={700}
                    />
                  ))}
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>
      )}
    </ChartCard>
  );
}
