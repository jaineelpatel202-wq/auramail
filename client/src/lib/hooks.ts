import { useCallback, useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Account, AuthState, DeepPartial, Folder, UserSettings } from '@shared/types';
import { get, put } from './api';
import { qk } from './queryKeys';
import { applyAppearance } from './theme';

export function useAuth() {
  return useQuery({ queryKey: qk.auth, queryFn: () => get<AuthState>('/auth/state'), staleTime: 5 * 60_000 });
}

export function useCurrentUser() {
  return useAuth().data?.user ?? null;
}

export function useSettings() {
  return useQuery({ queryKey: qk.settings, queryFn: () => get<UserSettings>('/settings'), staleTime: Infinity });
}

/** Optimistic settings update (appearance applies instantly). */
export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: DeepPartial<UserSettings>) => put<UserSettings>('/settings', patch),
    onMutate: async (patch) => {
      const prev = qc.getQueryData<UserSettings>(qk.settings);
      if (prev) {
        const next = deepMerge(prev, patch);
        qc.setQueryData(qk.settings, next);
        if (patch.appearance) applyAppearance(next.appearance);
      }
      return { prev };
    },
    onError: (_err, _patch, ctx) => {
      if (ctx?.prev) {
        qc.setQueryData(qk.settings, ctx.prev);
        applyAppearance(ctx.prev.appearance);
      }
    },
    onSuccess: (data) => qc.setQueryData(qk.settings, data),
  });
}

export function useAccounts() {
  return useQuery({ queryKey: qk.accounts, queryFn: () => get<Account[]>('/accounts') });
}

/** Flat folder list for every account (GET /api/folders). */
export function useFolders() {
  return useQuery({ queryKey: qk.folders, queryFn: () => get<Folder[]>('/folders') });
}

function deepMerge<T>(base: T, patch: unknown): T {
  if (typeof base !== 'object' || base === null || typeof patch !== 'object' || patch === null || Array.isArray(patch)) {
    return (patch === undefined ? base : patch) as T;
  }
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(patch)) out[k] = deepMerge((base as Record<string, unknown>)[k], v);
  return out as T;
}

export function useDebounced<T>(value: T, ms = 250): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Subtle 3D tilt that follows the pointer. Spread the returned props on an element with class "tilt". */
export function useTilt<T extends HTMLElement>(max = 6) {
  const ref = useRef<T>(null);
  const reduce = typeof document !== 'undefined' && document.documentElement.classList.contains('reduce-motion');
  const onMouseMove = useCallback(
    (e: React.MouseEvent<T>) => {
      const el = ref.current;
      if (!el || reduce) return;
      const r = el.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      el.style.transform = `perspective(900px) rotateX(${(-y * max).toFixed(2)}deg) rotateY(${(x * max).toFixed(2)}deg) translateZ(0)`;
    },
    [max, reduce],
  );
  const onMouseLeave = useCallback(() => {
    if (ref.current) ref.current.style.transform = '';
  }, []);
  return { ref, onMouseMove, onMouseLeave };
}

export function useLocalStorage<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  const set = useCallback(
    (v: T) => {
      setValue(v);
      try {
        localStorage.setItem(key, JSON.stringify(v));
      } catch {
        /* ignore */
      }
    },
    [key],
  );
  return [value, set] as const;
}
