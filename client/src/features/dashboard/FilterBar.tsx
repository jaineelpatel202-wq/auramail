import { useMemo } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AtSign, CalendarRange, ChevronLeft, ChevronRight, Globe, Tag, X } from 'lucide-react';
import type { DashboardOverview, MailCategory } from '@shared/types';
import { Button, IconButton } from '@/components/ui';
import { useAccounts } from '@/lib/hooks';
import { CATEGORY_META, cn } from '@/lib/utils';
import { AccountPicker, ColorDot, FilterPicker, type PickerOption } from './FilterPicker';
import { spring } from './motion';
import type { DashboardFilters } from './useDashboard';
import { currentWeekStart, shiftWeek, weekLabel } from './weeks';

export function WeekNavigator({ week, label, onChange }: { week: string; label?: string; onChange: (week: string) => void }) {
  const isCurrent = week === currentWeekStart();
  return (
    <div className="flex items-center gap-2">
      <div className="glass-soft flex items-center gap-0.5 rounded-xl p-1">
        <IconButton label="Previous week" size="sm" onClick={() => onChange(shiftWeek(week, -1))}>
          <ChevronLeft />
        </IconButton>
        <div className="flex min-w-[168px] items-center justify-center gap-1.5 px-2 text-[0.8125rem] font-semibold text-fg" aria-live="polite">
          <CalendarRange className="size-4 text-fg-2" />
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span key={week} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={spring} className="tabular-nums">
              {label ?? weekLabel(week)}
            </motion.span>
          </AnimatePresence>
        </div>
        <IconButton label="Next week" size="sm" disabled={isCurrent} onClick={() => onChange(shiftWeek(week, 1))}>
          <ChevronRight />
        </IconButton>
      </div>
      <Button size="sm" variant={isCurrent ? 'ghost' : 'secondary'} disabled={isCurrent} onClick={() => onChange(currentWeekStart())}>
        This week
      </Button>
    </div>
  );
}

interface FilterBarProps {
  filters: DashboardFilters;
  senders: DashboardOverview['bySender'];
  domains: DashboardOverview['byDomain'];
  onChange: (patch: Partial<Record<'account' | 'category' | 'sender' | 'domain', string | undefined>>) => void;
  onClear: () => void;
}

export function FilterBar({ filters, senders, domains, onChange, onClear }: FilterBarProps) {
  const { data: accounts } = useAccounts();

  const categoryOptions = useMemo<PickerOption[]>(() => Object.entries(CATEGORY_META).map(([value, m]) => ({ value, label: m.label })), []);
  const senderOptions = useMemo<PickerOption[]>(
    () => senders.map((s) => ({ value: s.address, label: s.name || s.address, description: s.name ? s.address : undefined, count: s.count })),
    [senders],
  );
  const domainOptions = useMemo<PickerOption[]>(() => domains.map((d) => ({ value: d.domain, label: d.domain, count: d.count })), [domains]);

  const account = accounts?.find((a) => a.id === filters.accountId);
  const senderMeta = senders.find((s) => s.address === filters.sender);

  const chips: { key: 'account' | 'category' | 'sender' | 'domain'; label: string; prefix: string; color?: string }[] = [];
  if (filters.accountId) chips.push({ key: 'account', prefix: 'Account', label: account ? account.displayName || account.email : 'Unknown account', color: account?.color });
  if (filters.category) chips.push({ key: 'category', prefix: 'Category', label: CATEGORY_META[filters.category]?.label ?? filters.category });
  if (filters.sender) chips.push({ key: 'sender', prefix: 'From', label: senderMeta?.name ? `${senderMeta.name} <${filters.sender}>` : filters.sender });
  if (filters.domain) chips.push({ key: 'domain', prefix: 'Domain', label: filters.domain });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filters">
        <AccountPicker value={filters.accountId} onChange={(v) => onChange({ account: v })} alwaysShow />
        <FilterPicker
          label="Category"
          icon={<Tag />}
          value={filters.category}
          options={categoryOptions}
          onChange={(v) => onChange({ category: v as MailCategory | undefined })}
          allLabel="All categories"
          width={240}
        />
        <FilterPicker
          label="Sender"
          icon={<AtSign />}
          value={filters.sender}
          options={senderOptions}
          onChange={(v) => onChange({ sender: v })}
          allLabel="Any sender"
          searchable
          allowCustom
          searchPlaceholder="Name or email address"
          width={340}
        />
        <FilterPicker
          label="Domain"
          icon={<Globe />}
          value={filters.domain}
          options={domainOptions}
          onChange={(v) => onChange({ domain: v })}
          allLabel="Any domain"
          searchable
          allowCustom
          searchPlaceholder="e.g. acme-corp.com"
          width={300}
        />
      </div>
      <AnimatePresence initial={false}>
        {chips.length > 0 && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={spring}
            className="flex flex-wrap items-center gap-2 overflow-hidden"
            aria-label="Active filters"
          >
            <AnimatePresence mode="popLayout" initial={false}>
              {chips.map((c) => (
                <motion.span
                  layout
                  key={c.key}
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  transition={spring}
                  className="glass-soft inline-flex h-8 items-center gap-2 rounded-full pl-3 pr-1 text-[0.8125rem]"
                >
                  {c.color && <ColorDot color={c.color} size={8} />}
                  <span className="text-fg-2">{c.prefix}</span>
                  <span className="max-w-[260px] truncate font-semibold text-fg">{c.label}</span>
                  <button
                    type="button"
                    onClick={() => onChange({ [c.key]: undefined })}
                    aria-label={`Remove ${c.prefix.toLowerCase()} filter`}
                    className="flex size-6 items-center justify-center rounded-full text-fg-2 transition-colors hover:bg-fill-hover hover:text-fg"
                  >
                    <X className="size-3.5" />
                  </button>
                </motion.span>
              ))}
            </AnimatePresence>
            {chips.length > 1 && (
              <motion.span layout>
                <Button variant="link" size="sm" onClick={onClear} className={cn('ml-1')}>
                  Clear all
                </Button>
              </motion.span>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
