import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { Contact, ContactsResponse } from '@shared/types';
import { del, errorMessage, get, patch, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';

export type ContactSort = 'recent' | 'name' | 'frequency';

export interface ContactFilters {
  q: string;
  domain?: string;
  tld?: string;
  accountId?: string;
  favorite: boolean;
  sort: ContactSort;
}

const SORTS: ContactSort[] = ['recent', 'name', 'frequency'];

/** Contacts filters live in the URL (?q=&domain=&tld=&account=&fav=1&sort=). */
export function useContactFilters() {
  const [params, setParams] = useSearchParams();
  const filters = useMemo<ContactFilters>(() => {
    const sort = params.get('sort') as ContactSort | null;
    return {
      q: params.get('q') ?? '',
      domain: params.get('domain') || undefined,
      tld: params.get('tld') || undefined,
      accountId: params.get('account') || undefined,
      favorite: params.get('fav') === '1',
      sort: sort && SORTS.includes(sort) ? sort : 'recent',
    };
  }, [params]);

  const update = useCallback(
    (patchValues: Partial<Record<'q' | 'domain' | 'tld' | 'account' | 'fav' | 'sort', string | undefined | null>>) => {
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patchValues)) {
            if (!v || (k === 'sort' && v === 'recent')) next.delete(k);
            else next.set(k, v);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setParams],
  );

  return { filters, update };
}

export function toQuery(f: ContactFilters, q: string) {
  return {
    q: q.trim() || undefined,
    domain: f.domain,
    tld: f.tld,
    accountId: f.accountId,
    favorite: f.favorite ? 'true' : undefined,
    sort: f.sort,
  };
}

export function useContactsQuery(query: ReturnType<typeof toQuery>, enabled = true) {
  return useQuery({
    queryKey: qk.contacts(query),
    queryFn: ({ signal }) => get<ContactsResponse>('/contacts', query, signal),
    placeholderData: keepPreviousData,
    enabled,
  });
}

/** Patch every cached contacts list in place (optimistic), returning snapshots for rollback. */
function patchCaches(qc: ReturnType<typeof useQueryClient>, fn: (c: Contact) => Contact | null) {
  const snapshots = qc.getQueriesData<ContactsResponse>({ queryKey: qk.contactsAll });
  for (const [key, data] of snapshots) {
    if (!data?.contacts) continue;
    const contacts = data.contacts.map(fn).filter((c): c is Contact => c !== null);
    qc.setQueryData<ContactsResponse>(key, { ...data, contacts, total: data.total - (data.contacts.length - contacts.length) });
  }
  return snapshots;
}

function restore(qc: ReturnType<typeof useQueryClient>, snapshots: [QueryKey, ContactsResponse | undefined][] | undefined) {
  snapshots?.forEach(([key, data]) => qc.setQueryData(key, data));
}

export function useContactMutations() {
  const qc = useQueryClient();

  const update = useMutation({
    mutationFn: ({ id, ...body }: { id: string; name?: string; notes?: string; isFavorite?: boolean }) => patch<Contact>(`/contacts/${encodeURIComponent(id)}`, body),
    onMutate: async ({ id, ...body }) => {
      await qc.cancelQueries({ queryKey: qk.contactsAll });
      return { snapshots: patchCaches(qc, (c) => (c.id === id ? { ...c, ...body } : c)) };
    },
    onError: (err, _v, ctx) => {
      restore(qc, ctx?.snapshots);
      toast.error('Couldn’t update contact', { description: errorMessage(err) });
    },
    onSuccess: (contact) => {
      patchCaches(qc, (c) => (c.id === contact.id ? contact : c));
    },
    onSettled: (_d, _e, vars) => {
      // Favorite toggles change facet counts / favorite-filtered lists.
      if (vars.isFavorite !== undefined) void qc.invalidateQueries({ queryKey: qk.contactsAll });
    },
  });

  const remove = useMutation({
    mutationFn: (id: string) => del<{ ok: boolean }>(`/contacts/${encodeURIComponent(id)}`),
    onMutate: async (id) => {
      await qc.cancelQueries({ queryKey: qk.contactsAll });
      return { snapshots: patchCaches(qc, (c) => (c.id === id ? null : c)) };
    },
    onError: (err, _v, ctx) => {
      restore(qc, ctx?.snapshots);
      toast.error('Couldn’t delete contact', { description: errorMessage(err) });
    },
    onSuccess: () => toast.success('Contact deleted'),
    onSettled: () => qc.invalidateQueries({ queryKey: qk.contactsAll }),
  });

  const create = useMutation({
    mutationFn: (body: { email: string; name?: string; notes?: string }) => post<Contact>('/contacts', body),
    onSuccess: (c) => {
      toast.success('Contact added', { description: c.name ? `${c.name} <${c.email}>` : c.email });
      void qc.invalidateQueries({ queryKey: qk.contactsAll });
    },
  });

  return { update, remove, create };
}
