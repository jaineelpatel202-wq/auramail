import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AppNotification } from '@shared/types';
import { del, get, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';

export function useNotificationsQuery() {
  return useQuery({
    queryKey: qk.notifications,
    queryFn: ({ signal }) => get<AppNotification[]>('/notifications', undefined, signal),
    staleTime: 60_000,
    refetchInterval: 5 * 60_000,
  });
}

/** Optimistic mutations over the cached notification list. */
export function useNotificationActions() {
  const qc = useQueryClient();

  const optimistic = <V,>(apply: (list: AppNotification[], vars: V) => AppNotification[]) => ({
    onMutate: async (vars: V) => {
      await qc.cancelQueries({ queryKey: qk.notifications });
      const prev = qc.getQueryData<AppNotification[]>(qk.notifications);
      if (prev) qc.setQueryData(qk.notifications, apply(prev, vars));
      return { prev };
    },
    onError: (_e: unknown, _v: V, ctx: { prev?: AppNotification[] } | undefined) => {
      if (ctx?.prev) qc.setQueryData(qk.notifications, ctx.prev);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: qk.notifications }),
  });

  const markRead = useMutation({
    mutationFn: (id: string) => post<{ ok: boolean }>(`/notifications/${encodeURIComponent(id)}/read`),
    ...optimistic<string>((list, id) => list.map((n) => (n.id === id ? { ...n, isRead: true } : n))),
  });

  const markAllRead = useMutation({
    mutationFn: () => post<{ ok: boolean }>('/notifications/read-all'),
    ...optimistic<void>((list) => list.map((n) => ({ ...n, isRead: true }))),
  });

  const clearAll = useMutation({
    mutationFn: () => del<{ ok: boolean }>('/notifications'),
    ...optimistic<void>(() => []),
  });

  return { markRead, markAllRead, clearAll };
}
