import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MotionConfig, motion } from 'motion/react';
import { BookUser, CircleAlert, LayoutGrid, List, Phone, Plus, RefreshCw, Rows3, Search, SlidersHorizontal, UserPlus, X } from 'lucide-react';
import type { Contact } from '@shared/types';
import { Button, EmptyState, Input, SegmentedControl, Skeleton } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { useAccounts, useDebounced, useLocalStorage } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { ColorDot } from '../dashboard/FilterPicker';
import { enter, useReducedMotionSetting } from '../dashboard/motion';
import { AddContactModal } from './AddContactModal';
import { ContactDrawer } from './ContactDrawer';
import { ContactFacets } from './ContactFacets';
import { ContactCard, ContactRow, DomainGroups, useIncremental } from './ContactViews';
import { toQuery, useContactFilters, useContactMutations, useContactsQuery, type ContactSort } from './useContacts';

type ViewMode = 'grid' | 'list' | 'domains';
const STEP = 60;

export function ContactsPage() {
  const reduced = useReducedMotionSetting();
  const { filters, update } = useContactFilters();
  const [search, setSearch] = useState(filters.q);
  const debounced = useDebounced(search, 220);
  const [view, setView] = useLocalStorage<ViewMode>('am-contacts-view', 'grid');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [facetsOpen, setFacetsOpen] = useState(false);
  const lastSelected = useRef<Contact | null>(null);
  const { update: mutateContact, scanPhones } = useContactMutations();
  const { data: accounts } = useAccounts();

  // Mirror the debounced search into the URL (compare against the latest URL value without re-running on URL changes).
  const urlQ = useRef(filters.q);
  urlQ.current = filters.q;
  useEffect(() => {
    if (debounced !== urlQ.current) update({ q: debounced });
  }, [debounced, update]);

  const query = toQuery(filters, debounced);
  const list = useContactsQuery(query);

  // Facets stay stable while a domain / extension is selected: read them from the same query without those two filters.
  const narrowed = !!(filters.domain || filters.tld);
  const facetQuery = useContactsQuery({ ...query, domain: undefined, tld: undefined }, narrowed);
  const facets = narrowed ? (facetQuery.data ?? list.data) : list.data;

  const contacts = useMemo(() => list.data?.contacts ?? [], [list.data]);
  const resetKey = JSON.stringify(query) + view;
  const { limit, sentinel } = useIncremental(contacts.length, STEP, resetKey);

  const selected = useMemo(() => {
    if (!selectedId) return null;
    const found = contacts.find((c) => c.id === selectedId) ?? (lastSelected.current?.id === selectedId ? lastSelected.current : null);
    if (found) lastSelected.current = found;
    return found;
  }, [contacts, selectedId]);

  const toggleFavorite = useCallback((c: Contact) => mutateContact.mutate({ id: c.id, isFavorite: !c.isFavorite }), [mutateContact]);
  const openContact = useCallback((c: Contact) => {
    lastSelected.current = c;
    setSelectedId(c.id);
  }, []);
  const closeDrawer = useCallback(() => setSelectedId(null), []);

  const account = accounts?.find((a) => a.id === filters.accountId);
  const chips: { key: 'domain' | 'tld' | 'account' | 'fav' | 'q'; label: React.ReactNode }[] = [];
  if (filters.q) chips.push({ key: 'q', label: `“${filters.q}”` });
  if (filters.tld) chips.push({ key: 'tld', label: `Extension ${filters.tld}` });
  if (filters.domain) chips.push({ key: 'domain', label: filters.domain });
  if (filters.accountId)
    chips.push({
      key: 'account',
      label: (
        <>
          <ColorDot color={account?.color} size={8} /> {account ? account.displayName || account.email : 'Account'}
        </>
      ),
    });
  if (filters.favorite) chips.push({ key: 'fav', label: 'Favorites' });

  const clearChip = (key: (typeof chips)[number]['key']) => {
    if (key === 'q') setSearch('');
    update({ [key]: undefined });
  };
  const clearAll = () => {
    setSearch('');
    update({ q: undefined, domain: undefined, tld: undefined, account: undefined, fav: undefined });
  };

  const total = list.data?.total ?? 0;
  const loading = list.isLoading && !list.data;

  return (
    <MotionConfig reducedMotion={reduced}>
      <div className="flex min-h-0 flex-1 pane-gap">
        {/* Facet column */}
        <motion.aside
          {...enter(0)}
          className={cn(
            'glass scroll-area w-[288px] shrink-0 flex-col rounded-[var(--radius-xl)] p-5',
            facetsOpen ? 'fixed inset-y-3 left-3 z-40 flex shadow-2xl' : 'hidden lg:flex',
          )}
          aria-label="Contact filters"
        >
          <div className="mb-5 flex items-center justify-between">
            <h2 className="text-[0.9375rem] font-semibold tracking-tight text-fg">Filter</h2>
            {facetsOpen && (
              <Button size="xs" variant="ghost" onClick={() => setFacetsOpen(false)} icon={<X className="size-3.5" />}>
                Close
              </Button>
            )}
          </div>
          <ContactFacets facets={facets} filters={filters} onChange={update} loading={loading} />
        </motion.aside>

        {/* Main */}
        <motion.section {...enter(1)} className="glass flex min-w-0 flex-1 flex-col overflow-hidden rounded-[var(--radius-xl)]">
          <header className="flex flex-col gap-4 px-5 pb-4 pt-5 sm:px-6 hairline-b">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-0.5">
                <h1 className="text-[1.5rem] font-semibold leading-tight tracking-[-0.02em] text-fg">Contacts</h1>
                <p className="text-sm text-fg-2">
                  {loading ? 'Loading…' : `${total.toLocaleString()} contact${total === 1 ? '' : 's'}`}
                  {facets && !loading && ` · ${facets.domains.length.toLocaleString()} domain${facets.domains.length === 1 ? '' : 's'}`}
                  {list.isFetching && !loading && <RefreshCw className="ml-2 inline size-3.5 animate-spin align-[-2px] text-fg-3" aria-label="Updating" />}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button className="lg:hidden" size="md" variant="secondary" icon={<SlidersHorizontal className="size-4" />} onClick={() => setFacetsOpen(true)}>
                  Filters
                </Button>
                <Button
                  variant="secondary"
                  icon={<Phone className="size-4" />}
                  loading={scanPhones.isPending}
                  onClick={() => scanPhones.mutate()}
                  title="Look through emails you’ve received for phone numbers in signatures and add them to contacts"
                >
                  Find phone numbers
                </Button>
                <Button variant="primary" icon={<UserPlus className="size-4" />} onClick={() => setAddOpen(true)}>
                  Add contact
                </Button>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <Input
                leftIcon={<Search />}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && setSearch('')}
                placeholder="Search by name, email or domain"
                aria-label="Search contacts"
                className="min-w-[220px] flex-1"
              />
              <SegmentedControl<ContactSort>
                value={filters.sort}
                onChange={(v) => update({ sort: v })}
                options={[
                  { value: 'recent', label: 'Recent' },
                  { value: 'name', label: 'Name' },
                  { value: 'frequency', label: 'Frequency' },
                ]}
              />
              <SegmentedControl<ViewMode>
                value={view}
                onChange={setView}
                options={[
                  { value: 'grid', label: <span className="sr-only sm:not-sr-only">Grid</span>, icon: <LayoutGrid /> },
                  { value: 'list', label: <span className="sr-only sm:not-sr-only">List</span>, icon: <List /> },
                  { value: 'domains', label: <span className="sr-only sm:not-sr-only">By domain</span>, icon: <Rows3 /> },
                ]}
              />
            </div>
            {chips.length > 0 && (
              <div className="flex flex-wrap items-center gap-2" aria-label="Active filters">
                {chips.map((c) => (
                  <span key={c.key} className="glass-soft inline-flex h-7 items-center gap-1.5 rounded-full pl-3 pr-1 text-[0.8125rem] font-medium text-fg">
                    {c.label}
                    <button type="button" onClick={() => clearChip(c.key)} aria-label="Remove filter" className="flex size-5 items-center justify-center rounded-full text-fg-2 hover:bg-fill-hover hover:text-fg">
                      <X className="size-3" />
                    </button>
                  </span>
                ))}
                {chips.length > 1 && (
                  <Button variant="link" size="sm" onClick={clearAll}>
                    Clear all
                  </Button>
                )}
              </div>
            )}
          </header>

          <div className={cn('scroll-area min-h-0 flex-1 px-4 py-4 transition-opacity duration-200 sm:px-5', list.isPlaceholderData && 'opacity-60')}>
            {loading ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
                {Array.from({ length: 9 }, (_, i) => (
                  <Skeleton key={i} className="h-[184px] rounded-2xl" />
                ))}
              </div>
            ) : list.isError && !list.data ? (
              <EmptyState
                icon={<CircleAlert />}
                title="Couldn’t load contacts"
                description={errorMessage(list.error)}
                action={
                  <Button onClick={() => list.refetch()} icon={<RefreshCw className="size-4" />}>
                    Try again
                  </Button>
                }
              />
            ) : contacts.length === 0 ? (
              chips.length > 0 ? (
                <EmptyState
                  icon={<Search />}
                  title="No contacts match"
                  description="Try a different search, extension or domain."
                  action={
                    <Button variant="secondary" onClick={clearAll}>
                      Clear filters
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  icon={<BookUser />}
                  title="Your contact book is empty"
                  description="Everyone who emails you — and everyone you write to — is saved here automatically, grouped by domain. You can also add people yourself."
                  action={
                    <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAddOpen(true)}>
                      Add contact
                    </Button>
                  }
                />
              )
            ) : view === 'domains' ? (
              <DomainGroups contacts={contacts} onOpen={openContact} onToggleFavorite={toggleFavorite} selectedId={selectedId ?? undefined} resetKey={resetKey} />
            ) : view === 'list' ? (
              <div className="flex flex-col gap-0.5">
                {contacts.slice(0, limit).map((c) => (
                  <ContactRow key={c.id} c={c} onOpen={openContact} onToggleFavorite={toggleFavorite} selected={c.id === selectedId} />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3">
                {contacts.slice(0, limit).map((c, i) => (
                  <ContactCard key={c.id} c={c} index={i < STEP ? i : 0} onOpen={openContact} onToggleFavorite={toggleFavorite} selected={c.id === selectedId} />
                ))}
              </div>
            )}
            {view !== 'domains' && limit < contacts.length && (
              <div ref={sentinel} className="flex justify-center py-6 text-[0.8125rem] text-fg-3">
                Showing {limit.toLocaleString()} of {contacts.length.toLocaleString()}…
              </div>
            )}
            {!loading && contacts.length > 0 && total > contacts.length && limit >= contacts.length && (
              <p className="py-6 text-center text-[0.8125rem] text-fg-3">
                Showing the first {contacts.length.toLocaleString()} of {total.toLocaleString()} — refine the search to find more.
              </p>
            )}
          </div>
        </motion.section>
      </div>

      {facetsOpen && <div className="fixed inset-0 z-30 bg-slate-950/20 lg:hidden" onClick={() => setFacetsOpen(false)} aria-hidden />}
      <ContactDrawer contact={selected} onClose={closeDrawer} />
      <AddContactModal open={addOpen} onClose={() => setAddOpen(false)} />
    </MotionConfig>
  );
}
