import { motion } from 'motion/react';
import { Check, Globe } from 'lucide-react';
import type { DashboardOverview, MailCategory } from '@shared/types';
import { Badge, Skeleton, type BadgeTone } from '@/components/ui';
import { CATEGORY_META, cn } from '@/lib/utils';
import { CardEmpty, ChartCard } from './ChartCard';
import { ColorDot } from './FilterPicker';
import { softSpring } from './motion';

function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}

/* ───────── By account: part-to-whole share bar + per-account rows ───────── */

export function AccountBreakdown({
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
  onSelect: (accountId: string | undefined) => void;
}) {
  const accounts = [...(data?.byAccount ?? [])].sort((a, b) => b.received - a.received);
  const total = accounts.reduce((s, a) => s + a.received, 0);
  const maxBoth = Math.max(1, ...accounts.flatMap((a) => [a.received, a.sent]));
  return (
    <ChartCard index={index} id="by-account" title="By account" description="Share of received mail per linked account" dimmed={dimmed} className="viz">
      {loading ? (
        <ListSkeleton rows={4} />
      ) : accounts.length === 0 ? (
        <CardEmpty>No accounts in this view.</CardEmpty>
      ) : (
        <div className="flex flex-col gap-5">
          {total > 0 && accounts.length > 1 && (
            <div className="flex h-3 w-full gap-[2px] overflow-hidden rounded-full" role="img" aria-label={accounts.map((a) => `${a.displayName || a.email}: ${Math.round((a.received / total) * 100)}%`).join(', ')}>
              {accounts
                .filter((a) => a.received > 0)
                .map((a, i) => (
                  <motion.span
                    key={a.accountId}
                    className="h-full first:rounded-l-full last:rounded-r-full"
                    style={{ background: a.color }}
                    initial={{ flexGrow: 0 }}
                    animate={{ flexGrow: a.received, opacity: selected && selected !== a.accountId ? 0.35 : 1 }}
                    transition={{ ...softSpring, delay: 0.06 * i }}
                  />
                ))}
            </div>
          )}
          <ul className="flex flex-col gap-1">
            {accounts.map((a) => {
              const isSel = selected === a.accountId;
              const share = total ? Math.round((a.received / total) * 100) : 0;
              return (
                <li key={a.accountId}>
                  <button
                    type="button"
                    onClick={() => onSelect(isSel ? undefined : a.accountId)}
                    aria-pressed={isSel}
                    className={cn('flex w-full flex-col gap-2 rounded-xl px-3 py-2.5 text-left transition-colors', isSel ? 'bg-accent-soft' : 'hover:bg-fill-hover')}
                  >
                    <span className="flex w-full items-center gap-2.5">
                      <ColorDot color={a.color} />
                      <span className="flex min-w-0 flex-1 flex-col leading-tight">
                        <span className={cn('truncate text-[0.8125rem] font-semibold', isSel ? 'text-accent-text' : 'text-fg')}>{a.displayName || a.email}</span>
                        {a.displayName && <span className="truncate text-xs text-fg-2">{a.email}</span>}
                      </span>
                      {isSel && <Check className="size-4 text-accent-text" strokeWidth={2.6} />}
                      <span className="text-right text-lg font-semibold leading-none tracking-tight text-fg">{share}%</span>
                    </span>
                    <span className="grid w-full grid-cols-[4.5rem_minmax(0,1fr)_2.5rem] items-center gap-x-2 gap-y-1 pl-5 text-xs text-fg-2">
                      <span>Received</span>
                      <MiniBar value={a.received} max={maxBoth} color="var(--viz-received)" />
                      <span className="text-right font-semibold tabular-nums text-fg">{a.received.toLocaleString()}</span>
                      <span>Sent</span>
                      <MiniBar value={a.sent} max={maxBoth} color="var(--viz-sent)" />
                      <span className="text-right font-semibold tabular-nums text-fg">{a.sent.toLocaleString()}</span>
                      <span>Unread</span>
                      <span className="col-span-2 text-right font-semibold tabular-nums text-fg">{a.unread.toLocaleString()}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </ChartCard>
  );
}

function MiniBar({ value, max, color }: { value: number; max: number; color: string }) {
  return (
    <span className="relative h-1.5 overflow-hidden rounded-full bg-fill">
      <motion.span className="absolute inset-y-0 left-0 rounded-full" style={{ background: color }} initial={{ width: 0 }} animate={{ width: `${(value / max) * 100}%` }} transition={softSpring} />
    </span>
  );
}

/* ───────── Ranked list (categories, domains) ───────── */

interface RankItem {
  key: string;
  label: React.ReactNode;
  plain: string;
  count: number;
}

function RankList({ items, selected, onSelect, noun }: { items: RankItem[]; selected?: string; onSelect: (key: string | undefined) => void; noun: string }) {
  const max = Math.max(1, ...items.map((i) => i.count));
  const total = items.reduce((s, i) => s + i.count, 0);
  return (
    <ol className="flex flex-col gap-0.5" aria-label={`${noun} ranked by emails`}>
      {items.map((it, i) => {
        const isSel = selected === it.key;
        return (
          <li key={it.key}>
            <button
              type="button"
              onClick={() => onSelect(isSel ? undefined : it.key)}
              aria-pressed={isSel}
              aria-label={`${it.plain}: ${it.count} emails${isSel ? ', filter active' : ''}`}
              className={cn('grid w-full grid-cols-[minmax(0,10rem)_minmax(0,1fr)_3.5rem] items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors', isSel ? 'bg-accent-soft' : 'hover:bg-fill-hover')}
            >
              <span className="flex min-w-0 items-center gap-2">{it.label}</span>
              <span className="relative h-2 overflow-hidden rounded-full bg-fill">
                <motion.span
                  className="absolute inset-y-0 left-0 rounded-full"
                  style={{ background: 'var(--viz-received)', opacity: selected && !isSel ? 0.35 : 1 }}
                  initial={{ width: 0 }}
                  animate={{ width: `${Math.max(2, (it.count / max) * 100)}%` }}
                  transition={{ ...softSpring, delay: 0.04 * i }}
                />
              </span>
              <span className="flex items-baseline justify-end gap-1.5">
                <span className="text-[0.8125rem] font-semibold tabular-nums text-fg">{it.count.toLocaleString()}</span>
                <span className="w-8 text-right text-xs tabular-nums text-fg-3">{total ? Math.round((it.count / total) * 100) : 0}%</span>
              </span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}

export function CategoryBreakdown({ data, loading, dimmed, index, selected, onSelect }: { data: DashboardOverview | undefined; loading: boolean; dimmed: boolean; index: number; selected?: MailCategory; onSelect: (c: string | undefined) => void }) {
  const items: RankItem[] = [...(data?.byCategory ?? [])]
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count)
    .map((c) => {
      const meta = CATEGORY_META[c.category] ?? { label: c.category, tone: 'neutral' };
      return { key: c.category, plain: meta.label, count: c.count, label: <Badge tone={meta.tone as BadgeTone}>{meta.label}</Badge> };
    });
  return (
    <ChartCard index={index} id="by-category" title="By category" description="How this week's mail was sorted" dimmed={dimmed} className="viz">
      {loading ? <ListSkeleton /> : items.length === 0 ? <CardEmpty>No categorised mail this week.</CardEmpty> : <RankList items={items} selected={selected} onSelect={onSelect} noun="Categories" />}
    </ChartCard>
  );
}

export function DomainList({ data, loading, dimmed, index, selected, onSelect }: { data: DashboardOverview | undefined; loading: boolean; dimmed: boolean; index: number; selected?: string; onSelect: (d: string | undefined) => void }) {
  const items: RankItem[] = (data?.byDomain ?? []).slice(0, 8).map((d) => ({
    key: d.domain,
    plain: d.domain,
    count: d.count,
    label: (
      <>
        <span className="flex size-6 shrink-0 items-center justify-center rounded-lg bg-fill text-fg-2">
          <Globe className="size-3.5" />
        </span>
        <span className="truncate text-[0.8125rem] font-medium text-fg">{d.domain}</span>
      </>
    ),
  }));
  return (
    <ChartCard index={index} id="by-domain" title="Top domains" description="Organisations writing to you most" dimmed={dimmed} className="viz">
      {loading ? <ListSkeleton /> : items.length === 0 ? <CardEmpty>No domains yet this week.</CardEmpty> : <RankList items={items} selected={selected} onSelect={onSelect} noun="Domains" />}
    </ChartCard>
  );
}
