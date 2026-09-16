import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { isToday, isYesterday } from 'date-fns';
import { MessageSquareText, Search, SquarePen, Trash2 } from 'lucide-react';
import type { AskConversation } from '@shared/types';
import { Button, Input, Skeleton, useConfirm } from '@/components/ui';
import { cn, timeAgo } from '@/lib/utils';

function bucket(ms: number): string {
  const d = new Date(ms);
  if (isToday(d)) return 'Today';
  if (isYesterday(d)) return 'Yesterday';
  if (Date.now() - ms < 7 * 86_400_000) return 'Previous 7 days';
  if (Date.now() - ms < 30 * 86_400_000) return 'Previous 30 days';
  return 'Older';
}

export function ConversationRail({
  conversations,
  loading,
  activeId,
  onSelect,
  onNew,
  onDelete,
}: {
  conversations: AskConversation[] | undefined;
  loading: boolean;
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  onDelete: (id: string) => void;
}) {
  const confirm = useConfirm();
  const [q, setQ] = useState('');

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = (conversations ?? []).filter((c) => !needle || c.title.toLowerCase().includes(needle));
    const map = new Map<string, AskConversation[]>();
    for (const c of list) {
      const b = bucket(c.updatedAt);
      map.set(b, [...(map.get(b) ?? []), c]);
    }
    return [...map.entries()];
  }, [conversations, q]);

  const remove = async (c: AskConversation) => {
    if (await confirm({ title: 'Delete this conversation?', description: `“${c.title || 'Untitled'}” and its answers will be removed.`, confirmLabel: 'Delete', danger: true })) onDelete(c.id);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-3 p-4 pb-3">
        <Button variant="primary" icon={<SquarePen className="size-4" />} onClick={onNew} className="w-full">
          New chat
        </Button>
        {(conversations?.length ?? 0) > 6 && <Input leftIcon={<Search />} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search chats" aria-label="Search conversations" />}
      </div>
      <nav className="scroll-area min-h-0 flex-1 px-2.5 pb-3" aria-label="Past conversations">
        {loading ? (
          <div className="flex flex-col gap-2 px-1.5">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-11 w-full" />
            ))}
          </div>
        ) : groups.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
            <MessageSquareText className="size-6 text-fg-3" />
            <p className="text-[0.8125rem] text-fg-2">{q ? 'No chats match.' : 'Your questions will be saved here.'}</p>
          </div>
        ) : (
          groups.map(([label, items]) => (
            <div key={label} className="mb-3">
              <div className="px-2.5 pb-1 pt-2 text-[0.6875rem] font-semibold uppercase tracking-wide text-fg-3">{label}</div>
              <ul className="flex flex-col gap-0.5">
                <AnimatePresence initial={false}>
                  {items.map((c) => {
                    const active = c.id === activeId;
                    return (
                      <motion.li key={c.id} layout initial={{ opacity: 0, x: -8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, height: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 36 }} className="group relative">
                        {active && <motion.span layoutId="ask-active" className="absolute inset-0 rounded-xl bg-accent-soft" transition={{ type: 'spring', stiffness: 500, damping: 40 }} />}
                        <button
                          type="button"
                          onClick={() => onSelect(c.id)}
                          aria-current={active ? 'page' : undefined}
                          className={cn('relative flex w-full flex-col rounded-xl px-2.5 py-2 pr-9 text-left transition-colors', !active && 'hover:bg-fill-hover')}
                        >
                          <span className={cn('truncate text-[0.8125rem]', active ? 'font-semibold text-accent-text' : 'font-medium text-fg')}>{c.title || 'Untitled chat'}</span>
                          <span className="text-xs text-fg-3">{timeAgo(c.updatedAt)}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => remove(c)}
                          aria-label={`Delete “${c.title || 'Untitled chat'}”`}
                          className="absolute right-1.5 top-1/2 flex size-7 -translate-y-1/2 items-center justify-center rounded-lg text-fg-2 opacity-0 transition-[opacity,background] hover:bg-danger/10 hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </motion.li>
                    );
                  })}
                </AnimatePresence>
              </ul>
            </div>
          ))
        )}
      </nav>
    </div>
  );
}
