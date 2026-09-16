import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { ArrowDownRight, ArrowUpRight, Inbox, Mail, MessageSquareReply, Minus, Paperclip, Send, ShieldCheck } from 'lucide-react';
import type { DashboardOverview } from '@shared/types';
import { Skeleton } from '@/components/ui';
import { useTilt } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { enter } from './motion';

function compact(n: number): string {
  if (n < 10_000) return n.toLocaleString();
  return new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
}

function Delta({ current, previous }: { current: number; previous: number }) {
  if (previous === 0 && current === 0) return <span className="text-[0.8125rem] text-fg-3">No mail last week either</span>;
  if (previous === 0) return <span className="text-[0.8125rem] text-fg-2">New activity vs last week</span>;
  const pct = Math.round(((current - previous) / previous) * 100);
  const Icon = pct > 0 ? ArrowUpRight : pct < 0 ? ArrowDownRight : Minus;
  return (
    <span className="inline-flex items-center gap-1 text-[0.8125rem] text-fg-2" aria-label={`${pct > 0 ? 'Up' : pct < 0 ? 'Down' : 'Unchanged'} ${Math.abs(pct)}% versus last week`}>
      <span className={cn('inline-flex items-center gap-0.5 rounded-md px-1.5 py-px font-semibold text-fg', pct === 0 ? 'bg-fill' : 'bg-fill-active')}>
        <Icon className="size-3.5" strokeWidth={2.4} />
        {Math.abs(pct)}%
      </span>
      vs last week
    </span>
  );
}

/** 7-point sparkline (de-emphasised, current series color). Pure SVG — no axes, no hover (the activity chart carries values). */
function Sparkline({ values, color }: { values: number[]; color: string }) {
  if (values.length < 2) return null;
  const w = 96;
  const h = 32;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 3 - (v / max) * (h - 6)] as const);
  const line = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${w},${h} L0,${h} Z`;
  const [lx, ly] = pts[pts.length - 1];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="overflow-visible" aria-hidden>
      <path d={area} fill={color} fillOpacity={0.1} />
      <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={lx} cy={ly} r={4} fill={color} stroke="var(--glass-strong)" strokeWidth={2} />
    </svg>
  );
}

function Tile({ index, icon, label, value, footer, spark, highlight }: { index: number; icon: ReactNode; label: string; value: number; footer: ReactNode; spark?: ReactNode; highlight?: boolean }) {
  const tilt = useTilt<HTMLDivElement>(7);
  return (
    <motion.div {...enter(index)} className="min-w-0">
      <div
        ref={tilt.ref}
        onMouseMove={tilt.onMouseMove}
        onMouseLeave={tilt.onMouseLeave}
        className={cn('tilt glass depth-card relative flex h-full flex-col gap-3 rounded-[var(--radius-xl)] p-5', highlight && 'glass-strong')}
      >
        {highlight && (
          <span aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]">
            <span className="absolute -right-10 -top-12 size-36 rounded-full bg-accent-soft blur-2xl" />
          </span>
        )}
        <div className="relative flex items-center justify-between gap-2">
          <span className="flex items-center gap-2 text-[0.8125rem] font-medium text-fg-2">
            <span className="flex size-8 items-center justify-center rounded-xl bg-fill text-fg [&_svg]:size-4">{icon}</span>
            {label}
          </span>
        </div>
        <div className="relative flex items-end justify-between gap-3">
          <span className="text-[2.125rem] font-semibold leading-none tracking-[-0.03em] text-fg">{compact(value)}</span>
          {spark}
        </div>
        <div className="relative min-h-5">
          {footer}
        </div>
      </div>
    </motion.div>
  );
}

export function KpiTiles({ data, loading }: { data: DashboardOverview | undefined; loading: boolean }) {
  if (loading || !data) {
    return (
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 2xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="glass flex h-[148px] flex-col gap-4 rounded-[var(--radius-xl)] p-5">
            <Skeleton className="h-8 w-28" />
            <Skeleton className="h-9 w-20" />
            <Skeleton className="h-4 w-32" />
          </div>
        ))}
      </div>
    );
  }
  const t = data.totals;
  const pct = (n: number) => (t.received ? Math.round((n / t.received) * 100) : 0);
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 2xl:grid-cols-6">
      <Tile
        index={0}
        highlight
        icon={<Inbox />}
        label="Received"
        value={t.received}
        footer={<Delta current={t.received} previous={data.previousTotals.received} />}
        spark={<Sparkline values={data.byDay.map((d) => d.received)} color="var(--viz-received)" />}
      />
      <Tile
        index={1}
        icon={<Send />}
        label="Sent"
        value={t.sent}
        footer={<Delta current={t.sent} previous={data.previousTotals.sent} />}
        spark={<Sparkline values={data.byDay.map((d) => d.sent)} color="var(--viz-sent)" />}
      />
      <Tile index={2} icon={<Mail />} label="Unread" value={t.unread} footer={<span className="text-[0.8125rem] text-fg-2">{t.received ? `${pct(t.unread)}% of received` : 'Nothing waiting'}</span>} />
      <Tile index={3} icon={<MessageSquareReply />} label="Follow-ups" value={t.followUps} footer={<span className="text-[0.8125rem] text-fg-2">Replies in ongoing threads</span>} />
      <Tile index={4} icon={<Paperclip />} label="With attachments" value={t.withAttachments} footer={<span className="text-[0.8125rem] text-fg-2">{t.received ? `${pct(t.withAttachments)}% of received` : 'No files this week'}</span>} />
      <Tile index={5} icon={<ShieldCheck />} label="Spam blocked" value={t.spam} footer={<span className="text-[0.8125rem] text-fg-2">Kept out of your inbox</span>} />
    </div>
  );
}
