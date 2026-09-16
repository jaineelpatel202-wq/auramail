import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import { Check, Globe, Search, Star } from 'lucide-react';
import type { ContactsResponse } from '@shared/types';
import { Input, Skeleton, Switch } from '@/components/ui';
import { cn } from '@/lib/utils';
import { AccountPicker } from '../dashboard/FilterPicker';
import type { ContactFilters } from './useContacts';

const DOMAIN_PAGE = 40;

function FacetHeading({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between px-1">
      <h3 className="text-[0.6875rem] font-semibold uppercase tracking-wide text-fg-2">{children}</h3>
      {action}
    </div>
  );
}

export function ContactFacets({
  facets,
  filters,
  onChange,
  loading,
}: {
  facets: Pick<ContactsResponse, 'domains' | 'tlds' | 'total'> | undefined;
  filters: ContactFilters;
  onChange: (patch: Partial<Record<'domain' | 'tld' | 'account' | 'fav', string | undefined>>) => void;
  loading: boolean;
}) {
  const [domainQuery, setDomainQuery] = useState('');
  const [domainLimit, setDomainLimit] = useState(DOMAIN_PAGE);

  const tlds = useMemo(() => [...(facets?.tlds ?? [])].sort((a, b) => b.count - a.count), [facets]);
  const domains = useMemo(() => {
    const q = domainQuery.trim().toLowerCase();
    return [...(facets?.domains ?? [])].filter((d) => !q || d.domain.toLowerCase().includes(q)).sort((a, b) => b.count - a.count);
  }, [facets, domainQuery]);
  const maxDomain = Math.max(1, ...domains.map((d) => d.count));

  return (
    <div className="flex flex-col gap-6">
      {/* Favorites + account */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3 rounded-xl bg-fill px-3 py-2.5">
          <label htmlFor="fav-only" className="flex cursor-pointer items-center gap-2 text-sm font-medium text-fg">
            <Star className={cn('size-4', filters.favorite ? 'fill-amber-400 text-amber-500' : 'text-fg-2')} />
            Favorites only
          </label>
          <Switch id="fav-only" checked={filters.favorite} onChange={(v) => onChange({ fav: v ? '1' : undefined })} />
        </div>
        <AccountPicker value={filters.accountId} onChange={(v) => onChange({ account: v })} allLabel="All accounts" />
      </div>

      {/* Domain extensions */}
      <section className="flex flex-col gap-2.5" aria-label="Domain extensions">
        <FacetHeading
          action={
            filters.tld && (
              <button type="button" className="text-xs font-medium text-accent-text hover:underline" onClick={() => onChange({ tld: undefined })}>
                Clear
              </button>
            )
          }
        >
          Domain extensions
        </FacetHeading>
        {loading && !facets ? (
          <div className="flex flex-wrap gap-1.5">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-8 w-16 rounded-full" />
            ))}
          </div>
        ) : tlds.length === 0 ? (
          <p className="px-1 text-[0.8125rem] text-fg-3">No extensions yet</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {tlds.map((t) => {
              const active = filters.tld === t.tld;
              return (
                <motion.button
                  layout
                  key={t.tld}
                  type="button"
                  onClick={() => onChange({ tld: active ? undefined : t.tld })}
                  aria-pressed={active}
                  whileTap={{ scale: 0.95 }}
                  className={cn(
                    'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[0.8125rem] font-semibold transition-colors',
                    active ? 'border-transparent bg-accent text-on-accent' : 'border-input-border bg-glass-strong text-fg hover:bg-fill-hover',
                  )}
                >
                  {t.tld}
                  <span className={cn('text-xs font-medium tabular-nums', active ? 'text-on-accent' : 'text-fg-3')}>{t.count.toLocaleString()}</span>
                </motion.button>
              );
            })}
          </div>
        )}
      </section>

      {/* Domains */}
      <section className="flex min-h-0 flex-col gap-2.5" aria-label="Domains">
        <FacetHeading
          action={
            filters.domain && (
              <button type="button" className="text-xs font-medium text-accent-text hover:underline" onClick={() => onChange({ domain: undefined })}>
                Clear
              </button>
            )
          }
        >
          Domains {facets && <span className="font-medium normal-case tracking-normal text-fg-3">· {facets.domains.length.toLocaleString()}</span>}
        </FacetHeading>
        <Input
          leftIcon={<Search />}
          value={domainQuery}
          onChange={(e) => {
            setDomainQuery(e.target.value);
            setDomainLimit(DOMAIN_PAGE);
          }}
          placeholder="Filter domains"
          aria-label="Filter domains"
        />
        {loading && !facets ? (
          <div className="flex flex-col gap-1.5">
            {Array.from({ length: 8 }, (_, i) => (
              <Skeleton key={i} className="h-8 w-full" />
            ))}
          </div>
        ) : domains.length === 0 ? (
          <p className="px-1 py-2 text-[0.8125rem] text-fg-3">{domainQuery ? 'No matching domains' : 'No domains yet'}</p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {domains.slice(0, domainLimit).map((d) => {
              const active = filters.domain === d.domain;
              return (
                <li key={d.domain}>
                  <button
                    type="button"
                    onClick={() => onChange({ domain: active ? undefined : d.domain })}
                    aria-pressed={active}
                    className={cn('group relative flex w-full items-center gap-2 overflow-hidden rounded-lg px-2.5 py-1.5 text-left transition-colors', active ? 'bg-accent-soft' : 'hover:bg-fill-hover')}
                  >
                    {/* magnitude hint behind the label */}
                    <span aria-hidden className="absolute inset-y-1 left-0 rounded-r-md bg-fill transition-[width]" style={{ width: `${(d.count / maxDomain) * 100}%` }} />
                    {active ? <Check className="relative size-3.5 shrink-0 text-accent-text" strokeWidth={2.6} /> : <Globe className="relative size-3.5 shrink-0 text-fg-3" />}
                    <span className={cn('relative min-w-0 flex-1 truncate text-[0.8125rem]', active ? 'font-semibold text-accent-text' : 'font-medium text-fg')}>{d.domain}</span>
                    <span className="relative text-xs font-medium tabular-nums text-fg-2">{d.count.toLocaleString()}</span>
                  </button>
                </li>
              );
            })}
            {domains.length > domainLimit && (
              <li>
                <button type="button" onClick={() => setDomainLimit((l) => l + DOMAIN_PAGE * 2)} className="w-full rounded-lg px-2.5 py-2 text-left text-[0.8125rem] font-medium text-accent-text hover:bg-fill-hover">
                  Show {Math.min(DOMAIN_PAGE * 2, domains.length - domainLimit)} more…
                </button>
              </li>
            )}
          </ul>
        )}
      </section>
    </div>
  );
}
