import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { CalendarPlus, Clock, History, MessageSquareQuote, Receipt, Sparkles, SquarePen, X } from 'lucide-react';
import type { AskConversation } from '@shared/types';
import { Badge, Button, IconButton, Skeleton } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { useQueryClient } from '@tanstack/react-query';
import { enter, useReducedMotionSetting } from '../dashboard/motion';
import { AIStatusBanner } from './AIStatusBanner';
import { AskComposer, type AskComposerHandle } from './AskComposer';
import { AssistantBubble, ErrorBubble, TypingIndicator, UserBubble, type AnswerMeta } from './AskThread';
import { ConversationRail } from './ConversationRail';
import { useAIStatus, useAsk, useConversation, useConversations, useDeleteConversation } from './useAsk';

const EXAMPLES: { icon: ReactNode; text: string; select?: string }[] = [
  { icon: <Clock />, text: 'When did I last receive an email from …?', select: '…' },
  { icon: <MessageSquareQuote />, text: 'Summarise what Priya said about the budget' },
  { icon: <Receipt />, text: 'Which invoices are due this month?' },
  { icon: <CalendarPlus />, text: 'Add my appointment with … to my calendar, remind me twice, one day before', select: '…' },
];

interface Pending {
  question: string;
  conversationId: string | null;
}

export function AskPage() {
  const reduced = useReducedMotionSetting();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const activeId = params.get('c');
  const activeRef = useRef(activeId);
  activeRef.current = activeId;

  const conversations = useConversations();
  const conversation = useConversation(activeId);
  const status = useAIStatus();
  const ask = useAsk();
  const deleteConversation = useDeleteConversation();

  const [accountId, setAccountId] = useState<string | undefined>();
  const [pending, setPending] = useState<Pending | null>(null);
  const [failure, setFailure] = useState<{ message: string; question: string; conversationId: string | null } | null>(null);
  const [meta, setMeta] = useState<Map<string, AnswerMeta>>(() => new Map());
  const [railOpen, setRailOpen] = useState(false);
  const composer = useRef<AskComposerHandle>(null);
  const bottom = useRef<HTMLDivElement>(null);

  const select = useCallback(
    (id: string | null) => {
      setFailure(null);
      setRailOpen(false);
      setParams(id ? { c: id } : {}, { replace: false });
      requestAnimationFrame(() => composer.current?.focus());
    },
    [setParams],
  );

  const send = useCallback(
    (question: string) => {
      const conversationId = activeRef.current;
      setPending({ question, conversationId });
      setFailure(null);
      ask.mutate(
        { question, conversationId, accountId: accountId ?? null, askedAt: Date.now() },
        {
          onSuccess: (res) => {
            const conv = qc.getQueryData<AskConversation>(qk.askConversation(res.conversationId));
            const index = (conv?.messages.length ?? 2) - 1;
            setMeta((m) => new Map(m).set(`${res.conversationId}#${index}`, { provider: res.provider, cached: res.cached }));
            setPending(null);
            // Only jump to the conversation if the user is still looking at the one they asked from.
            if (activeRef.current === conversationId && res.conversationId !== conversationId) {
              setParams({ c: res.conversationId }, { replace: !conversationId });
            }
          },
          onError: (err) => {
            setPending(null);
            setFailure({ message: errorMessage(err), question, conversationId });
          },
        },
      );
    },
    [ask, accountId, qc, setParams],
  );

  const messages = activeId ? (conversation.data?.messages ?? []) : [];
  const showPending = pending && pending.conversationId === activeId;
  const showFailure = failure && failure.conversationId === activeId;
  const isEmpty = !activeId && !showPending && !showFailure;
  const loadingThread = !!activeId && conversation.isLoading;

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: reduced === 'always' ? 'auto' : 'smooth', block: 'end' });
  }, [messages.length, showPending, showFailure, activeId, reduced]);

  const title = activeId ? conversation.data?.title || conversations.data?.find((c) => c.id === activeId)?.title || 'Conversation' : 'New chat';
  const providerLabel = status.data ? (status.data.provider === 'local' ? 'Built-in AI' : status.data.model || status.data.provider) : null;

  const rail = (
    <ConversationRail
      conversations={conversations.data}
      loading={conversations.isLoading}
      activeId={activeId}
      onSelect={select}
      onNew={() => select(null)}
      onDelete={(id) => {
        deleteConversation.mutate(id);
        if (id === activeId) select(null);
      }}
    />
  );

  return (
    <MotionConfig reducedMotion={reduced}>
      <div className="flex min-h-0 flex-1 pane-gap">
        {/* Conversations rail */}
        <motion.aside {...enter(0)} className="glass hidden w-[280px] shrink-0 flex-col overflow-hidden rounded-[var(--radius-xl)] md:flex" aria-label="Conversations">
          {rail}
        </motion.aside>
        <AnimatePresence>
          {railOpen && (
            <>
              <motion.div className="fixed inset-0 z-30 bg-slate-950/20 md:hidden" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setRailOpen(false)} />
              <motion.aside
                initial={{ x: '-105%' }}
                animate={{ x: 0 }}
                exit={{ x: '-105%' }}
                transition={{ type: 'spring', stiffness: 380, damping: 38 }}
                className="glass-strong fixed inset-y-3 left-3 z-40 flex w-[290px] flex-col overflow-hidden rounded-[var(--radius-xl)] md:hidden"
              >
                <div className="flex justify-end px-3 pt-3">
                  <IconButton label="Close" size="sm" onClick={() => setRailOpen(false)}>
                    <X />
                  </IconButton>
                </div>
                {rail}
              </motion.aside>
            </>
          )}
        </AnimatePresence>

        {/* Thread */}
        <motion.section {...enter(1)} className="glass relative flex min-w-0 flex-1 flex-col overflow-hidden rounded-[var(--radius-xl)]">
          <header className="flex items-center justify-between gap-3 px-5 py-3.5 hairline-b sm:px-6">
            <div className="flex min-w-0 items-center gap-2">
              <IconButton label="Show conversations" className="md:hidden" onClick={() => setRailOpen(true)}>
                <History />
              </IconButton>
              <h1 className="truncate text-[0.9375rem] font-semibold tracking-tight text-fg">{title}</h1>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {providerLabel && (
                <Badge tone="neutral" icon={<Sparkles />}>
                  {providerLabel}
                </Badge>
              )}
              {activeId && (
                <Button size="sm" variant="ghost" icon={<SquarePen className="size-4" />} onClick={() => select(null)}>
                  New chat
                </Button>
              )}
            </div>
          </header>

          <div className="scroll-area min-h-0 flex-1">
            <div className="mx-auto flex min-h-full w-full max-w-[860px] flex-col gap-6 px-4 py-6 sm:px-8">
              <AIStatusBanner status={status.data} />

              {isEmpty ? (
                <Welcome
                  onExample={(ex) => {
                    if (ex.select) composer.current?.fill(ex.text, ex.select);
                    else send(ex.text);
                  }}
                />
              ) : loadingThread ? (
                <div className="flex flex-col gap-6">
                  <Skeleton className="ml-auto h-11 w-2/5 rounded-[20px]" />
                  <Skeleton className="h-36 w-4/5 rounded-[20px]" />
                </div>
              ) : conversation.isError && activeId ? (
                <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center">
                  <p className="text-sm text-fg-2">This conversation couldn’t be loaded — it may have been deleted.</p>
                  <Button variant="secondary" onClick={() => select(null)}>
                    Start a new chat
                  </Button>
                </div>
              ) : (
                <div className="flex flex-col gap-6" aria-live="polite">
                  {messages.map((m, i) =>
                    m.role === 'user' ? (
                      <UserBubble key={`${m.createdAt}-${i}`} content={m.content} />
                    ) : (
                      <AssistantBubble key={`${m.createdAt}-${i}`} message={m} meta={activeId ? meta.get(`${activeId}#${i}`) : undefined} />
                    ),
                  )}
                  {showPending && (
                    <>
                      <UserBubble content={pending.question} pending />
                      <TypingIndicator />
                    </>
                  )}
                  {showFailure && (
                    <>
                      <UserBubble content={failure.question} />
                      <ErrorBubble message={failure.message} onRetry={() => send(failure.question)} />
                    </>
                  )}
                </div>
              )}
              <div ref={bottom} className="h-px" />
            </div>
          </div>

          <div className="px-4 pb-4 pt-2 sm:px-8 sm:pb-5">
            <div className="mx-auto w-full max-w-[860px]">
              <AskComposer ref={composer} onSend={send} busy={ask.isPending} accountId={accountId} onAccountChange={setAccountId} />
              <p className="mt-2 text-center text-xs text-fg-3">Answers come from your own mailbox and stay on your server. Check references before acting on them.</p>
            </div>
          </div>
        </motion.section>
      </div>
    </MotionConfig>
  );
}

