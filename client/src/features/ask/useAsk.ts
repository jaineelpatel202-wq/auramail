import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { AIStatus, AskConversation, AskRequest, AskResponse } from '@shared/types';
import { del, errorMessage, get, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';

export type AskMessage = AskConversation['messages'][number];

export function useConversations() {
  return useQuery({
    queryKey: qk.askConversations,
    queryFn: ({ signal }) => get<AskConversation[]>('/ai/conversations', undefined, signal),
    select: (list) => [...list].sort((a, b) => b.updatedAt - a.updatedAt),
  });
}

export function useConversation(id: string | null) {
  return useQuery({
    queryKey: qk.askConversation(id ?? 'none'),
    queryFn: ({ signal }) => get<AskConversation>(`/ai/conversations/${encodeURIComponent(id!)}`, undefined, signal),
    enabled: !!id,
  });
}

export function useAIStatus() {
  return useQuery({ queryKey: qk.aiStatus, queryFn: ({ signal }) => get<AIStatus>('/ai/status', undefined, signal), staleTime: 5 * 60_000 });
}

export function useAsk() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (req: AskRequest & { askedAt: number }) =>
      post<AskResponse>('/ai/ask', { question: req.question, conversationId: req.conversationId ?? null, accountId: req.accountId ?? null, messageId: req.messageId ?? null } satisfies AskRequest),
    onSuccess: (res, req) => {
      const now = Date.now();
      // Write the exchange into the conversation cache immediately so the thread never flashes.
      qc.setQueryData<AskConversation>(qk.askConversation(res.conversationId), (prev) => ({
        id: res.conversationId,
        title: prev?.title || req.question.slice(0, 80),
        updatedAt: now,
        messages: [
          ...(prev?.messages ?? []),
          { role: 'user', content: req.question, createdAt: req.askedAt },
          { role: 'assistant', content: res.answer, references: res.references, createdAt: now },
        ],
      }));
      void qc.invalidateQueries({ queryKey: qk.askConversations });
      // "Add this appointment to my calendar" changed the calendar
      if (res.calendarEntry) void qc.invalidateQueries({ queryKey: ['calendar'] });
    },
  });
}

export function useDeleteConversation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => del<{ ok: boolean }>(`/ai/conversations/${encodeURIComponent(id)}`),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: qk.askConversations });
      const prev = qc.getQueryData<AskConversation[]>(qk.askConversations);
      if (prev) qc.setQueryData(qk.askConversations, prev.filter((c) => c.id !== id));
      return { prev };
    },
    onError: (err, _id, ctx) => {
      if (ctx?.prev) qc.setQueryData(qk.askConversations, ctx.prev);
      toast.error('Couldn’t delete conversation', { description: errorMessage(err) });
    },
    onSuccess: (_r, id) => qc.removeQueries({ queryKey: qk.askConversation(id) }),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.askConversations }),
  });
}
