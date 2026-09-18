import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { AccountStatus, AIStatus, IntegrationsState, MailFilter, PgpKey, ProviderPreset, Signature, User } from '@shared/types';
import { get } from '@/lib/api';
import { qk } from '@/lib/queryKeys';

export const useStatuses = () => useQuery({ queryKey: qk.status, queryFn: () => get<AccountStatus[]>('/status') });
export const usePresets = () => useQuery({ queryKey: qk.presets, queryFn: () => get<ProviderPreset[]>('/accounts/presets'), staleTime: Infinity });
export const useSignatures = () => useQuery({ queryKey: qk.signatures, queryFn: () => get<Signature[]>('/signatures') });
export const useFilters = () => useQuery({ queryKey: qk.filters, queryFn: () => get<MailFilter[]>('/filters') });
export const useUsers = (enabled: boolean) => useQuery({ queryKey: qk.users, queryFn: () => get<User[]>('/users'), enabled });
export const usePgpKeys = () => useQuery({ queryKey: qk.pgpKeys, queryFn: () => get<PgpKey[]>('/security/keys') });
export const useIntegrations = () => useQuery({ queryKey: qk.integrations, queryFn: () => get<IntegrationsState>('/integrations') });
export const useAIStatus = () =>
  useQuery({
    queryKey: qk.aiStatus,
    queryFn: () => get<AIStatus>('/ai/status'),
    staleTime: 15_000,
    // Follow model downloads while they run
    refetchInterval: (q) => (q.state.data?.gemma?.models.some((m) => m.download?.state === 'downloading' || m.download?.state === 'verifying') ? 1500 : false),
  });

/** Tracks the effective dark mode by watching <html class="dark">. */
export function useIsDark() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  useEffect(() => {
    const el = document.documentElement;
    const obs = new MutationObserver(() => setDark(el.classList.contains('dark')));
    obs.observe(el, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  return dark;
}
