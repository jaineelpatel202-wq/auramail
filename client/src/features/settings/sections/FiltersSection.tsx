import { useEffect, useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Reorder, useDragControls } from 'motion/react';
import { ArrowDown, ArrowUp, GripVertical, ListFilter, Pencil, Play, Plus, RefreshCw, Trash2, Zap } from 'lucide-react';
import { toast } from 'sonner';
import type { Account, Folder, MailFilter } from '@shared/types';
import { Button, EmptyState, IconButton, Switch, useConfirm } from '@/components/ui';
import { del, errorMessage, patch, post } from '@/lib/api';
import { useAccounts, useFolders } from '@/lib/hooks';
import { qk } from '@/lib/queryKeys';
import { useSettingsModal } from '@/lib/stores';
import { cn, timeAgo } from '@/lib/utils';
import type { SectionProps } from '../SettingsWindow';
import { useFilters } from '../data';
import { Callout, LoadError, RowsSkeleton, SectionPage, SettingsCard } from '../components/kit';
import { trackSave } from '../components/saveStatus';
import { FilterBuilder, type FilterSeed } from '../components/FilterBuilder';
import { FilterSentence } from '../components/filterText';

export function FiltersSection({ params }: SectionProps) {
  const filters = useFilters();
  const { data: accounts = [] } = useAccounts();
  const { data: folders = [] } = useFolders();
  const qc = useQueryClient();
  const [order, setOrder] = useState<string[]>([]);
  const [seed, setSeed] = useState<FilterSeed | null>(null);
  const [builderOpen, setBuilderOpen] = useState(false);

  useEffect(() => {
    if (filters.data) setOrder(filters.data.map((f) => f.id));
  }, [filters.data]);

  const openBuilder = (s: FilterSeed) => {
    setSeed(s);
    setBuilderOpen(true);
  };

  // Deep links: { filterId } edits; { new: '1', accountId?, sender?, domain?, subject? } creates prefilled.
  useEffect(() => {
    if (params.new === '1') openBuilder({ accountId: params.accountId ?? null, sender: params.sender, domain: params.domain, subject: params.subject });
    if (params.filterId && filters.data) {
      const f = filters.data.find((x) => x.id === params.filterId);
      if (f) openBuilder({ filter: f });
    }
    if (params.new || (params.filterId && filters.data)) useSettingsModal.setState({ params: {} });
  }, [params.new, params.filterId, params.accountId, params.sender, params.domain, params.subject, filters.data]);

  const byId = new Map((filters.data ?? []).map((f) => [f.id, f]));
  const ordered = order.map((id) => byId.get(id)).filter((f): f is MailFilter => !!f);

  const commitOrder = async (ids: string[]) => {
    const current = (filters.data ?? []).map((f) => f.id);
    if (ids.join() === current.join()) return;
    try {
      const next = await trackSave(post<MailFilter[]>('/filters/reorder', { ids }));
      qc.setQueryData(qk.filters, next);
    } catch (err) {
      toast.error('Couldn’t reorder filters', { description: errorMessage(err) });
      setOrder(current);
    }
  };

  const move = (id: string, dir: -1 | 1) => {
    const idx = order.indexOf(id);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= order.length) return;
    const next = order.slice();
    [next[idx], next[target]] = [next[target], next[idx]];
    setOrder(next);
    void commitOrder(next);
  };

  return (
    <SectionPage
      id="filters"
      actions={
        ordered.length > 0 && (
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => openBuilder({})}>
            New filter
          </Button>
        )
      }
    >
      <Callout icon={<Zap />} title="Runs automatically during sync">
        Every new message is checked against your enabled filters from top to bottom as it arrives. Drag to change priority. To sort mail you already have, use <span className="font-medium text-fg">Run now</span>.
      </Callout>

      {filters.isLoading ? (
        <RowsSkeleton rows={3} />
      ) : filters.error ? (
        <LoadError error={filters.error} onRetry={() => filters.refetch()} what="filters" />
      ) : ordered.length === 0 ? (
        <SettingsCard>
          <EmptyState
            icon={<ListFilter />}
            title="No filters yet"
            description="For example: if the sender is billing@acme-corp.com, move it to Clients / Acme and mark it as read."
            action={
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => openBuilder({})}>
                Create your first filter
              </Button>
            }
            className="py-14"
          />
        </SettingsCard>
      ) : (
        <SettingsCard className="p-1.5">
          <Reorder.Group axis="y" values={order} onReorder={setOrder} as="ol" className="flex flex-col gap-1" aria-label="Filters in priority order">
            {ordered.map((f, i) => (
              <FilterRow
                key={f.id}
                filter={f}
                index={i}
                count={ordered.length}
                accounts={accounts}
                folders={folders}
                onEdit={() => openBuilder({ filter: f })}
                onMove={(dir) => move(f.id, dir)}
                onDragEnd={() => commitOrder(order)}
              />
            ))}
          </Reorder.Group>
        </SettingsCard>
      )}

      <FilterBuilder open={builderOpen} seed={seed} accounts={accounts} folders={folders} onClose={() => setBuilderOpen(false)} />
    </SectionPage>
  );
}

