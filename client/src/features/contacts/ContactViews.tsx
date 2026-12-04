import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowDownLeft, ArrowUpRight, ChevronRight, Star } from 'lucide-react';
import type { Contact } from '@shared/types';
import { Avatar, Badge } from '@/components/ui';
import { useAccounts } from '@/lib/hooks';
import { cn, timeAgo } from '@/lib/utils';
import { ColorDot } from '../dashboard/FilterPicker';

/** Render big lists incrementally: grows by `step` whenever the sentinel scrolls into view. */
export function useIncremental(total: number, step: number, resetKey: unknown) {
  const [limit, setLimit] = useState(step);
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => setLimit(step), [resetKey, step]);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || limit >= total) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setLimit((l) => Math.min(total, l + step)), { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [limit, total, step]);
  return { limit, sentinel };
}

export function FavoriteButton({ contact, onToggle, className }: { contact: Contact; onToggle: (c: Contact) => void; className?: string }) {
  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.8 }}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(contact);
      }}
      aria-pressed={contact.isFavorite}
      aria-label={contact.isFavorite ? `Remove ${contact.name || contact.email} from favorites` : `Add ${contact.name || contact.email} to favorites`}
      className={cn('flex size-8 items-center justify-center rounded-lg transition-colors hover:bg-fill-hover', className)}
    >
      <motion.span key={String(contact.isFavorite)} initial={{ scale: contact.isFavorite ? 0.4 : 1, rotate: contact.isFavorite ? -40 : 0 }} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', stiffness: 520, damping: 18 }}>
        <Star className={cn('size-[18px]', contact.isFavorite ? 'fill-amber-400 text-amber-500' : 'text-fg-3')} />
      </motion.span>
    </motion.button>
  );
}

function Counts({ c }: { c: Contact }) {
  return (
    <span className="flex items-center gap-3 text-xs text-fg-2">
      <span className="inline-flex items-center gap-1" title={`${c.receivedCount} received from ${c.email}`}>
        <ArrowDownLeft className="size-3.5 text-fg-3" />
        <span className="font-semibold tabular-nums text-fg">{c.receivedCount.toLocaleString()}</span> received
      </span>
      <span className="inline-flex items-center gap-1" title={`${c.sentCount} sent to ${c.email}`}>
        <ArrowUpRight className="size-3.5 text-fg-3" />
        <span className="font-semibold tabular-nums text-fg">{c.sentCount.toLocaleString()}</span> sent
      </span>
    </span>
  );
}

function AccountDots({ ids }: { ids: string[] }) {
  const { data: accounts } = useAccounts();
  if (!accounts || accounts.length < 2) return null;
  return (
    <span className="flex items-center gap-1">
      {ids.slice(0, 4).map((id) => {
        const a = accounts.find((x) => x.id === id);
        return (
          <span key={id} title={a ? a.displayName || a.email : undefined}>
            <ColorDot color={a?.color} size={8} />
          </span>
        );
      })}
    </span>
  );
}

export function ContactCard({ c, index, onOpen, onToggleFavorite, selected }: { c: Contact; index: number; onOpen: (c: Contact) => void; onToggleFavorite: (c: Contact) => void; selected?: boolean }) {
  return (
    <motion.div
      role="button"
      tabIndex={0}
      layout="position"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ type: 'spring', stiffness: 380, damping: 32, delay: Math.min(index, 18) * 0.018 }}
      whileHover={{ y: -3 }}
      onClick={() => onOpen(c)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(c);
        }
      }}
      className={cn(
        'group relative flex cursor-pointer flex-col gap-3 rounded-2xl border p-4 outline-none transition-[background,border,box-shadow] duration-150 focus-visible:ring-[3px] focus-visible:ring-accent-soft',
        selected ? 'border-accent bg-accent-soft' : 'border-separator bg-glass-strong hover:shadow-[0_14px_30px_-18px_rgba(15,23,42,0.35)]',
      )}
    >
      <div className="flex items-start gap-3">
        <Avatar name={c.name} email={c.email} size={44} />
        <div className="flex min-w-0 flex-1 flex-col pt-0.5">
          <span className="truncate text-[0.9375rem] font-semibold text-fg">{c.name || c.email.split('@')[0]}</span>
          <span className="truncate text-[0.8125rem] text-fg-2">{c.email}</span>
          {c.phones?.[0] && <span className="truncate text-xs text-fg-3 tabular-nums">{c.phones[0].number}</span>}
        </div>
        <FavoriteButton contact={c} onToggle={onToggleFavorite} className="-mr-1.5 -mt-1.5" />
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Badge tone="neutral">{c.domain}</Badge>
        {c.source === 'manual' && <Badge tone="accent">Saved</Badge>}
      </div>
      <div className="flex flex-col gap-1.5 border-t border-separator pt-3">
        <Counts c={c} />
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs text-fg-3">Last seen {timeAgo(c.lastSeenAt)}</span>
          <AccountDots ids={c.accountIds} />
        </div>
      </div>
    </motion.div>
  );
}

