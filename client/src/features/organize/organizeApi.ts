import { useCallback, useMemo } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { MailTask, MailTaskInput, MailTaskPatch, OutboxItem, SweepRequest, ThreadState, ThreadStatePatch, TranslateResponse, UnsubscribeResult } from '@shared/types';
import { del, errorMessage, get, patch, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';

export const organizeKeys = {
  tasks: ['tasks'] as const,
  translate: (messageId: string, language: string) => ['translate', messageId, language] as const,
};

/** Refresh lists and the open conversation after an organising action. */
export function useRefreshMail() {
  const qc = useQueryClient();
  return useCallback(() => {
    void qc.invalidateQueries({ queryKey: qk.messagesAll });
    void qc.invalidateQueries({ queryKey: qk.threadAll });
    void qc.invalidateQueries({ queryKey: qk.folders });
  }, [qc]);
}

/**
 * Pin, snooze, ignore and flag due dates. Lists are patched at once so a pinned email jumps to the top and a
 * snoozed one leaves the inbox before the server answers.
 */
export function useThreadState() {
  const qc = useQueryClient();
  const refresh = useRefreshMail();
  return useCallback(
    async (patchBody: ThreadStatePatch, message?: string) => {
      const ids = new Set(patchBody.threadIds);
      qc.setQueriesData<{ pages: { items: { threadId?: string; state?: ThreadState }[] }[] }>({ queryKey: qk.messagesAll }, (data) => {
        if (!data?.pages) return data;
        return {
          ...data,
          pages: data.pages.map((p) => ({
            ...p,
            items: p.items.map((it) => {
              if (!it.threadId || !ids.has(it.threadId)) return it;
              const cur: ThreadState = it.state ?? { pinned: false, snoozedUntil: null, ignored: false, dueAt: null, reminderAt: null };
              const next = { ...cur };
              if (patchBody.pinned !== undefined) next.pinned = patchBody.pinned;
              if (patchBody.snoozedUntil !== undefined) next.snoozedUntil = patchBody.snoozedUntil;
              if (patchBody.dueAt !== undefined) next.dueAt = patchBody.dueAt;
              if (patchBody.reminderAt !== undefined) next.reminderAt = patchBody.reminderAt;
              return { ...it, state: next };
            }),
          })),
        };
      });
      try {
        await post('/organize/threads/state', patchBody);
        if (message) toast.success(message);
      } catch (err) {
        toast.error("Couldn't update the conversation", { description: errorMessage(err) });
      } finally {
        refresh();
      }
    },
    [qc, refresh],
  );
}

export function useOrganizeActions() {
  const refresh = useRefreshMail();
  const qc = useQueryClient();
  return useMemo(
    () => ({
      sweep: async (req: SweepRequest) => {
        try {
          const r = await post<{ affected: number; filterId?: string }>('/organize/sweep', req);
          toast.success(`Swept ${r.affected} email${r.affected === 1 ? '' : 's'}`, { description: r.filterId ? 'Future email from this sender will be handled the same way.' : undefined });
          if (r.filterId) void qc.invalidateQueries({ queryKey: qk.filters });
        } catch (err) {
          toast.error("Couldn't sweep", { description: errorMessage(err) });
        } finally {
          refresh();
        }
      },
      block: async (body: { messageId?: string; entry?: string; domain?: boolean }) => {
        try {
          const r = await post<{ entry: string; affected: number }>('/organize/block', body);
          toast.success(`Blocked ${r.entry}`, { description: r.affected ? `${r.affected} email${r.affected === 1 ? '' : 's'} moved to Junk.` : 'Their future email goes straight to Junk.' });
          void qc.invalidateQueries({ queryKey: qk.settings });
        } catch (err) {
          toast.error("Couldn't block the sender", { description: errorMessage(err) });
        } finally {
          refresh();
        }
      },
      ignore: async (threadId: string, ignore = true) => {
        try {
          await post(`/organize/threads/${encodeURIComponent(threadId)}/ignore`, { ignore });
          toast.success(ignore ? 'Conversation ignored' : 'No longer ignoring this conversation', {
            description: ignore ? 'It moved to Trash, and new replies will go there too.' : undefined,
            action: ignore ? { label: 'Undo', onClick: () => void post(`/organize/threads/${encodeURIComponent(threadId)}/ignore`, { ignore: false }).then(refresh) } : undefined,
          });
        } catch (err) {
          toast.error("Couldn't ignore the conversation", { description: errorMessage(err) });
        } finally {
          refresh();
        }
      },
      reportPhishing: async (messageIds: string[]) => {
        try {
          const r = await post<{ reported: number; forwardedTo: string | null }>('/organize/report-phishing', { messageIds });
          toast.success('Reported as phishing', {
            description: r.forwardedTo ? `Sent to ${r.forwardedTo}, moved to Junk and the sender is blocked.` : 'Moved to Junk and the sender is blocked.',
          });
          void qc.invalidateQueries({ queryKey: qk.settings });
        } catch (err) {
          toast.error("Couldn't report it", { description: errorMessage(err) });
        } finally {
          refresh();
        }
      },
      unsubscribe: async (messageId: string) => {
        try {
          const r = await post<UnsubscribeResult>(`/organize/messages/${encodeURIComponent(messageId)}/unsubscribe`);
          if (r.method === 'one-click') toast.success('Unsubscribed', { description: 'The sender confirmed the request.' });
          else if (r.method === 'email') toast.success('Unsubscribe request sent', { description: 'An unsubscribe email went to the sender.' });
          else if (r.method === 'link' && r.url) {
            window.open(r.url, '_blank', 'noopener,noreferrer');
            toast('Finish unsubscribing on the sender’s page that just opened.');
          } else toast.error('This sender offers no way to unsubscribe', { description: 'Try Block sender instead.' });
          return r;
        } catch (err) {
          toast.error("Couldn't unsubscribe", { description: errorMessage(err) });
          return null;
        }
      },
      sendReadReceipt: async (messageId: string) => {
        try {
          await post(`/organize/messages/${encodeURIComponent(messageId)}/read-receipt`);
          toast.success('Read receipt sent');
        } catch (err) {
          toast.error("Couldn't send the read receipt", { description: errorMessage(err) });
        }
      },
    }),
    [qc, refresh],
  );
}

export function useTranslation(messageId: string, language: string | null) {
  return useQuery({
    queryKey: organizeKeys.translate(messageId, language ?? ''),
    queryFn: () => post<TranslateResponse>(`/organize/messages/${encodeURIComponent(messageId)}/translate`, { language }),
    enabled: !!language,
    staleTime: Infinity,
    retry: false,
  });
}

/* ───────── Tasks ───────── */

export function useTasks() {
  return useQuery({ queryKey: organizeKeys.tasks, queryFn: () => get<MailTask[]>('/organize/tasks') });
}

export function useTaskMutations() {
  const qc = useQueryClient();
  const done = () => void qc.invalidateQueries({ queryKey: organizeKeys.tasks });
  const onError = (err: unknown) => toast.error("Couldn't save the task", { description: errorMessage(err) });
  return {
    create: useMutation({ mutationFn: (input: MailTaskInput) => post<MailTask>('/organize/tasks', input), onSuccess: done, onError }),
    update: useMutation({
      mutationFn: ({ id, ...p }: MailTaskPatch & { id: string }) => patch<MailTask>(`/organize/tasks/${encodeURIComponent(id)}`, p),
      onMutate: ({ id, ...p }) => {
        qc.setQueryData<MailTask[]>(organizeKeys.tasks, (list) => list?.map((t) => (t.id === id ? { ...t, ...p, done: p.done ?? t.done } : t)));
      },
      onSettled: done,
      onError,
    }),
    remove: useMutation({ mutationFn: (id: string) => del(`/organize/tasks/${encodeURIComponent(id)}`), onSuccess: done, onError }),
  };
}

/* ───────── Scheduled sends ───────── */

export function useOutbox() {
  return useQuery({ queryKey: qk.outbox, queryFn: () => get<OutboxItem[]>('/send/outbox') });
}

/* ───────── Time presets (Outlook's snooze and flag menus) ───────── */

function at(d: Date, h: number, m = 0) {
  const x = new Date(d);
  x.setHours(h, m, 0, 0);
  return x;
}

export interface TimePreset {
  key: string;
  label: string;
  at: number;
}

/** Later today, Tomorrow, This weekend, Next week — as Outlook offers. */
export function snoozePresets(now = new Date()): TimePreset[] {
  const out: TimePreset[] = [];
  const later = new Date(now.getTime() + 3 * 3600_000);
  later.setMinutes(0, 0, 0);
  if (later.getHours() < 21 && later.getDate() === now.getDate()) out.push({ key: 'later', label: 'Later today', at: later.getTime() });
  const tomorrow = at(new Date(now.getTime() + 86_400_000), 8);
  out.push({ key: 'tomorrow', label: 'Tomorrow', at: tomorrow.getTime() });
  const day = now.getDay();
  if (day >= 1 && day <= 4) {
    const sat = at(new Date(now.getTime() + (6 - day) * 86_400_000), 8);
    out.push({ key: 'weekend', label: 'This weekend', at: sat.getTime() });
  }
  const toMonday = ((8 - day) % 7 || 7) * 86_400_000;
  out.push({ key: 'nextweek', label: 'Next week', at: at(new Date(now.getTime() + toMonday), 8).getTime() });
  return out;
}

/** Today, Tomorrow, This week, Next week — flag due dates (end of day 17:00). */
export function duePresets(now = new Date()): TimePreset[] {
  const day = now.getDay();
  const friday = new Date(now.getTime() + ((5 - day + 7) % 7) * 86_400_000);
  const toMonday = ((8 - day) % 7 || 7) * 86_400_000;
  return [
    { key: 'today', label: 'Today', at: at(now, 17).getTime() },
    { key: 'tomorrow', label: 'Tomorrow', at: at(new Date(now.getTime() + 86_400_000), 17).getTime() },
    ...(day >= 1 && day <= 4 ? [{ key: 'week', label: 'This week', at: at(friday, 17).getTime() }] : []),
    { key: 'nextweek', label: 'Next week', at: at(new Date(now.getTime() + toMonday), 17).getTime() },
  ];
}

export function formatWhen(ms: number) {
  return new Date(ms).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

/** `<input type="datetime-local">` value for a time, in local time. */
export function toLocalInput(ms: number) {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
