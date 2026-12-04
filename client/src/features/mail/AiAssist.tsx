import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { CalendarPlus, ChevronDown, ListChecks, PenLine, RotateCw, Sparkles, WandSparkles } from 'lucide-react';
import { toast } from 'sonner';
import type { AIDraftResponse, AISuggestionsResponse, AISummary, CalendarCommandResponse, MessageDetail, ReplySuggestion } from '@shared/types';
import { looksLikeCalendarCommand } from '@shared/calendarCommand';
import { useNavigate } from 'react-router';
import { Button, Input, Skeleton, Spinner } from '@/components/ui';
import { errorMessage, get, post } from '@/lib/api';
import { useLocalStorage, useSettings } from '@/lib/hooks';
import { qk } from '@/lib/queryKeys';
import { useComposer } from '@/lib/stores';
import { cn } from '@/lib/utils';
import { textToParagraphs } from './emailHtml';
import { springs } from './motion';

/** Key for the free-text run, so the spinner does not follow the text being typed. */
const FREE_TEXT = '\u0000free-text';

/** AI assist card shown at the top of the latest message: summary, reply suggestions, AI drafting. */
export function AiAssist({ message, threadId, messageCount }: { message: MessageDetail; threadId: string; messageCount: number }) {
  const { data: settings } = useSettings();
  const openComposer = useComposer((s) => s.openComposer);
  const [open, setOpen] = useLocalStorage('am.mail.aiAssistOpen', true);
  const [summaryRequested, setSummaryRequested] = useState(false);
  const [running, setRunning] = useState<string | null>(null);
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);
  const [asking, setAsking] = useState(false);
  const [ask, setAsk] = useState('');
  const qc = useQueryClient();
  const navigate = useNavigate();
  /** The calendar entry the last command here made, so "remind me an hour before too" changes it. */
  const lastEntry = useRef<string | null>(null);

  /** The named things a reply can be told to do. Static on the server, so fetched once. */
  const commands = useQuery({
    queryKey: qk.aiCommands,
    queryFn: () => get<{ id: string; label: string; hint: string; replyOnly: boolean }[]>('/ai/commands'),
    staleTime: Infinity,
    retry: false,
  });
  const suggestionsEnabled = (settings?.ai.smartSuggestions ?? true) && !message.isOutgoing && !message.isDraft && !message.isSpam;

  const suggestions = useQuery({
    queryKey: qk.aiSuggestions(message.id),
    queryFn: () => post<AISuggestionsResponse>('/ai/suggestions', { messageId: message.id }),
    enabled: open && suggestionsEnabled,
    staleTime: 10 * 60_000,
    retry: false,
  });

  const summaryKey = messageCount > 1 ? threadId : message.id;
  const summary = useQuery({
    queryKey: qk.aiSummary(summaryKey),
    queryFn: () => post<AISummary>('/ai/summarize', messageCount > 1 ? { threadId } : { messageId: message.id }),
    enabled: summaryRequested,
    staleTime: 30 * 60_000,
    retry: false,
  });

  const applySuggestion = (s: ReplySuggestion) => {
    openComposer({ mode: 'reply', relatedMessageId: message.id, accountId: message.accountId, html: textToParagraphs(s.text) });
    // Park it so that whatever is finally sent — this text, or this text edited — becomes the lesson. Without
    // this the suggestions taught nothing, however many of them were used.
    void post('/ai/suggestions/used', { messageId: message.id, text: s.text, source: s.source }).catch(() => undefined);
  };

  /**
   * A named command writes the reply in the user's voice; free text does the same from a plain instruction.
   *
   * `key` is what the spinner is keyed to, so it stays stable while the free-text box is being edited. A local
   * model can take minutes, so if this card is gone by the time the answer lands — the user moved on — the
   * composer must not spring open over whatever they are reading now.
   */
  const runCommand = async (command: string, key = command) => {
    if (key === FREE_TEXT && looksLikeCalendarCommand(command)) return runCalendarCommand(command);
    setRunning(key);
    try {
      const draft = await post<AIDraftResponse>('/ai/command', { messageId: message.id, accountId: message.accountId, command });
      if (!mounted.current) return;
      openComposer({ mode: 'reply', relatedMessageId: message.id, accountId: message.accountId, html: textToParagraphs(draft.text) });
      setAsking(false);
      setAsk('');
    } catch (err) {
      if (mounted.current) toast.error('Couldn’t write that reply', { description: errorMessage(err) });
    } finally {
      if (mounted.current) setRunning(null);
    }
  };

  /** "Add this appointment to my calendar, remind me twice, one day before" — done here, no reply is written. */
  const runCalendarCommand = async (text: string) => {
    setRunning(FREE_TEXT);
    try {
      const res = await post<CalendarCommandResponse>('/ai/calendar', { text, messageId: message.id, accountId: message.accountId, entryId: lastEntry.current });
      if (!mounted.current) return;
      if (!res.ok) {
        toast.error('Nothing added to your calendar', { description: plain(res.answer), duration: 9000 });
        return;
      }
      if (res.entry) lastEntry.current = res.entry.id;
      void qc.invalidateQueries({ queryKey: ['calendar'] });
      toast.success(res.entry?.title ? `Calendar: ${res.entry.title}` : 'Added to your calendar', {
        description: plain(res.answer),
        duration: 9000,
        action: { label: 'Open calendar', onClick: () => navigate('/calendar') },
      });
      setAsk('');
    } catch (err) {
      if (mounted.current) toast.error('Couldn’t add it to your calendar', { description: errorMessage(err) });
    } finally {
      if (mounted.current) setRunning(null);
    }
  };

  const items = suggestions.data?.suggestions ?? [];
  const learnedCount = items.filter((s) => s.source === 'learned').length;

  return (
    <div className="overflow-hidden rounded-[16px] border border-separator bg-glass-strong">
      <div className="flex items-center gap-2.5 py-2 pr-2 pl-3">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-[9px] bg-gradient-to-br from-[#0a84ff] via-[#5e5ce6] to-[#af52de] text-white shadow-[0_4px_12px_-4px_rgba(94,92,230,0.6)]">
          <Sparkles className="size-3.5" strokeWidth={2.2} />
        </span>
        <button type="button" onClick={() => setOpen(!open)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left" aria-expanded={open}>
          <span className="text-[0.8125rem] font-semibold text-fg">AI assist</span>
          {learnedCount > 0 && !open && <span className="truncate text-xs text-fg-3">· {learnedCount} learned repl{learnedCount === 1 ? 'y' : 'ies'}</span>}
          <ChevronDown className={cn('size-3.5 text-fg-3 transition-transform duration-200', !open && '-rotate-90')} />
        </button>
        <div className="flex items-center gap-1">
          <Button
            size="xs"
            variant="ghost"
            icon={<ListChecks className="size-3.5" />}
            onClick={() => {
              setOpen(true);
              if (summaryRequested && summary.isError) void summary.refetch();
              setSummaryRequested(true);
            }}
            loading={summary.isFetching}
          >
            Summarize
          </Button>
          <Button
            size="xs"
            variant="ghost"
            className="text-accent-text"
            icon={<WandSparkles className="size-3.5" />}
            onClick={() => openComposer({ mode: 'reply', relatedMessageId: message.id, accountId: message.accountId, aiInstruction: '' })}
          >
            Draft reply with AI
          </Button>
        </div>
      </div>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={springs.panel} className="overflow-hidden">
            <div className="flex flex-col gap-3 px-3 pt-0.5 pb-3">
              {summaryRequested && <SummaryBlock state={summary} />}

              {suggestionsEnabled && (
                <div className="flex flex-col gap-1.5">
                  <div className="px-0.5 text-[0.6875rem] font-semibold tracking-wide text-fg-3 uppercase">Suggested replies</div>
                  {suggestions.isLoading ? (
                    <div className="flex flex-wrap gap-2" aria-busy>
                      <Skeleton className="h-8 w-44 rounded-full" />
                      <Skeleton className="h-8 w-32 rounded-full" />
                      <Skeleton className="h-8 w-52 rounded-full" />
                    </div>
                  ) : suggestions.isError ? (
                    <div className="flex items-center gap-2 text-xs text-fg-3">
                      Suggestions unavailable right now.
                      <button type="button" onClick={() => void suggestions.refetch()} className="inline-flex items-center gap-1 font-medium text-accent-text hover:underline">
                        <RotateCw className="size-3" /> Retry
                      </button>
                    </div>
                  ) : items.length === 0 ? (
                    <p className="text-xs text-fg-3">No suggestions for this message.</p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {items.map((s, i) => (
                        <motion.button
                          key={s.id}
                          type="button"
                          initial={{ opacity: 0, y: 6, scale: 0.98 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          transition={{ ...springs.snappy, delay: i * 0.04 }}
                          onClick={() => applySuggestion(s)}
                          title={s.text}
                          className={cn(
                            'group inline-flex max-w-full items-center gap-1.5 rounded-full border py-1.5 pr-3 pl-2.5 text-[0.8125rem] font-medium text-fg transition-[background,border-color,transform] duration-150 active:scale-[0.98]',
                            s.source === 'learned' ? 'border-accent-soft bg-accent-soft hover:border-accent' : 'border-input-border bg-input hover:border-accent hover:bg-accent-soft',
                          )}
                        >
                          {s.source === 'learned' ? (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-glass-strong px-1.5 py-px text-[0.625rem] font-bold tracking-wide text-accent-text uppercase">
                              <Sparkles className="size-2.5" strokeWidth={2.5} /> Learned
                            </span>
                          ) : s.source === 'ai' ? (
                            <Sparkles className="size-3.5 shrink-0 text-accent-text" />
                          ) : (
                            <PenLine className="size-3.5 shrink-0 text-fg-3" />
                          )}
                          <span className="truncate">{s.label || s.text}</span>
                        </motion.button>
                      ))}
                    </div>
                  )}
                  {learnedCount > 0 && <p className="px-0.5 text-[0.6875rem] text-fg-3">“Learned” suggestions come from how you replied to similar emails before.</p>}
                </div>
              )}

              {/* Commands: tell the reply what to do, instead of writing it from nothing. They need no model and
                  are not smart suggestions, so they stay when those are switched off. */}
              {!message.isOutgoing && !message.isDraft && (
                <div className="flex flex-col gap-1.5">
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {/* Every command is valid here: this card only appears on a message being read. */}
                    {(commands.data ?? []).map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        title={c.hint}
                        disabled={!!running}
                        onClick={() => void runCommand(c.id)}
                        className="inline-flex items-center gap-1 rounded-full border border-input-border bg-input px-2.5 py-1 text-xs font-medium text-fg-2 transition-colors hover:border-accent hover:bg-accent-soft hover:text-fg disabled:opacity-50"
                      >
                        {running === c.id ? <Spinner size={11} /> : null}
                        {c.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setAsking((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold text-accent-text hover:underline"
                    >
                      Tell it what to do…
                    </button>
                    <button
                      type="button"
                      disabled={!!running}
                      onClick={() => {
                        setAsking(true);
                        setAsk('Add this appointment to my calendar and remind me a day before');
                      }}
                      className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold text-accent-text hover:underline disabled:opacity-50"
                    >
                      <CalendarPlus className="size-3" />
                      Add to calendar…
                    </button>
                  </div>
                  {asking && (
                    <div className="flex items-center gap-2">
                      <Input
                        value={ask}
                        autoFocus
                        placeholder="e.g. tell them I’m on leave until the 4th — or: add this appointment to my calendar, remind me twice"
                        onChange={(e) => setAsk(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && ask.trim() && !running) void runCommand(ask.trim(), FREE_TEXT);
                          if (e.key === 'Escape') setAsking(false);
                        }}
                      />
                      <Button size="sm" variant="primary" loading={running === FREE_TEXT} disabled={!ask.trim() || !!running} onClick={() => void runCommand(ask.trim(), FREE_TEXT)}>
                        {looksLikeCalendarCommand(ask) ? 'Do it' : 'Write it'}
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function SummaryBlock({ state }: { state: { data?: AISummary; isLoading: boolean; isError: boolean; error: unknown } }) {
  if (state.isLoading) {
    return (
      <div className="flex flex-col gap-2 rounded-xl bg-fill p-3" aria-busy>
        <Skeleton className="h-3 w-5/6" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-3 w-2/3" />
      </div>
    );
  }
  if (state.isError) return <p className="rounded-xl bg-fill px-3 py-2 text-xs text-fg-2">Couldn't summarize: {errorMessage(state.error)}</p>;
  if (!state.data) return null;
  const { summary, keyPoints, actionItems } = state.data;
  return (
    <motion.div initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={springs.snappy} className="flex flex-col gap-2.5 rounded-xl bg-fill px-3.5 py-3">
      <p className="text-[0.875rem] leading-relaxed text-fg">{summary}</p>
      {keyPoints.length > 0 && (
        <div>
          <div className="mb-1 text-[0.6875rem] font-semibold tracking-wide text-fg-3 uppercase">Key points</div>
          <ul className="flex list-disc flex-col gap-0.5 pl-5 text-[0.8125rem] leading-relaxed text-fg-2 marker:text-fg-3">
            {keyPoints.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        </div>
      )}
      {actionItems.length > 0 && (
        <div>
          <div className="mb-1 text-[0.6875rem] font-semibold tracking-wide text-fg-3 uppercase">Action items</div>
          <ul className="flex flex-col gap-1 text-[0.8125rem] leading-relaxed text-fg">
            {actionItems.map((p, i) => (
              <li key={i} className="flex items-start gap-2">
                <span className="mt-[5px] size-3 shrink-0 rounded-[4px] border-[1.5px] border-accent" aria-hidden />
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </motion.div>
  );
}

/** The server's answers use **bold** for the Ask page; a toast shows plain text. */
function plain(text: string): string {
  return text.replace(/\*\*/g, '');
}
