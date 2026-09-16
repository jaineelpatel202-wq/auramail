import { keepPreviousData, useQuery } from '@tanstack/react-query';
import type {
  AISuggestionsResponse,
  AttachmentPreview,
  CloudFile,
  Contact,
  Draft,
  IntegrationsState,
  MessageDetail,
  PgpKey,
  Signature,
} from '@shared/types';
import { get, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';

export function useSignatures() {
  return useQuery({ queryKey: qk.signatures, queryFn: () => get<Signature[]>('/signatures'), staleTime: 60_000, retry: 1 });
}

export function useRelatedMessage(id: string | null | undefined) {
  return useQuery({
    queryKey: qk.message(id ?? ''),
    queryFn: ({ signal }) => get<MessageDetail>(`/messages/${encodeURIComponent(id!)}`, undefined, signal),
    enabled: !!id,
    staleTime: 5 * 60_000,
    retry: 1,
  });
}

export function useDrafts(enabled: boolean) {
  return useQuery({ queryKey: qk.drafts, queryFn: () => get<Draft[]>('/drafts'), enabled, retry: 1 });
}

export function useContactAutocomplete(q: string) {
  return useQuery({
    queryKey: ['contacts', 'autocomplete', q],
    queryFn: ({ signal }) => get<Contact[]>('/contacts/autocomplete', { q }, signal),
    enabled: q.trim().length >= 1,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export function usePgpKeys(enabled: boolean) {
  return useQuery({ queryKey: qk.pgpKeys, queryFn: () => get<PgpKey[]>('/security/keys'), enabled, staleTime: 60_000, retry: 1 });
}

export function useIntegrations(enabled: boolean) {
  return useQuery({ queryKey: qk.integrations, queryFn: () => get<IntegrationsState>('/integrations'), enabled, staleTime: 60_000, retry: 1 });
}

export function useCloudFiles(provider: CloudFile['provider'] | null, q: string) {
  return useQuery({
    queryKey: ['cloud-files', provider, q],
    queryFn: ({ signal }) => get<CloudFile[]>('/cloud/files', { provider: provider!, q }, signal),
    enabled: !!provider,
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export function useAttachmentPreview(messageId: string | null, attachmentId: string | null) {
  return useQuery({
    queryKey: qk.attachmentPreview(messageId ?? '', attachmentId ?? ''),
    queryFn: ({ signal }) =>
      get<AttachmentPreview>(`/attachments/${encodeURIComponent(messageId!)}/${encodeURIComponent(attachmentId!)}/preview`, undefined, signal),
    enabled: !!messageId && !!attachmentId,
    staleTime: 10 * 60_000,
    retry: 1,
  });
}

export function useReplySuggestions(messageId: string | null | undefined, enabled: boolean) {
  return useQuery({
    queryKey: qk.aiSuggestions(messageId ?? ''),
    queryFn: () => post<AISuggestionsResponse>('/ai/suggestions', { messageId }),
    enabled: enabled && !!messageId,
    staleTime: 10 * 60_000,
    retry: false,
  });
}
