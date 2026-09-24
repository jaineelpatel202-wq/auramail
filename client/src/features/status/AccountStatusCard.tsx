import type { ReactNode } from 'react';
import { motion } from 'motion/react';
import { ArrowDownToLine, CircleAlert, FolderTree, Gauge, HardDrive, Pencil, RefreshCw, Send, Stethoscope, Timer } from 'lucide-react';
import type { AccountStatus } from '@shared/types';
import { Button, IconButton } from '@/components/ui';
import { cn, formatFullDate, timeAgo } from '@/lib/utils';
import { enter } from '../dashboard/motion';
import { IMAP_META, SMTP_META, StatePill, accountHealth } from './StatePill';

export interface LiveProgress {
  done: number;
  total: number;
  folder: string;
  /** 'older' while walking back through history — a long job worth naming */
  phase?: 'new' | 'older';
  at: number;
}

function relative(ms: number | null, fallback = 'Never'): string {
  return ms ? timeAgo(ms) : fallback;
}

function Metric({ icon, label, value, title }: { icon: ReactNode; label: string; value: ReactNode; title?: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5" title={title}>
      <dt className="flex items-center gap-1.5 text-xs font-medium text-fg-2 [&_svg]:size-3.5 [&_svg]:text-fg-3">
        {icon}
        {label}
      </dt>
      <dd className="truncate text-sm font-semibold text-fg">{value}</dd>
    </div>
  );
}

function Latency({ ms }: { ms: number | null }) {
  if (ms === null) return <span className="text-fg-3">—</span>;
  // Bars fill with speed; the value is always printed, the bars are decoration.
  const level = ms < 150 ? 3 : ms < 600 ? 2 : 1;
  return (
    <span className="inline-flex items-center gap-2">
      <span className="tabular-nums">{ms.toLocaleString()} ms</span>
      <span className="flex items-end gap-[2px]" aria-hidden>
        {[1, 2, 3].map((b) => (
          <span key={b} className={cn('w-[3px] rounded-full', b <= level ? 'bg-fg-2' : 'bg-fill-active')} style={{ height: 4 + b * 3 }} />
        ))}
      </span>
    </span>
  );
}

function ErrorCallout({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-danger/25 bg-danger/8 px-3 py-2.5 text-[0.8125rem] leading-snug text-fg" role="alert">
      <CircleAlert className="mt-px size-4 shrink-0 text-danger" />
      <span className="min-w-0 break-words">{children}</span>
    </div>
  );
}

function ProtocolPanel({ title, icon, pill, host, children, error }: { title: string; icon: ReactNode; pill: ReactNode; host: string; children: ReactNode; error: string | null }) {
  return (
    <section className="flex min-w-0 flex-col gap-4 rounded-2xl bg-fill p-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-xl bg-glass-strong text-fg shadow-[0_1px_2px_rgba(15,23,42,0.08)] [&_svg]:size-4">{icon}</span>
          <div className="flex min-w-0 flex-col leading-tight">
            <h3 className="text-sm font-semibold text-fg">{title}</h3>
            <span className="truncate font-mono text-xs text-fg-2">{host || 'No host configured'}</span>
          </div>
        </div>
        {pill}
      </header>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">{children}</dl>
      {error && <ErrorCallout>{error}</ErrorCallout>}
    </section>
  );
}

