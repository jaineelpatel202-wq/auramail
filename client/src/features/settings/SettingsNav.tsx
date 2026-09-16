import { useMemo, useRef, type KeyboardEvent } from 'react';
import { motion } from 'motion/react';
import { ChevronRight, Search, SearchX, X } from 'lucide-react';
import type { User } from '@shared/types';
import { Avatar } from '@/components/ui';
import type { SettingsSection } from '@/lib/stores';
import { cn } from '@/lib/utils';
import { GROUP_LABELS, type SectionMeta, type SettingsGroupId } from './meta';
import { IconTile } from './components/kit';

interface SettingsNavProps {
  sections: SectionMeta[];
  active: SettingsSection;
  onSelect: (id: SettingsSection) => void;
  query: string;
  onQueryChange: (q: string) => void;
  user: User | null;
}

function matches(section: SectionMeta, q: string) {
  if (!q) return true;
  const hay = `${section.label} ${section.description} ${section.keywords} ${GROUP_LABELS[section.group]}`.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => hay.includes(word));
}

export function SettingsNav({ sections, active, onSelect, query, onQueryChange, user }: SettingsNavProps) {
  const listRef = useRef<HTMLDivElement>(null);
  const filtered = useMemo(() => sections.filter((s) => matches(s, query.trim())), [sections, query]);
  const isAdmin = user?.role === 'admin';

  const groups = useMemo(() => {
    const out: { id: SettingsGroupId; items: SectionMeta[] }[] = [];
    for (const s of filtered) {
      if (s.group === 'account' && !query.trim()) continue; // rendered as the profile card
      const g = out.find((x) => x.id === s.group);
      if (g) g.items.push(s);
      else out.push({ id: s.group, items: [s] });
    }
    return out;
  }, [filtered, query]);

  const focusItem = (dir: 1 | -1) => {
    const items = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('[data-nav-item]') ?? []);
    if (!items.length) return;
    const idx = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = idx === -1 ? (dir === 1 ? 0 : items.length - 1) : (idx + dir + items.length) % items.length;
    items[next].focus();
  };

  const onListKey = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      focusItem(e.key === 'ArrowDown' ? 1 : -1);
    }
  };

  const groupLabel = (id: SettingsGroupId) => (id === 'admin' && !isAdmin ? 'Your data' : GROUP_LABELS[id]);

  return (
    <nav aria-label="Settings sections" className="flex h-full min-h-0 flex-col">
      <div className="px-3 pt-4 pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-fg-3" />
          <input
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && filtered[0]) {
                e.preventDefault();
                onSelect(filtered[0].id);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                focusItem(1);
              } else if (e.key === 'Escape' && query) {
                e.preventDefault();
                e.stopPropagation();
                onQueryChange('');
              }
            }}
            placeholder="Search settings"
            aria-label="Search settings"
            className="h-8 w-full rounded-[9px] border border-input-border bg-input pr-8 pl-8 text-[0.8125rem] text-fg transition-[border,box-shadow] focus:border-accent focus:ring-[3px] focus:ring-accent-soft focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => onQueryChange('')}
              aria-label="Clear search"
              className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded-full bg-fill-active text-fg-2 hover:text-fg"
            >
              <X className="size-3" strokeWidth={2.6} />
            </button>
          )}
        </div>
      </div>

      <div ref={listRef} onKeyDown={onListKey} className="scroll-area min-h-0 flex-1 px-3 pb-4">
        {!query.trim() && user && (
          <button
            type="button"
            data-nav-item
            onClick={() => onSelect('profile')}
            aria-current={active === 'profile' ? 'page' : undefined}
            className={cn(
              'group relative mt-1 mb-3 flex w-full items-center gap-3 rounded-[12px] px-2.5 py-2.5 text-left transition-colors',
              active === 'profile' ? 'text-on-accent' : 'hover:bg-fill-hover',
            )}
          >
            {active === 'profile' && <motion.span layoutId="settings-nav-active" className="absolute inset-0 rounded-[12px] bg-accent" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} />}
            <Avatar name={user.name} email={user.email} size={40} className="relative" />
            <span className="relative min-w-0 flex-1">
              <span className={cn('block truncate text-sm font-semibold', active === 'profile' ? 'text-on-accent' : 'text-fg')}>{user.name}</span>
              <span className={cn('block truncate text-xs', active === 'profile' ? 'text-on-accent' : 'text-fg-2')}>Profile & password</span>
            </span>
            <ChevronRight className={cn('relative size-4 shrink-0', active === 'profile' ? 'text-on-accent' : 'text-fg-3')} />
          </button>
        )}

        {groups.map((g) => (
          <div key={g.id} className="mb-3" role="group" aria-labelledby={`settings-group-${g.id}`}>
            <div id={`settings-group-${g.id}`} className="px-2.5 pt-1 pb-1 text-[0.6875rem] font-semibold tracking-[0.02em] text-fg-3">
              {groupLabel(g.id)}
            </div>
            <ul className="flex flex-col gap-px">
              {g.items.map((s) => {
                const isActive = s.id === active;
                return (
                  <li key={s.id}>
                    <button
                      type="button"
                      data-nav-item
                      onClick={() => onSelect(s.id)}
                      aria-current={isActive ? 'page' : undefined}
                      className={cn('relative flex h-9 w-full items-center gap-2.5 rounded-[9px] px-2 text-left transition-colors', isActive ? 'text-on-accent' : 'text-fg hover:bg-fill-hover')}
                    >
                      {isActive && <motion.span layoutId="settings-nav-active" className="absolute inset-0 rounded-[9px] bg-accent" transition={{ type: 'spring', bounce: 0, duration: 0.3 }} />}
                      <IconTile icon={s.icon} tint={s.tint} size={24} className="relative" />
                      <span className="relative truncate text-[0.8125rem] font-medium">{s.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}

        {filtered.length === 0 && (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <SearchX className="size-6 text-fg-3" />
            <p className="text-[0.8125rem] font-medium text-fg">No settings match “{query.trim()}”</p>
            <p className="text-xs text-fg-2">Try words like “password”, “dark”, “IMAP” or “signature”.</p>
          </div>
        )}
      </div>
    </nav>
  );
}