export function ContactRow({ c, onOpen, onToggleFavorite, selected, showDomain = true }: { c: Contact; onOpen: (c: Contact) => void; onToggleFavorite: (c: Contact) => void; selected?: boolean; showDomain?: boolean }) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(c)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen(c);
        }
      }}
      className={cn(
        'group grid cursor-pointer grid-cols-[auto_minmax(0,1.6fr)_minmax(0,1fr)_auto_auto] items-center gap-4 rounded-xl px-3 py-2.5 outline-none transition-colors focus-visible:bg-fill-hover max-lg:grid-cols-[auto_minmax(0,1fr)_auto]',
        selected ? 'bg-accent-soft' : 'hover:bg-fill-hover',
      )}
    >
      <Avatar name={c.name} email={c.email} size={36} />
      <div className="flex min-w-0 flex-col">
        <span className="truncate text-sm font-semibold text-fg">{c.name || c.email.split('@')[0]}</span>
        <span className="truncate text-[0.8125rem] text-fg-2">{c.email}</span>
        {c.phones?.[0] && <span className="truncate text-xs text-fg-3 tabular-nums">{c.phones[0].number}</span>}
      </div>
      <div className="flex min-w-0 items-center gap-2 max-lg:hidden">
        {showDomain && <Badge tone="neutral">{c.domain}</Badge>}
        <Counts c={c} />
      </div>
      <span className="whitespace-nowrap text-xs text-fg-3 max-lg:hidden">{timeAgo(c.lastSeenAt)}</span>
      <FavoriteButton contact={c} onToggle={onToggleFavorite} />
    </div>
  );
}

interface Group {
  domain: string;
  tld: string;
  contacts: Contact[];
  received: number;
}

export function DomainGroups({ contacts, onOpen, onToggleFavorite, selectedId, resetKey }: { contacts: Contact[]; onOpen: (c: Contact) => void; onToggleFavorite: (c: Contact) => void; selectedId?: string; resetKey: string }) {
  const groups = useMemo<Group[]>(() => {
    const map = new Map<string, Group>();
    for (const c of contacts) {
      const g = map.get(c.domain) ?? { domain: c.domain, tld: c.tld, contacts: [], received: 0 };
      g.contacts.push(c);
      g.received += c.receivedCount;
      map.set(c.domain, g);
    }
    return [...map.values()].sort((a, b) => b.contacts.length - a.contacts.length || b.received - a.received || a.domain.localeCompare(b.domain));
  }, [contacts]);

  const defaultOpen = groups.length <= 8;
  const [toggled, setToggled] = useState<Set<string>>(new Set());
  const [showAll, setShowAll] = useState<Set<string>>(new Set());
  const { limit, sentinel } = useIncremental(groups.length, 30, resetKey);

  const isOpen = (d: string) => (toggled.has(d) ? !defaultOpen : defaultOpen);
  const flip = (set: Set<string>, d: string) => {
    const n = new Set(set);
    if (n.has(d)) n.delete(d);
    else n.add(d);
    return n;
  };

  return (
    <div className="flex flex-col gap-2">
      {groups.slice(0, limit).map((g) => {
        const open = isOpen(g.domain);
        const visible = showAll.has(g.domain) ? g.contacts : g.contacts.slice(0, 24);
        return (
          <section key={g.domain} className="overflow-hidden rounded-2xl border border-separator bg-glass-soft">
            <button type="button" onClick={() => setToggled((s) => flip(s, g.domain))} aria-expanded={open} className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-fill-hover">
              <motion.span animate={{ rotate: open ? 90 : 0 }} transition={{ type: 'spring', stiffness: 500, damping: 34 }} className="text-fg-2">
                <ChevronRight className="size-4" />
              </motion.span>
              <span className="flex size-8 items-center justify-center rounded-lg bg-fill text-sm font-bold uppercase text-fg-2">{g.domain.slice(0, 1)}</span>
              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                <span className="truncate text-sm font-semibold text-fg">{g.domain}</span>
                <span className="text-xs text-fg-2">
                  {g.contacts.length.toLocaleString()} contact{g.contacts.length === 1 ? '' : 's'} · {g.received.toLocaleString()} emails received
                </span>
              </span>
              <Badge tone="neutral">{g.tld}</Badge>
            </button>
            <AnimatePresence initial={false}>
              {open && (
                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: 'spring', stiffness: 380, damping: 38 }}>
                  <div className="flex flex-col gap-0.5 px-2 pb-2">
                    {visible.map((c) => (
                      <ContactRow key={c.id} c={c} onOpen={onOpen} onToggleFavorite={onToggleFavorite} selected={c.id === selectedId} showDomain={false} />
                    ))}
                    {g.contacts.length > visible.length && (
                      <button type="button" onClick={() => setShowAll((s) => flip(s, g.domain))} className="rounded-lg px-3 py-2 text-left text-[0.8125rem] font-medium text-accent-text hover:bg-fill-hover">
                        Show all {g.contacts.length.toLocaleString()}
                      </button>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </section>
        );
      })}
      {limit < groups.length && <div ref={sentinel} className="h-8" aria-hidden />}
    </div>
  );
}