function Welcome({ onExample }: { onExample: (ex: (typeof EXAMPLES)[number]) => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-8 py-6 text-center">
      <motion.div initial={{ opacity: 0, scale: 0.8, rotateY: -30 }} animate={{ opacity: 1, scale: 1, rotateY: 0 }} transition={{ type: 'spring', stiffness: 200, damping: 20 }} style={{ transformPerspective: 800 }} className="relative">
        <motion.span
          aria-hidden
          className="absolute inset-0 rounded-[28px] bg-gradient-to-br from-[#0a84ff] via-[#5e5ce6] to-[#af52de] blur-2xl"
          animate={{ opacity: [0.35, 0.6, 0.35], scale: [0.9, 1.05, 0.9] }}
          transition={{ duration: 5, repeat: Infinity, ease: 'easeInOut' }}
        />
        <span className="relative flex size-20 items-center justify-center rounded-[28px] bg-gradient-to-br from-[#0a84ff] via-[#5e5ce6] to-[#af52de] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_20px_40px_-16px_#5e5ce6]">
          <Sparkles className="size-9" strokeWidth={1.7} />
        </span>
      </motion.div>
      <div className="flex max-w-lg flex-col gap-2">
        <h2 className="font-display text-[1.75rem] font-semibold leading-tight tracking-[-0.025em] text-fg text-balance">Ask anything about your email</h2>
        <p className="text-[0.9375rem] leading-relaxed text-fg-2 text-balance">AuraMail searches every linked account, answers in plain language, and links the exact threads it used.</p>
      </div>
      <div className="grid w-full max-w-2xl grid-cols-1 gap-2.5 sm:grid-cols-2">
        {EXAMPLES.map((ex, i) => (
          <motion.button
            key={ex.text}
            type="button"
            onClick={() => onExample(ex)}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ type: 'spring', stiffness: 300, damping: 28, delay: 0.15 + i * 0.06 }}
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.98 }}
            className={cn('group flex items-start gap-3 rounded-2xl border border-separator bg-glass-strong p-4 text-left transition-shadow hover:shadow-[0_16px_30px_-20px_rgba(15,23,42,0.4)]')}
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent-text [&_svg]:size-4">{ex.icon}</span>
            <span className="pt-1 text-sm font-medium leading-snug text-fg">{ex.text}</span>
          </motion.button>
        ))}
      </div>
    </div>
  );
}
