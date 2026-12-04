import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { Contact, ContactPhoneType, ContactsResponse } from '@shared/types';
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
    mutationFn: ({ id, ...body }: { id: string; name?: string; notes?: string; isFavorite?: boolean; phones?: { number: string; type: ContactPhoneType }[] }) => patch<Contact>(`/contacts/${encodeURIComponent(id)}`, body),
    onMutate: async ({ id, ...body }) => {
      await qc.cancelQueries({ queryKey: qk.contactsAll });
      const { phones, ...rest } = body;
      return {
        snapshots: patchCaches(qc, (c) => {
          if (c.id !== id) return c;
          const next = { ...c, ...rest };
          if (phones) next.phones = phones.map((p) => c.phones.find((x) => x.number === p.number) ?? { ...p, source: 'manual' as const, seenAt: Date.now() });
          return next;
        }),
      };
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

  /** Save one number to a contact, creating the contact when there isn't one. */
  const addPhone = useMutation({
    mutationFn: (body: { email: string; name?: string; number: string; type?: ContactPhoneType }) => post<Contact>('/contacts/phones', body),
    onSuccess: (c, v) => {
      toast.success('Saved to contacts', { description: `${v.number} · ${c.name || c.email}` });
      void qc.invalidateQueries({ queryKey: qk.contactsAll });
      void qc.invalidateQueries({ queryKey: ['signature-phones'] });
    },
    onError: (err) => toast.error('Couldn’t save the number', { description: errorMessage(err) }),
  });

  /** Look through mail already received for numbers in signatures. */
  const scanPhones = useMutation({
    mutationFn: () => post<{ scanned: number; updated: number }>('/contacts/phones/scan', {}),
    onSuccess: (r) => {
      toast.success(r.updated ? `Found numbers for ${r.updated.toLocaleString()} contact${r.updated === 1 ? '' : 's'}` : 'No new numbers found', {
        description: `Looked through ${r.scanned.toLocaleString()} received emails`,
      });
      void qc.invalidateQueries({ queryKey: qk.contactsAll });
    },
    onError: (err) => toast.error('Couldn’t look for numbers', { description: errorMessage(err) }),
  });

  return { update, remove, create, addPhone, scanPhones };
}
