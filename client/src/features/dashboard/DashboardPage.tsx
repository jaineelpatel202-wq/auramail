import { MotionConfig, motion } from 'motion/react';
import { CircleAlert, LayoutDashboard, Plus, RefreshCw } from 'lucide-react';
import { Button, EmptyState, GlassPanel, Spinner } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { useAccounts } from '@/lib/hooks';
import { useSettingsModal } from '@/lib/stores';
import { ActivityChart } from './ActivityChart';
import { AccountBreakdown, CategoryBreakdown, DomainList } from './Breakdowns';
import { FilterBar, WeekNavigator } from './FilterBar';
import { KpiTiles } from './KpiTiles';
import { enter, useReducedMotionSetting } from './motion';
import { SenderHeatmap } from './SenderHeatmap';
import { SenderRanking } from './SenderRanking';
import { SendersTable } from './SendersTable';
import { useDashboardFilters, useFilterOptions, useOverview } from './useDashboard';
import { weekLabel } from './weeks';
import './viz.css';

export function DashboardPage() {
  const reduced = useReducedMotionSetting();
  const openSettings = useSettingsModal((s) => s.openSettings);
  const accounts = useAccounts();
  const { filters, update, clearAll } = useDashboardFilters();
  const overview = useOverview(filters, (accounts.data?.length ?? 0) > 0);
  const options = useFilterOptions(filters, overview.data);

  if (accounts.isLoading) {
    return (
      <GlassPanel className="flex flex-1 items-center justify-center">
        <Spinner size={26} />
      </GlassPanel>
    );
  }

  if (!accounts.data?.length) {
    return (
      <GlassPanel className="flex flex-1 items-center justify-center">
        <EmptyState
          icon={<LayoutDashboard />}
          title="Your weekly overview lives here"
          description="Link an email account and AuraMail will chart who writes to you, when, and how your inboxes are doing — across every account at once."
          action={
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => openSettings('accounts', { add: '1' })}>
              Link an email account
            </Button>
          }
        />
      </GlassPanel>
    );
  }

  const data = overview.data;
  const loading = overview.isLoading && !data;
  const dimmed = overview.isPlaceholderData;
  const accountCount = data?.totals.accounts ?? accounts.data.length;
  const common = { data, loading, dimmed };

  return (
    <MotionConfig reducedMotion={reduced}>
      <div className="viz scroll-area -mx-1 flex-1 min-h-0 rounded-[var(--radius-xl)]">
        <div className="mx-auto flex w-full max-w-[1400px] flex-col gap-6 px-2 pb-12 pt-3 sm:px-4">
          {/* Header */}
          <motion.header {...enter(0)} className="flex flex-wrap items-end justify-between gap-4 px-1">
            <div className="flex min-w-0 flex-col gap-1">
              <h1 className="text-[1.75rem] font-semibold leading-tight tracking-[-0.025em] text-fg">Weekly overview</h1>
              <p className="text-sm text-fg-2">
                {filters.accountId ? 'One account' : `All ${accountCount} linked account${accountCount === 1 ? '' : 's'}`} · {data?.range.label || weekLabel(filters.week)}
                {overview.isFetching && !loading && <RefreshCw className="ml-2 inline size-3.5 animate-spin align-[-2px] text-fg-3" aria-label="Updating" />}
              </p>
            </div>
            <WeekNavigator week={filters.week} onChange={(week) => update({ week })} />
          </motion.header>

          {/* Filters — one row, scoping everything below */}
          <motion.div {...enter(1)} className="glass-strong sticky top-0 z-10 rounded-2xl px-3 py-3 sm:px-4">
            <FilterBar filters={filters} senders={options.senders} domains={options.domains} onChange={update} onClear={clearAll} />
          </motion.div>

          {overview.isError && !data ? (
            <GlassPanel className="flex flex-col items-center gap-3 px-6 py-12 text-center">
              <CircleAlert className="size-8 text-danger" />
              <div className="text-[0.9375rem] font-semibold text-fg">Couldn't load the overview</div>
              <p className="max-w-md text-sm text-fg-2">{errorMessage(overview.error)}</p>
              <Button onClick={() => overview.refetch()} icon={<RefreshCw className="size-4" />}>
                Try again
              </Button>
            </GlassPanel>
          ) : (
            <>
              <KpiTiles data={data} loading={loading} />

              <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
                <div className="flex min-w-0 xl:col-span-8">
                  <ActivityChart {...common} index={6} />
                </div>
                <div className="flex min-w-0 xl:col-span-4">
                  <AccountBreakdown {...common} index={7} selected={filters.accountId} onSelect={(v) => update({ account: v })} />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
                <div className="flex min-w-0 xl:col-span-5">
                  <SenderRanking {...common} index={8} selected={filters.sender} onSelect={(v) => update({ sender: v })} />
                </div>
                <div className="flex min-w-0 xl:col-span-7">
                  <SenderHeatmap {...common} index={9} week={filters.week} selected={filters.sender} onSelect={(v) => update({ sender: v })} />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                <CategoryBreakdown {...common} index={10} selected={filters.category} onSelect={(v) => update({ category: v })} />
                <DomainList {...common} index={11} selected={filters.domain} onSelect={(v) => update({ domain: v })} />
              </div>

              <SendersTable {...common} index={12} onFilterSender={(address) => update({ sender: address })} />
            </>
          )}
        </div>
      </div>
    </MotionConfig>
  );
}