function FilterRow({
  filter,
  index,
  count,
  accounts,
  folders,
  onEdit,
  onMove,
  onDragEnd,
}: {
  filter: MailFilter;
  index: number;
  count: number;
  accounts: Account[];
  folders: Folder[];
  onEdit: () => void;
  onMove: (dir: -1 | 1) => void;
  onDragEnd: () => void;
}) {
  const controls = useDragControls();
  const switchId = useId();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [running, setRunning] = useState(false);
  const account = filter.accountId ? accounts.find((a) => a.id === filter.accountId) : null;

  const setEnabled = (enabled: boolean) => {
    qc.setQueryData<MailFilter[]>(qk.filters, (prev) => prev?.map((f) => (f.id === filter.id ? { ...f, enabled } : f)));
    trackSave(patch<MailFilter>(`/filters/${filter.id}`, { enabled })).catch((err) => {
      toast.error('Couldn’t update the filter', { description: errorMessage(err) });
      qc.invalidateQueries({ queryKey: qk.filters });
    });
  };

  const run = async () => {
    const ok = await confirm({
      title: `Run “${filter.name}” on existing mail?`,
      description: `Its actions will be applied to every matching message already in ${account ? account.email : 'all your accounts'}.`,
      confirmLabel: 'Run now',
    });
    if (!ok) return;
    setRunning(true);
    try {
      const r = await post<{ matched: number; affected: number }>(`/filters/${filter.id}/run`, {});
      toast.success(r.affected ? `Applied to ${r.affected.toLocaleString()} message${r.affected === 1 ? '' : 's'}` : 'No existing messages matched', { description: r.matched ? `${r.matched.toLocaleString()} matched “${filter.name}”.` : undefined });
      qc.invalidateQueries({ queryKey: qk.filters });
      qc.invalidateQueries({ queryKey: qk.messagesAll });
      qc.invalidateQueries({ queryKey: qk.folders });
    } catch (err) {
      toast.error('Couldn’t run the filter', { description: errorMessage(err) });
    } finally {
      setRunning(false);
    }
  };

  const remove = async () => {
    if (!(await confirm({ title: `Delete “${filter.name}”?`, description: 'Mail that was already sorted stays where it is.', confirmLabel: 'Delete filter', danger: true }))) return;
    try {
      await del(`/filters/${filter.id}`);
      qc.setQueryData<MailFilter[]>(qk.filters, (prev) => prev?.filter((f) => f.id !== filter.id));
      toast.success('Filter deleted');
    } catch (err) {
      toast.error('Couldn’t delete the filter', { description: errorMessage(err) });
    }
  };

  return (
    <Reorder.Item
      value={filter.id}
      dragListener={false}
      dragControls={controls}
      onDragEnd={onDragEnd}
      as="li"
      className="group relative rounded-[12px] bg-transparent"
      whileDrag={{ scale: 1.015, boxShadow: '0 18px 40px -16px rgba(15,23,42,0.45)', backgroundColor: 'var(--glass-strong)', zIndex: 10 }}
      transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
    >
      <div className={cn('flex items-start gap-2 rounded-[12px] px-2 py-3 transition-colors hover:bg-fill-hover', index > 0 && 'shadow-[inset_0_1px_0_var(--separator)] hover:shadow-none')}>
        <button
          type="button"
          onPointerDown={(e) => controls.start(e)}
          className="mt-0.5 flex h-8 w-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-md text-fg-3 hover:text-fg active:cursor-grabbing"
          aria-label={`Drag to reorder ${filter.name}`}
          title="Drag to reorder"
        >
          <GripVertical className="size-4" />
        </button>
        <span className="mt-1.5 flex size-5 shrink-0 items-center justify-center rounded-md bg-fill-active text-[0.6875rem] font-semibold text-fg-2 tabular-nums">{index + 1}</span>
        <div className="min-w-0 flex-1 px-1">
          <button type="button" onClick={onEdit} className="block max-w-full text-left">
            <span className={cn('block truncate text-sm font-semibold', filter.enabled ? 'text-fg' : 'text-fg-2')}>{filter.name}</span>
            <span className="mt-0.5 block">
              <FilterSentence filter={filter} folders={folders} accounts={accounts} />
            </span>
          </button>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-fg-3">
            <span className="inline-flex items-center gap-1.5">
              {account ? <span className="size-2 rounded-full" style={{ background: account.color }} /> : null}
              {account ? account.email : 'All accounts'}
            </span>
            <span>·</span>
            <span>
              {filter.matchCount ? `Matched ${filter.matchCount.toLocaleString()} time${filter.matchCount === 1 ? '' : 's'}` : 'No matches yet'}
              {filter.lastMatchedAt ? ` · last ${timeAgo(filter.lastMatchedAt)}` : ''}
            </span>
            {!filter.enabled && (
              <>
                <span>·</span>
                <span className="font-medium text-fg-2">Paused</span>
              </>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
            <IconButton label="Move up" size="sm" disabled={index === 0} onClick={() => onMove(-1)}>
              <ArrowUp />
            </IconButton>
            <IconButton label="Move down" size="sm" disabled={index === count - 1} onClick={() => onMove(1)}>
              <ArrowDown />
            </IconButton>
            <IconButton label={`Run “${filter.name}” on existing mail`} size="sm" onClick={run} disabled={running}>
              {running ? <RefreshCw className="animate-spin" /> : <Play />}
            </IconButton>
            <IconButton label={`Edit ${filter.name}`} size="sm" onClick={onEdit}>
              <Pencil />
            </IconButton>
            <IconButton label={`Delete ${filter.name}`} size="sm" onClick={remove} className="hover:text-danger!">
              <Trash2 />
            </IconButton>
          </div>
          <span className="ml-1.5 flex items-center">
            <label htmlFor={switchId} className="sr-only">
              {filter.enabled ? 'Pause' : 'Enable'} {filter.name}
            </label>
            <Switch id={switchId} checked={filter.enabled} onChange={setEnabled} />
          </span>
        </div>
      </div>
    </Reorder.Item>
  );
}
