import { useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Check, ChevronDown, Mailbox, Search } from 'lucide-react';
import { Input, Popover } from '@/components/ui';
import { useAccounts } from '@/lib/hooks';
import { cn } from '@/lib/utils';

export interface PickerOption {
  value: string;
  label: string;
  description?: string;
  count?: number;
  /** Renders a color dot (account color) */
  color?: string;
  icon?: ReactNode;
}

export function ColorDot({ color, className, size = 10 }: { color?: string | null; className?: string; size?: number }) {
  return (
    <span
      aria-hidden
      className={cn('inline-block shrink-0 rounded-full shadow-[inset_0_0_0_1px_rgba(0,0,0,0.08)]', className)}
      style={{ width: size, height: size, background: color ?? 'var(--fill-active)' }}
    />
  );
}

interface FilterPickerProps {
  /** Accessible name, e.g. "Account" */
  label: string;
  icon?: ReactNode;
  value: string | undefined;
  options: PickerOption[];
  onChange: (value: string | undefined) => void;
  /** Label of the "no filter" row & trigger text when empty, e.g. "All accounts" */
  allLabel: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  /** Offer "Use “typed text”" when the query doesn't match an option */
  allowCustom?: boolean;
  width?: number;
  align?: 'start' | 'end';
  className?: string;
  /** Trigger style: 'field' (input-like) or 'chip' (compact pill) */
  variant?: 'field' | 'chip';
}

/** Glass dropdown / combobox used by every filter row on Agent F pages. */
export function FilterPicker(props: FilterPickerProps) {
  const { label, icon, value, options, allLabel, width = 300, align = 'start', className, variant = 'field' } = props;
  const selected = options.find((o) => o.value === value);
  const text = selected?.label ?? value ?? allLabel;
  const active = !!value;
  return (
    <Popover
      align={align}
      width={width}
      trigger={({ open, toggle, ref }) => (
        <button
          ref={ref}
          type="button"
          onClick={toggle}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={`${label}: ${text}`}
          className={cn(
            'inline-flex max-w-full items-center gap-2 whitespace-nowrap text-[0.8125rem] font-medium transition-[background,border,box-shadow] duration-150 active:scale-[0.98]',
            variant === 'field' ? 'h-9 rounded-[10px] border px-3' : 'h-8 rounded-full border px-3',
            active ? 'border-transparent bg-accent-soft text-accent-text' : 'border-input-border bg-input text-fg hover:bg-fill-hover',
            open && !active && 'border-accent ring-[3px] ring-accent-soft',
            className,
          )}
        >
          {selected?.color ? <ColorDot color={selected.color} /> : icon ? <span className={cn('[&_svg]:size-4', active ? 'text-accent-text' : 'text-fg-2')}>{icon}</span> : null}
          <span className="min-w-0 max-w-[200px] truncate">{text}</span>
          <ChevronDown className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-180', active ? 'text-accent-text' : 'text-fg-3')} />
        </button>
      )}
    >
      {(close) => <PickerPanel {...props} close={close} />}
    </Popover>
  );
}

function PickerPanel({ value, options, onChange, allLabel, searchable, searchPlaceholder, allowCustom, close }: FilterPickerProps & { close: () => void }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const filtered = useMemo(
    () => (q ? options.filter((o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q) || o.description?.toLowerCase().includes(q)) : options),
    [options, q],
  );
  const custom = allowCustom && q && !options.some((o) => o.value.toLowerCase() === q) ? query.trim() : null;

  const pick = (v: string | undefined) => {
    onChange(v);
    close();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (filtered[0]) pick(filtered[0].value);
      else if (custom) pick(custom);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      (e.currentTarget.closest('[data-picker]')?.querySelector('[role="option"]') as HTMLElement | null)?.focus();
    }
  };

  const onListKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="option"]'));
    const i = items.indexOf(document.activeElement as HTMLElement);
    const next = items[Math.max(0, Math.min(items.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    next?.focus();
  };

  return (
    <div className="flex flex-col" data-picker>
      {searchable && (
        <div className="p-1 pb-1.5">
          <Input autoFocus leftIcon={<Search />} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown} placeholder={searchPlaceholder ?? 'Search…'} />
        </div>
      )}
      <div role="listbox" onKeyDown={onListKeyDown} className="scroll-area flex max-h-80 flex-col gap-0.5">
        {!q && <OptionRow selected={!value} label={allLabel} onClick={() => pick(undefined)} muted />}
        {filtered.map((o) => (
          <OptionRow key={o.value} selected={o.value === value} label={o.label} description={o.description} count={o.count} color={o.color} icon={o.icon} onClick={() => pick(o.value)} />
        ))}
        {custom && <OptionRow selected={false} label={`Use “${custom}”`} icon={<Search />} onClick={() => pick(custom)} />}
        {filtered.length === 0 && !custom && <p className="px-3 py-6 text-center text-sm text-fg-3">No matches</p>}
      </div>
    </div>
  );
}

function OptionRow({ selected, label, description, count, color, icon, onClick, muted }: { selected: boolean; label: string; description?: string; count?: number; color?: string; icon?: ReactNode; onClick: () => void; muted?: boolean }) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors focus:outline-none focus-visible:bg-fill-hover',
        selected ? 'bg-accent-soft' : 'hover:bg-fill-hover',
      )}
    >
      {color ? <ColorDot color={color} /> : icon ? <span className="text-fg-2 [&_svg]:size-4">{icon}</span> : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className={cn('truncate text-sm', selected ? 'font-semibold text-accent-text' : muted ? 'font-medium text-fg-2' : 'font-medium text-fg')}>{label}</span>
        {description && <span className="truncate text-xs text-fg-2">{description}</span>}
      </span>
      {count !== undefined && <span className="text-xs font-medium tabular-nums text-fg-3">{count.toLocaleString()}</span>}
      <Check className={cn('size-4 shrink-0 text-accent-text', selected ? 'opacity-100' : 'opacity-0')} strokeWidth={2.6} />
    </button>
  );
}

/** Account filter with color dots. Hidden when the user has only one account unless `alwaysShow`. */
export function AccountPicker({ value, onChange, alwaysShow, variant, align, allLabel = 'All accounts' }: { value: string | undefined; onChange: (v: string | undefined) => void; alwaysShow?: boolean; variant?: 'field' | 'chip'; align?: 'start' | 'end'; allLabel?: string }) {
  const { data: accounts } = useAccounts();
  const options = useMemo<PickerOption[]>(
    () => (accounts ?? []).map((a) => ({ value: a.id, label: a.displayName || a.email, description: a.displayName ? a.email : undefined, color: a.color })),
    [accounts],
  );
  if (!alwaysShow && options.length < 2 && !value) return null;
  return <FilterPicker label="Account" icon={<Mailbox />} value={value} options={options} onChange={onChange} allLabel={allLabel} width={300} variant={variant} align={align} />;
}
