import { useEffect, useState } from 'react';
import { MotionConfig, motion } from 'motion/react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Activity, CircleAlert, CircleCheck, CirclePause, Plus, RefreshCw, Stethoscope } from 'lucide-react';
import type { AccountStatus } from '@shared/types';
import { Button, EmptyState, GlassPanel, Skeleton } from '@/components/ui';
import { errorMessage, get, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { useRealtimeConnected, useRealtimeEvent } from '@/lib/realtime';
import { useSettingsModal } from '@/lib/stores';
import { cn } from '@/lib/utils';
import { enter, useReducedMotionSetting } from '../dashboard/motion';
import '../dashboard/viz.css';
import { AccountStatusCard, type LiveProgress } from './AccountStatusCard';
import { accountHealth } from './StatePill';

/** Re-render every `ms` so relative times ("2 minutes ago") stay fresh. */
function useTick(ms: number) {
  const [, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

export function StatusPage() {
  useTick(15_000);
  const reduced = useReducedMotionSetting();
  const qc = useQueryClient();
  const live = useRealtimeConnected();
  const openSettings = useSettingsModal((s) => s.openSettings);
  const [progress, setProgress] = useState<Record<string, LiveProgress>>({});
  const [checking, setChecking] = useState<Set<string>>(new Set());

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: qk.status,
    queryFn: ({ signal }) => get<AccountStatus[]>('/status', undefined, signal),
    refetchInterval: live ? 120_000 : 20_000, // realtime keeps it fresh; poll faster if the stream is down
  });

  useRealtimeEvent('sync:progress', (e) => {
    setProgress((p) => ({ ...p, [e.accountId]: { done: e.done, total: e.total, folder: e.folder, phase: e.phase, at: Date.now() } }));
  });

  const putStatus = (next: AccountStatus) =>
    qc.setQueryData<AccountStatus[]>(qk.status, (prev) => (prev ? prev.map((s) => (s.accountId === next.accountId ? next : s)) : [next]));

  const check = async (accountId: string, quiet = false) => {
    setChecking((s) => new Set(s).add(accountId));
    try {
      const next = await post<AccountStatus>(`/status/${encodeURIComponent(accountId)}/check`);
      putStatus(next);
      if (!quiet) {
        const ok = next.imap.state !== 'error' && next.smtp.state !== 'error';
        if (ok) toast.success('Connection looks good', { description: next.email });
        else toast.error('Problems found', { description: next.imap.lastError ?? next.smtp.lastError ?? next.email });
      }
    } catch (err) {
      toast.error('Check failed', { description: errorMessage(err) });
    } finally {
      setChecking((s) => {
        const n = new Set(s);
        n.delete(accountId);
        return n;
      });
    }
  };

  const sync = useMutation({
    mutationFn: (accountId: string) => post<{ ok: boolean }>(`/accounts/${encodeURIComponent(accountId)}/sync`),
    onSuccess: (_r, accountId) => {
      const s = data?.find((x) => x.accountId === accountId);
      toast.success('Sync started', { description: s?.email });
      qc.setQueryData<AccountStatus[]>(qk.status, (prev) => prev?.map((x) => (x.accountId === accountId ? { ...x, sync: { ...x.sync, inProgress: true } } : x)));
    },
    onError: (err) => toast.error('Couldn’t start sync', { description: errorMessage(err) }),
  });

  const checkAll = async () => {
    if (!data) return;
    await Promise.all(data.map((s) => check(s.accountId, true)));
    const latest = qc.getQueryData<AccountStatus[]>(qk.status) ?? [];
    const bad = latest.filter((s) => accountHealth(s) === 'attention').length;
    if (bad) toast.error(`${bad} account${bad === 1 ? '' : 's'} need${bad === 1 ? 's' : ''} attention`);
    else toast.success('All connections look good');
  };

  if (isLoading) {
    return (
      <div className="scroll-area -mx-1 flex-1 min-h-0">
        <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-2 pb-12 pt-3 sm:px-4">
          <Skeleton className="h-[132px] w-full rounded-[var(--radius-xl)]" />
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-[360px] w-full rounded-[var(--radius-xl)]" />
          ))}
        </div>
      </div>
    );
  }

  if (isError && !data) {
    return (
      <GlassPanel className="flex flex-1 items-center justify-center">
        <EmptyState
          icon={<CircleAlert />}
          title="Couldn’t load connection status"
          description={errorMessage(error)}
          action={
            <Button onClick={() => refetch()} icon={<RefreshCw className="size-4" />}>
              Try again
            </Button>
          }
        />
      </GlassPanel>
    );
  }

  const statuses = [...(data ?? [])];
  if (statuses.length === 0) {
    return (
      <GlassPanel className="flex flex-1 items-center justify-center">
        <EmptyState
          icon={<Activity />}
          title="No accounts to monitor yet"
          description="Link an IMAP/SMTP account and this page will show its live connection, sending and sync health."
          action={
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => openSettings('accounts', { add: '1' })}>
              Link an email account
            </Button>
          }
        />
      </GlassPanel>
    );
  }

  const healths = statuses.map((s) => {
    const lp = progress[s.accountId];
    const liveSyncing = !!lp && lp.done < lp.total && Date.now() - lp.at < 30_000;
    return accountHealth(s, liveSyncing);
  });
  const attention = healths.filter((h) => h === 'attention').length;
  const working = healths.filter((h) => h === 'working').length;
  const paused = healths.filter((h) => h === 'paused').length;

  const summary =
    attention > 0
      ? { tone: 'danger' as const, icon: <CircleAlert />, title: `${attention} account${attention === 1 ? ' needs' : 's need'} attention`, text: 'Open the account below to see the exact error from the server.' }
      : working > 0
        ? { tone: 'info' as const, icon: <RefreshCw className="animate-spin [animation-duration:2.4s]" />, title: `Syncing ${working} account${working === 1 ? '' : 's'}`, text: 'Everything is connected — new mail is being downloaded.' }
        : paused === statuses.length
          ? { tone: 'neutral' as const, icon: <CirclePause />, title: 'Sync is paused', text: 'Turn sync back on for an account in Settings → Linked accounts.' }
          : { tone: 'success' as const, icon: <CircleCheck />, title: 'All systems operational', text: `${statuses.length} account${statuses.length === 1 ? '' : 's'} connected for receiving and sending.` };

  const toneClass = { danger: 'bg-danger/12 text-danger', info: 'bg-info/12 text-info', success: 'bg-success/12 text-success', neutral: 'bg-fill-active text-fg-2' }[summary.tone];

  return (
    <MotionConfig reducedMotion={reduced}>
      <div className="scroll-area -mx-1 flex-1 min-h-0 rounded-[var(--radius-xl)]">
        <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-5 px-2 pb-12 pt-3 sm:px-4">
          {/* Overall health */}
          <motion.section {...enter(0)} className="glass-strong relative flex flex-wrap items-center justify-between gap-5 rounded-[var(--radius-xl)] p-5 sm:p-6" aria-live="polite">
            <div className="flex min-w-0 items-center gap-4">
              <span className={cn('relative flex size-14 shrink-0 items-center justify-center rounded-2xl [&_svg]:size-7', toneClass)}>
                {summary.tone === 'success' && <span className="pulse-ring absolute inset-3 rounded-2xl opacity-40" aria-hidden />}
                <span className="relative">{summary.icon}</span>
              </span>
              <div className="flex min-w-0 flex-col gap-0.5">
                <h1 className="text-[1.375rem] font-semibold leading-tight tracking-[-0.02em] text-fg">{summary.title}</h1>
                <p className="text-sm text-fg-2">{summary.text}</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className={cn('inline-flex h-8 items-center gap-2 rounded-full px-3 text-[0.8125rem] font-semibold', live ? 'bg-success/12 text-success' : 'bg-warning/14 text-warning')}
                title={live ? 'Status changes stream in instantly' : 'Live updates are reconnecting — refreshing periodically instead'}
              >
                <span className={cn('size-2 rounded-full', live ? 'pulse-ring bg-success' : 'animate-pulse bg-warning')} aria-hidden />
                {live ? 'Live updates' : 'Reconnecting…'}
              </span>
              <Button size="sm" variant="secondary" icon={<RefreshCw className={cn('size-4', isFetching && 'animate-spin')} />} onClick={() => refetch()} aria-label="Refresh status">
                Refresh
              </Button>
              <Button size="sm" variant="primary" icon={<Stethoscope className="size-4" />} loading={checking.size > 0} onClick={checkAll}>
                Check all
              </Button>
            </div>
          </motion.section>

          {statuses.map((s, i) => (
            <AccountStatusCard
              key={s.accountId}
              status={s}
              index={i}
              live={progress[s.accountId] ?? null}
              checking={checking.has(s.accountId)}
              syncing={sync.isPending && sync.variables === s.accountId}
              onCheck={() => check(s.accountId)}
              onSync={() => sync.mutate(s.accountId)}
              onEdit={() => openSettings('accounts', { accountId: s.accountId })}
            />
          ))}
        </div>
      </div>
    </MotionConfig>
  );
}