export function AccountStatusCard({
  status: s,
  index,
  live,
  onCheck,
  onSync,
  onEdit,
  checking,
  syncing,
}: {
  status: AccountStatus;
  index: number;
  live: LiveProgress | null;
  onCheck: () => void;
  onSync: () => void;
  onEdit: () => void;
  checking: boolean;
  syncing: boolean;
}) {
  const liveActive = !!live && live.total > 0 && live.done < live.total && Date.now() - live.at < 30_000 && (!s.sync.lastSyncAt || s.sync.lastSyncAt < live.at);
  const progress = liveActive ? live : s.sync.inProgress ? s.sync.progress : null;
  const inProgress = s.sync.inProgress || liveActive;
  const pct = progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : null;
  const health = accountHealth(s, liveActive);
  const imapMeta = inProgress && s.imap.state !== 'error' ? IMAP_META.syncing : IMAP_META[s.imap.state];

  return (
    <motion.article {...enter(index + 1)} className="glass depth-card flex flex-col gap-5 rounded-[var(--radius-xl)] p-5 sm:p-6" aria-labelledby={`acct-${s.accountId}`}>
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3.5">
          <span className="relative flex size-11 shrink-0 items-center justify-center rounded-2xl text-base font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_8px_18px_-10px_rgba(15,23,42,0.5)]" style={{ background: s.color }}>
            {(s.displayName || s.email).slice(0, 1).toUpperCase()}
            <span
              className={cn(
                'absolute -bottom-1 -right-1 size-3.5 rounded-full border-[2.5px] border-[var(--glass-strong)]',
                health === 'healthy' ? 'bg-success' : health === 'working' ? 'bg-info' : health === 'paused' ? 'bg-fg-3' : 'bg-danger',
              )}
              aria-hidden
            />
          </span>
          <div className="flex min-w-0 flex-col">
            <h2 id={`acct-${s.accountId}`} className="truncate text-[1.0625rem] font-semibold tracking-tight text-fg">
              {s.displayName || s.email}
            </h2>
            <span className="truncate text-[0.8125rem] text-fg-2">{s.email}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="secondary" icon={<Stethoscope className="size-4" />} loading={checking} onClick={onCheck}>
            Check now
          </Button>
          <Button size="sm" variant="secondary" icon={<RefreshCw className={cn('size-4', inProgress && 'animate-spin')} />} disabled={syncing} onClick={onSync}>
            {inProgress ? 'Syncing…' : 'Sync now'}
          </Button>
          <IconButton label="Edit account" onClick={onEdit}>
            <Pencil />
          </IconButton>
        </div>
      </header>

      {/* Protocols */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <ProtocolPanel title="Incoming · IMAP" icon={<ArrowDownToLine />} host={s.imap.host} pill={<StatePill meta={imapMeta} />} error={s.imap.lastError}>
          <Metric icon={<Gauge />} label="Latency" value={<Latency ms={s.imap.latencyMs} />} />
          <Metric icon={<Timer />} label="Push (IDLE)" value={s.imap.idleSupported ? 'Supported' : 'Polling'} title={s.imap.idleSupported ? 'The server pushes new mail instantly' : 'The server has no IDLE — AuraMail polls on a schedule'} />
          <Metric icon={<RefreshCw />} label="Last connected" value={relative(s.imap.lastConnectedAt)} title={s.imap.lastConnectedAt ? formatFullDate(s.imap.lastConnectedAt) : undefined} />
          <Metric icon={<ArrowDownToLine />} label="Last event" value={relative(s.imap.lastEventAt, 'None yet')} title={s.imap.lastEventAt ? formatFullDate(s.imap.lastEventAt) : undefined} />
        </ProtocolPanel>
        <ProtocolPanel title="Outgoing · SMTP" icon={<Send />} host={s.smtp.host} pill={<StatePill meta={checking && s.smtp.state !== 'error' ? SMTP_META.checking : SMTP_META[s.smtp.state]} />} error={s.smtp.lastError}>
          <Metric icon={<Gauge />} label="Latency" value={<Latency ms={s.smtp.latencyMs} />} />
          <Metric icon={<Stethoscope />} label="Last checked" value={relative(s.smtp.lastCheckedAt)} title={s.smtp.lastCheckedAt ? formatFullDate(s.smtp.lastCheckedAt) : undefined} />
        </ProtocolPanel>
      </div>

      {/* Sync */}
      <section className="flex flex-col gap-3" aria-label="Sync">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 px-1 sm:grid-cols-4">
          <Metric icon={<RefreshCw />} label="Last sync" value={relative(s.sync.lastSyncAt)} title={s.sync.lastSyncAt ? formatFullDate(s.sync.lastSyncAt) : undefined} />
          <Metric
            icon={<Timer />}
            label="Next sync"
            value={inProgress ? 'Now' : s.sync.nextSyncAt ? (s.sync.nextSyncAt <= Date.now() ? 'Any moment' : timeAgo(s.sync.nextSyncAt)) : s.imap.idleSupported ? 'On new mail' : '—'}
            title={s.sync.nextSyncAt ? formatFullDate(s.sync.nextSyncAt) : undefined}
          />
          <Metric icon={<HardDrive />} label="Messages stored" value={<span className="tabular-nums">{s.sync.messagesStored.toLocaleString()}</span>} />
          <Metric icon={<FolderTree />} label="Folders" value={<span className="tabular-nums">{s.sync.folderCount.toLocaleString()}</span>} />
        </dl>
        {inProgress && (
          <div className="flex flex-col gap-1.5 rounded-xl bg-fill px-3.5 py-3" role="progressbar" aria-label="Sync progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct ?? undefined}>
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="min-w-0 truncate font-medium text-fg-2">
                {progress?.phase === 'older' ? 'Downloading older mail in' : 'Syncing'}
                {progress?.folder ? <span className="font-semibold text-fg"> {progress.folder}</span> : '…'}
              </span>
              {progress && progress.total > 0 && (
                <span className="shrink-0 font-semibold tabular-nums text-fg">
                  {progress.done.toLocaleString()} / {progress.total.toLocaleString()}
                </span>
              )}
            </div>
            <div className="relative h-1.5 overflow-hidden rounded-full bg-fill-active">
              {pct !== null ? (
                <motion.div className="absolute inset-y-0 left-0 rounded-full bg-accent" initial={false} animate={{ width: `${Math.max(3, pct)}%` }} transition={{ type: 'spring', stiffness: 200, damping: 30 }} />
              ) : (
                <div className="shimmer-bar absolute inset-y-0 left-0 w-2/5 rounded-full bg-accent" />
              )}
            </div>
          </div>
        )}
      </section>
    </motion.article>
  );
}
