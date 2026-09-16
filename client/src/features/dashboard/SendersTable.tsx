import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { ArrowDown, ArrowUp, ArrowUpDown, Filter, Search } from 'lucide-react';
import type { DashboardOverview } from '@shared/types';
import { Avatar, Button, IconButton, Input, Skeleton } from '@/components/ui';
import { useAccounts } from '@/lib/hooks';
import { cn, formatListDate, formatFullDate } from '@/lib/utils';
import { CardEmpty, ChartCard } from './ChartCard';
import { ColorDot } from './FilterPicker';

type SortKey = 'name' | 'domain' | 'count' | 'lastDate';
type SortState = { key: SortKey; dir: 'asc' | 'desc' };
const PAGE = 25;

function Th({ k, sort, onSort, children, className }: { k: SortKey; sort: SortState; onSort: (k: SortKey) => void; children: React.ReactNode; className?: string }) {
  const active = sort.key === k;
  const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th scope="col" aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={cn('px-3 py-2.5 font-semibold', className)}>
      <button type="button" onClick={() => onSort(k)} className={cn('inline-flex items-center gap-1 rounded-md px-1 py-0.5 uppercase transition-colors hover:text-fg', active ? 'text-fg' : 'text-fg-2')}>
        {children}
        <Icon className={cn('size-3.5', active ? 'text-fg' : 'text-fg-3')} />
      </button>
    </th>
  );
}

export function SendersTable({
  data,
  loading,
  dimmed,
  index,
  onFilterSender,
}: {
  data: DashboardOverview | undefined;
  loading: boolean;
  dimmed: boolean;
  index: number;
  onFilterSender: (address: string) => void;
}) {
  const navigate = useNavigate();
  const { data: accounts } = useAccounts();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<SortState>({ key: 'count', dir: 'desc' });
  const [limit, setLimit] = useState(PAGE);

  const accountMap = useMemo(() => new Map((accounts ?? []).map((a) => [a.id, a])), [accounts]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = (data?.bySender ?? []).filter((s) => !needle || s.address.toLowerCase().includes(needle) || s.name.toLowerCase().includes(needle) || s.domain.toLowerCase().includes(needle));
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      switch (sort.key) {
        case 'name':
          return dir * (a.name || a.address).localeCompare(b.name || b.address);
        case 'domain':
          return dir * a.domain.localeCompare(b.domain) || b.count - a.count;
        case 'lastDate':
          return dir * (a.lastDate - b.lastDate);
        default:
          return dir * (a.count - b.count) || b.lastDate - a.lastDate;
      }
    });
  }, [data, q, sort]);

  const maxCount = Math.max(1, ...rows.map((r) => r.count));
  const open = (address: string) => navigate(`/search?q=${encodeURIComponent(`from:${address}`)}&scope=all`);

  const toggleSort = (key: SortKey) =>
    setSort((s) => (s.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: key === 'name' || key === 'domain' ? 'asc' : 'desc' }));

  return (
    <ChartCard
      index={index}
      id="all-senders"
      className="viz"
      title="All senders this week"
      description={data ? `${data.bySender.length.toLocaleString()} sender${data.bySender.length === 1 ? '' : 's'} · open a row to see their emails` : undefined}
      dimmed={dimmed}
      actions={
        <Input
          leftIcon={<Search />}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setLimit(PAGE);
          }}
          placeholder="Search senders"
          aria-label="Search senders"
          className="w-[240px]"
        />
      }
    >
      {loading ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <CardEmpty>{q ? `No senders match “${q}”.` : 'No senders this week.'}</CardEmpty>
      ) : (
        <>
          <div className="scroll-area -mx-2 px-2">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide hairline-b">
                  <Th k="name" sort={sort} onSort={toggleSort}>Sender</Th>
                  <Th k="domain" sort={sort} onSort={toggleSort}>Domain</Th>
                  <Th k="count" sort={sort} onSort={toggleSort} className="w-[22%]">
                    Emails
                  </Th>
                  <Th k="lastDate" sort={sort} onSort={toggleSort}>Last received</Th>
                  <th scope="col" className="px-3 py-2.5 font-semibold text-fg-2">
                    Accounts
                  </th>
                  <th scope="col" className="w-12 px-3 py-2.5">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, limit).map((s) => (
                  <tr
                    key={s.address}
                    tabIndex={0}
                    onClick={() => open(s.address)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        open(s.address);
                      }
                    }}
                    aria-label={`Open emails from ${s.name || s.address}`}
                    className="group cursor-pointer outline-none transition-colors hover:bg-fill-hover focus-visible:bg-fill-hover [&>td]:border-b [&>td]:border-separator"
                  >
                    <td className="px-3 py-2.5">
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar name={s.name} email={s.address} size={32} />
                        <div className="flex min-w-0 flex-col leading-tight">
                          <span className="truncate font-semibold text-fg">{s.name || s.address.split('@')[0]}</span>
                          <span className="truncate text-[0.8125rem] text-fg-2">{s.address}</span>
                        </div>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-fg-2">{s.domain}</td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-2.5">
                        <span className="w-8 text-right font-semibold tabular-nums text-fg">{s.count}</span>
                        <span className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-fill">
                          <span className="absolute inset-y-0 left-0 rounded-full bg-[var(--viz-received)]" style={{ width: `${(s.count / maxCount) * 100}%` }} />
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5 tabular-nums text-fg-2" title={formatFullDate(s.lastDate)}>
                      {formatListDate(s.lastDate)}
                    </td>
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-1.5">
                        {s.accountIds.map((id) => {
                          const a = accountMap.get(id);
                          return (
                            <span key={id} title={a ? a.displayName || a.email : 'Account'}>
                              <ColorDot color={a?.color} />
                            </span>
                          );
                        })}
                      </div>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <IconButton
                        label="Filter dashboard by this sender"
                        size="sm"
                        className="opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100 focus-visible:opacity-100"
                        onClick={(e) => {
                          e.stopPropagation();
                          onFilterSender(s.address);
                        }}
                      >
                        <Filter />
                      </IconButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > limit && (
            <div className="mt-4 flex justify-center">
              <Button variant="glass" size="sm" onClick={() => setLimit((l) => l + PAGE * 2)}>
                Show more ({(rows.length - limit).toLocaleString()} remaining)
              </Button>
            </div>
          )}
        </>
      )}
    </ChartCard>
  );
}
