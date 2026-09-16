import { useState } from 'react';
import { useNavigate } from 'react-router';
import { format, isThisYear } from 'date-fns';
import { motion } from 'motion/react';
import { ArrowUpRight, Check, Copy, Database, RotateCcw, Sparkles, TriangleAlert, Zap } from 'lucide-react';
import type { AskReference } from '@shared/types';
import { Avatar, Button, IconButton } from '@/components/ui';
import { useAccounts, useCurrentUser } from '@/lib/hooks';
import { cn, displayName } from '@/lib/utils';
import { ColorDot } from '../dashboard/FilterPicker';
import { Markdown } from './Markdown';
import type { AskMessage } from './useAsk';

export interface AnswerMeta {
  provider: string;
  cached: boolean;
}

const bubbleSpring = { type: 'spring', stiffness: 380, damping: 32 } as const;

function refDate(ms: number): string {
  const d = new Date(ms);
  return isThisYear(d) ? format(d, 'EEE d MMM, HH:mm') : format(d, 'd MMM yyyy');
}

export function threadUrl(r: AskReference): string {
  const params = new URLSearchParams({ thread: r.threadId, message: r.messageId });
  return `/mail/unified/all?${params.toString()}`;
}

export function UserBubble({ content, pending }: { content: string; pending?: boolean }) {
  const user = useCurrentUser();
  return (
    <motion.div layout="position" initial={{ opacity: 0, y: 10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={bubbleSpring} className="flex items-end justify-end gap-2.5 pl-10 sm:pl-24">
      <div className={cn('rounded-[20px] rounded-br-md bg-accent px-4 py-2.5 text-[0.9375rem] leading-relaxed whitespace-pre-wrap break-words text-on-accent shadow-[0_8px_22px_-14px_var(--accent)]', pending && 'opacity-90')}>
        {content}
      </div>
      {user && <Avatar name={user.name} email={user.email} size={28} className="mb-0.5 hidden sm:inline-flex" />}
    </motion.div>
  );
}

function ReferenceCard({ r, n, highlighted }: { r: AskReference; n: number; highlighted: boolean }) {
  const navigate = useNavigate();
  const { data: accounts } = useAccounts();
  const account = accounts?.find((a) => a.id === r.accountId);
  return (
    <motion.button
      type="button"
      id={`ref-${r.messageId}`}
      onClick={() => navigate(threadUrl(r))}
      whileHover={{ y: -2 }}
      animate={highlighted ? { scale: [1, 1.02, 1] } : undefined}
      transition={{ duration: 0.35 }}
      className={cn(
        'group flex min-w-0 flex-col gap-2 rounded-2xl border bg-glass-strong p-3.5 text-left transition-[border,box-shadow] duration-150 hover:shadow-[0_14px_28px_-18px_rgba(15,23,42,0.4)]',
        highlighted ? 'border-accent ring-[3px] ring-accent-soft' : 'border-separator',
      )}
      title="Open the conversation"
    >
      <span className="flex items-center gap-2.5">
        <span className="relative">
          <Avatar name={r.from.name} email={r.from.address} size={30} />
          <span className="absolute -left-1.5 -top-1.5 flex size-4 items-center justify-center rounded-full bg-accent text-[0.625rem] font-bold text-on-accent shadow-[0_0_0_2px_var(--glass-strong)]">{n}</span>
        </span>
        <span className="flex min-w-0 flex-1 flex-col leading-tight">
          <span className="truncate text-[0.8125rem] font-semibold text-fg">{displayName(r.from)}</span>
          <span className="flex items-center gap-1.5 text-xs text-fg-2">
            {account && <ColorDot color={account.color} size={7} />}
            <span className="truncate">{refDate(r.date)}</span>
          </span>
        </span>
        <ArrowUpRight className="size-4 shrink-0 text-fg-3 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-fg" />
      </span>
      <span className="line-clamp-1 text-sm font-semibold text-fg">{r.subject || '(no subject)'}</span>
      {r.snippet && <span className="line-clamp-2 text-[0.8125rem] leading-snug text-fg-2">{r.snippet}</span>}
    </motion.button>
  );
}

export function AssistantBubble({ message, meta }: { message: AskMessage; meta?: AnswerMeta }) {
  const [copied, setCopied] = useState(false);
  const [cited, setCited] = useState<number | null>(null);
  const refs = message.references ?? [];

  const onCite = (n: number) => {
    const r = refs[n - 1];
    if (!r) return;
    setCited(n);
    document.getElementById(`ref-${r.messageId}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    setTimeout(() => setCited(null), 1600);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <motion.div layout="position" initial={{ opacity: 0, y: 12, rotateX: 6 }} animate={{ opacity: 1, y: 0, rotateX: 0 }} transition={bubbleSpring} style={{ transformPerspective: 1000 }} className="group flex gap-3 pr-2 sm:pr-10">
      <span className="mt-1 flex size-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#0a84ff] via-[#5e5ce6] to-[#af52de] text-white shadow-[0_8px_18px_-10px_#5e5ce6]">
        <Sparkles className="size-4" />
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="glass-strong rounded-[20px] rounded-tl-md px-5 py-4">
          <Markdown source={message.content} onCite={refs.length ? onCite : undefined} />
        </div>

        {refs.length > 0 && (
          <section className="flex flex-col gap-2" aria-label="References">
            <h3 className="px-1 text-[0.6875rem] font-semibold uppercase tracking-wide text-fg-2">
              References · {refs.length} email{refs.length === 1 ? '' : 's'}
            </h3>
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              {refs.map((r, i) => (
                <ReferenceCard key={`${r.messageId}-${i}`} r={r} n={i + 1} highlighted={cited === i + 1} />
              ))}
            </div>
          </section>
        )}

        <div className="flex items-center gap-2 px-1 text-xs text-fg-3 opacity-80 transition-opacity group-hover:opacity-100">
          {meta && (
            <>
              <span className="inline-flex items-center gap-1" title="AI provider that produced this answer">
                <Zap className="size-3" />
                {meta.provider}
              </span>
              {meta.cached && (
                <span className="inline-flex items-center gap-1 rounded-md bg-fill px-1.5 py-px" title="Served from the encrypted answer cache">
                  <Database className="size-3" />
                  cached
                </span>
              )}
            </>
          )}
          <IconButton label={copied ? 'Copied' : 'Copy answer'} size="sm" onClick={copy} className="size-6 [&_svg]:size-3.5">
            {copied ? <Check /> : <Copy />}
          </IconButton>
        </div>
      </div>
    </motion.div>
  );
}

export function TypingIndicator() {
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={bubbleSpring} className="flex gap-3" role="status" aria-label="AuraMail is reading your email">
      <span className="mt-1 flex size-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#0a84ff] via-[#5e5ce6] to-[#af52de] text-white">
        <motion.span animate={{ rotate: 360 }} transition={{ duration: 3, repeat: Infinity, ease: 'linear' }} className="flex">
          <Sparkles className="size-4" />
        </motion.span>
      </span>
      <div className="glass-strong flex items-center gap-3 rounded-[20px] rounded-tl-md px-5 py-3.5">
        <span className="flex items-center gap-1.5" aria-hidden>
          {[0, 1, 2].map((i) => (
            <motion.span
              key={i}
              className="size-2 rounded-full bg-fg-3"
              animate={{ y: [0, -5, 0], opacity: [0.5, 1, 0.5] }}
              transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15, ease: 'easeInOut' }}
            />
          ))}
        </span>
        <span className="text-[0.8125rem] text-fg-2">Searching your mail…</span>
      </div>
    </motion.div>
  );
}

export function ErrorBubble({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={bubbleSpring} className="flex gap-3" role="alert">
      <span className="mt-1 flex size-8 shrink-0 items-center justify-center rounded-xl bg-danger/12 text-danger">
        <TriangleAlert className="size-4" />
      </span>
      <div className="flex flex-col items-start gap-2.5 rounded-[20px] rounded-tl-md border border-danger/25 bg-danger/8 px-5 py-3.5">
        <p className="text-sm text-fg">
          <span className="font-semibold">Couldn’t get an answer.</span> <span className="text-fg-2">{message}</span>
        </p>
        <Button size="sm" variant="secondary" icon={<RotateCcw className="size-3.5" />} onClick={onRetry}>
          Try again
        </Button>
      </div>
    </motion.div>
  );
}
