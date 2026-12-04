import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { toast } from 'sonner';
import { ArrowDownLeft, ArrowUpRight, CalendarClock, Check, Copy, History, Mail, MessagesSquare, Pencil, Trash2, X } from 'lucide-react';
import type { Contact } from '@shared/types';
import { Avatar, Badge, Button, IconButton, Input, Textarea, useConfirm } from '@/components/ui';
import { useAccounts } from '@/lib/hooks';
import { useComposer } from '@/lib/stores';
import { formatFullDate, timeAgo } from '@/lib/utils';
import { ColorDot } from '../dashboard/FilterPicker';
import { ContactPhones } from './ContactPhones';
import { FavoriteButton } from './ContactViews';
import { useContactMutations } from './useContacts';

function Stat({ icon, label, value, hint }: { icon: React.ReactNode; label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-2xl bg-fill p-3.5" title={hint}>
      <span className="flex items-center gap-1.5 text-xs font-medium text-fg-2 [&_svg]:size-3.5 [&_svg]:text-fg-3">
        {icon}
        {label}
      </span>
      <span className="text-lg font-semibold leading-tight tracking-tight text-fg">{value}</span>
    </div>
  );
}

/** Side sheet: enters from the right and leaves the same way. A light scrim keeps focus without hiding the list. */
export function ContactDrawer({ contact, onClose }: { contact: Contact | null; onClose: () => void }) {
  useEffect(() => {
    if (!contact) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [contact, onClose]);

  return createPortal(
    <AnimatePresence>
      {contact && (
        <div className="fixed inset-0 z-[55]" role="dialog" aria-modal="true" aria-labelledby="contact-drawer-title">
          <motion.div className="absolute inset-0 bg-slate-950/15 dark:bg-black/40" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }} onClick={onClose} />
          <motion.aside
            key="drawer"
            initial={{ x: '104%' }}
            animate={{ x: 0 }}
            exit={{ x: '104%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 38 }}
            className="glass-strong absolute bottom-3 right-3 top-3 flex w-[min(440px,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-[var(--radius-xl)]"
          >
            <DrawerBody key={contact.id} contact={contact} onClose={onClose} />
          </motion.aside>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function DrawerBody({ contact: c, onClose }: { contact: Contact; onClose: () => void }) {
  const navigate = useNavigate();
  const confirm = useConfirm();
  const openComposer = useComposer((s) => s.openComposer);
  const { data: accounts } = useAccounts();
  const { update, remove } = useContactMutations();
  const [notes, setNotes] = useState(c.notes);
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState(c.name);
  const [copied, setCopied] = useState(false);

  const notesDirty = notes !== c.notes;
  const saveNotes = () => {
    if (!notesDirty) return;
    update.mutate({ id: c.id, notes }, { onSuccess: () => toast.success('Notes saved') });
  };
  const nameSaved = useRef(false);
  const saveName = () => {
    if (nameSaved.current) return;
    nameSaved.current = true;
    setEditingName(false);
    const next = name.trim();
    if (next !== c.name) update.mutate({ id: c.id, name: next });
  };

  const copyEmail = async () => {
    try {
      await navigator.clipboard.writeText(c.email);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      toast.error('Couldn’t copy to clipboard');
    }
  };

  const onDelete = async () => {
    const ok = await confirm({
      title: `Delete ${c.name || c.email}?`,
      description: c.source === 'auto' ? 'This removes the saved contact and notes. It may be re-created automatically if they email you again.' : 'This removes the contact and your notes.',
      confirmLabel: 'Delete contact',
      danger: true,
    });
    if (!ok) return;
    remove.mutate(c.id);
    onClose();
  };

  const contactAccounts = (accounts ?? []).filter((a) => c.accountIds.includes(a.id));

  return (
    <>
      <div className="flex items-center justify-between px-5 pt-4">
        <span className="text-xs font-semibold uppercase tracking-wide text-fg-3">Contact</span>
        <div className="flex items-center gap-1">
          <FavoriteButton contact={c} onToggle={() => update.mutate({ id: c.id, isFavorite: !c.isFavorite })} />
          <IconButton label="Close" size="sm" onClick={onClose}>
            <X />
          </IconButton>
        </div>
      </div>

      <div className="scroll-area flex min-h-0 flex-1 flex-col gap-6 px-5 pb-5 pt-2">
        {/* Identity */}
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.06 }} className="flex flex-col items-center gap-3 pt-2 text-center">
          <Avatar name={c.name} email={c.email} size={80} className="shadow-[0_18px_40px_-18px_rgba(15,23,42,0.55)]" />
          <div className="flex w-full min-w-0 flex-col items-center gap-1">
            {editingName ? (
              <Input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={saveName}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') saveName();
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    nameSaved.current = true;
                    setName(c.name);
                    setEditingName(false);
                  }
                }}
                placeholder="Name"
                aria-label="Contact name"
                className="max-w-[280px] text-center"
              />
            ) : (
              <button
                type="button"
                onClick={() => {
                  nameSaved.current = false;
                  setEditingName(true);
                }}
                className="group inline-flex max-w-full items-center gap-1.5 rounded-lg px-2 py-0.5 hover:bg-fill-hover" title="Edit name">
                <h2 id="contact-drawer-title" className="truncate text-xl font-semibold tracking-tight text-fg">
                  {c.name || c.email.split('@')[0]}
                </h2>
                <Pencil className="size-3.5 shrink-0 text-fg-3 opacity-0 transition-opacity group-hover:opacity-100" />
              </button>
            )}
            <button type="button" onClick={copyEmail} className="inline-flex max-w-full items-center gap-1.5 rounded-md px-1.5 text-sm text-fg-2 hover:text-fg" title="Copy email address">
              <span className="truncate">{c.email}</span>
              {copied ? <Check className="size-3.5 shrink-0 text-success" /> : <Copy className="size-3.5 shrink-0 text-fg-3" />}
            </button>
            <div className="mt-1 flex flex-wrap justify-center gap-1.5">
              <Badge tone="neutral">{c.domain}</Badge>
              <Badge tone="neutral">{c.tld}</Badge>
              <Badge tone={c.source === 'manual' ? 'accent' : 'neutral'}>{c.source === 'manual' ? 'Saved manually' : 'From your mail'}</Badge>
            </div>
          </div>
          <div className="mt-1 flex w-full gap-2">
            <Button
              variant="primary"
              className="flex-1"
              icon={<Mail className="size-4" />}
              onClick={() => {
                openComposer({ mode: 'new', to: [{ name: c.name, address: c.email }] });
                onClose();
              }}
            >
              Email
            </Button>
            <Button className="flex-1" icon={<MessagesSquare className="size-4" />} onClick={() => {
                onClose();
                navigate(`/search?q=${encodeURIComponent(`from:${c.email}`)}&scope=all`);
              }}>
              View conversations
            </Button>
          </div>
        </motion.div>

        <ContactPhones contact={c} />

        {/* Stats */}
        <div className="grid grid-cols-2 gap-2.5">
          <Stat icon={<ArrowDownLeft />} label="Received" value={c.receivedCount.toLocaleString()} />
          <Stat icon={<ArrowUpRight />} label="Sent" value={c.sentCount.toLocaleString()} />
          <Stat icon={<History />} label="First seen" value={<span className="text-[0.9375rem]">{timeAgo(c.firstSeenAt)}</span>} hint={formatFullDate(c.firstSeenAt)} />
          <Stat icon={<CalendarClock />} label="Last seen" value={<span className="text-[0.9375rem]">{timeAgo(c.lastSeenAt)}</span>} hint={formatFullDate(c.lastSeenAt)} />
        </div>

        {contactAccounts.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-2">Seen in</h3>
            <ul className="flex flex-col gap-1">
              {contactAccounts.map((a) => (
                <li key={a.id} className="flex items-center gap-2.5 rounded-xl bg-fill px-3 py-2 text-sm">
                  <ColorDot color={a.color} />
                  <span className="truncate font-medium text-fg">{a.displayName || a.email}</span>
                  {a.displayName && <span className="truncate text-fg-2">{a.email}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Notes */}
        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <label htmlFor="contact-notes" className="text-xs font-semibold uppercase tracking-wide text-fg-2">
              Notes
            </label>
            <AnimatePresence>
              {notesDirty && (
                <motion.span initial={{ opacity: 0, x: 6 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} className="flex gap-1">
                  <Button size="xs" variant="ghost" onClick={() => setNotes(c.notes)}>
                    Discard
                  </Button>
                  <Button size="xs" variant="primary" loading={update.isPending} onClick={saveNotes}>
                    Save
                  </Button>
                </motion.span>
              )}
            </AnimatePresence>
          </div>
          <Textarea
            id="contact-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) saveNotes();
            }}
            placeholder="Add a private note — how you know them, preferences, follow-ups…"
            className="min-h-32"
          />
          <p className="text-xs text-fg-3">Only visible to you · ⌘/Ctrl + Enter to save</p>
        </section>
      </div>

      <div className="flex items-center justify-between px-5 py-3.5 hairline-t">
        <Button variant="ghost" className="text-danger hover:bg-danger/10" icon={<Trash2 className="size-4" />} onClick={onDelete}>
          Delete contact
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Done
        </Button>
      </div>
    </>
  );
}
