import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type { DashboardOverview, MailCategory } from '@shared/types';
import { get } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { CATEGORY_META } from '@/lib/utils';
import { currentWeekStart, normalizeWeek, weekTzOffset } from './weeks';

export interface DashboardFilters {
  week: string;
  accountId?: string;
  category?: MailCategory;
  sender?: string;
  domain?: string;
}

type FilterKey = 'week' | 'account' | 'category' | 'sender' | 'domain';

/** Filters live in the URL (?week=&account=&category=&sender=&domain=) so views are shareable & survive reloads. */
export function useDashboardFilters() {
  const [params, setParams] = useSearchParams();

  const filters = useMemo<DashboardFilters>(() => {
    const category = params.get('category') ?? undefined;
    return {
      week: normalizeWeek(params.get('week')),
      accountId: params.get('account') || undefined,
      category: category && category in CATEGORY_META ? (category as MailCategory) : undefined,
      sender: params.get('sender') || undefined,
      domain: params.get('domain') || undefined,
    };
  }, [params]);

  const update = useCallback(
    (patch: Partial<Record<FilterKey, string | undefined | null>>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (!v || (k === 'week' && v === currentWeekStart())) next.delete(k);
            else next.set(k, v);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  const clearAll = useCallback(() => update({ account: null, category: null, sender: null, domain: null }), [update]);

  return { filters, update, clearAll };
}

export function overviewQuery(f: DashboardFilters) {
  return {
    weekStart: f.week,
    tzOffset: weekTzOffset(f.week),
    accountId: f.accountId,
    category: f.category,
    sender: f.sender,
    domain: f.domain,
  };
}

export function useOverview(f: DashboardFilters, enabled = true) {
  const query = overviewQuery(f);
  return useQuery({
    queryKey: qk.dashboard(query),
    queryFn: ({ signal }) => get<DashboardOverview>('/dashboard/overview', query, signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/**
 * Options for the sender/domain comboboxes must not collapse to the active selection,
 * so while a sender or domain filter is on we read the same week without those two filters (usually already cached).
 */
export function useFilterOptions(f: DashboardFilters, current: DashboardOverview | undefined) {
  const narrowed = !!(f.sender || f.domain);
  const base = useOverview({ ...f, sender: undefined, domain: undefined }, narrowed);
  const source = narrowed ? (base.data ?? current) : current;
  return {
    senders: source?.bySender ?? [],
    domains: source?.byDomain ?? [],
  };
}
