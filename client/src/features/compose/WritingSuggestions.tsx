import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, CaseSensitive, Lightbulb, MessageCircle, SpellCheck, WandSparkles } from 'lucide-react';
import type { WritingSuggestion } from '@shared/types';
import { toast } from 'sonner';
import { Button } from '@/components/ui';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Floating } from './Floating';
import type { RichEditorHandle } from './RichEditor';
import type { Emitter } from './composeUtils';

const KIND_META: Record<WritingSuggestion['kind'], { label: string; icon: typeof SpellCheck; tone: string }> = {
  spelling: { label: 'Spelling', icon: SpellCheck, tone: 'text-danger' },
  grammar: { label: 'Grammar', icon: CaseSensitive, tone: 'text-warning' },
  clarity: { label: 'Clarity', icon: Lightbulb, tone: 'text-info' },
  tone: { label: 'Tone', icon: MessageCircle, tone: 'text-accent-text' },
  style: { label: 'Style', icon: WandSparkles, tone: 'text-success' },
};

const suggestionKey = (s: WritingSuggestion) => `${s.kind}|${s.original}|${s.replacement}`;

export function WritingSuggestions({ enabled, editor, changeEvents }: { enabled: boolean; editor: RefObject<RichEditorHandle | null>; changeEvents: Emitter<void> }) {
  const [items, setItems] = useState<WritingSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const dismissed = useRef(new Set<string>());
  const lastText = useRef<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);

  const run = useCallback(async () => {
    const ed = editor.current;
    if (!ed) return;
    const { text } = ed.extractText();
    if (text === lastText.current) return;
    lastText.current = text;
    abort.current?.abort();
    if (text.trim().length < 4) {
      setItems([]);
      return;
    }
    const ctrl = new AbortController();
    abort.current = ctrl;
    try {
      const res = await api<WritingSuggestion[]>('/ai/writing-check', { method: 'POST', body: { text }, signal: ctrl.signal });
      if (ctrl.signal.aborted) return;
      setItems(
        (Array.isArray(res) ? res : [])
          .filter((s) => s.original && !dismissed.current.has(suggestionKey(s)))
          .sort((a, b) => a.start - b.start),
      );
    } catch {
      /* writing assist is best-effort */
    }
  }, [editor]);

  useEffect(() => {
    if (!enabled) {
      setItems([]);
      lastText.current = null;
      return;
    }
    let timer = window.setTimeout(run, 900);
    const off = changeEvents.on(() => {
      clearTimeout(timer);
      timer = window.setTimeout(run, 900);
    });
    return () => {
      off();
      clearTimeout(timer);
      abort.current?.abort();
    };
  }, [enabled, changeEvents, run]);

  useEffect(() => {
    if (!items.length) setOpen(false);
  }, [items.length]);

  const remove = (s: WritingSuggestion, shift = 0) =>
    setItems((prev) => prev.filter((x) => x.id !== s.id).map((x) => (x.start >= s.end ? { ...x, start: x.start + shift, end: x.end + shift } : x)));

  const apply = (s: WritingSuggestion) => {
    const ok = editor.current?.applySuggestion(s);
    if (ok) remove(s, s.replacement.length - s.original.length);
    else {
      remove(s);
      toast.message('That text has changed', { description: 'The suggestion no longer applies.' });
    }
  };

  const dismiss = (s: WritingSuggestion) => {
    dismissed.current.add(suggestionKey(s));
    remove(s);
  };

  const applyAll = () => {
    // Apply from the end so earlier offsets stay valid.
    [...items].sort((a, b) => b.start - a.start).forEach((s) => editor.current?.applySuggestion(s));
    setItems([]);
    setOpen(false);
  };

  if (!enabled) return null;

  return (
    <>
      <AnimatePresence>
        {items.length > 0 && (
          <motion.button
            ref={anchor}
            type="button"
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ type: 'spring', stiffness: 500, damping: 34 }}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            className={cn(
              'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold transition-colors',
              open ? 'bg-accent text-on-accent' : 'bg-accent-soft text-accent-text hover:brightness-105',
            )}
          >
            <SpellCheck className="size-3.5" strokeWidth={2.2} />
            <span>
              {items.length}
              <span className="hidden @lg:inline"> suggestion{items.length === 1 ? '' : 's'}</span>
            </span>
          </motion.button>
        )}
      </AnimatePresence>
      <Floating open={open && items.length > 0} onClose={() => setOpen(false)} anchorRef={anchor} side="top" align="end" width={360} className="p-2">
        <div className="flex items-center justify-between px-2 pt-1 pb-2">
          <span className="text-sm font-semibold text-fg">Writing suggestions</span>
          {items.length > 1 && (
            <Button size="xs" variant="ghost" onClick={applyAll} className="text-accent-text">
              Apply all
            </Button>
          )}
        </div>
        <div className="scroll-area flex max-h-[min(52vh,420px)] flex-col gap-1">
          {items.map((s) => {
            const meta = KIND_META[s.kind] ?? KIND_META.style;
            const Icon = meta.icon;
            return (
              <div key={s.id} className="flex gap-2.5 rounded-xl px-2 py-2 hover:bg-fill">
                <span className={cn('mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-lg bg-fill', meta.tone)}>
                  <Icon className="size-3.5" strokeWidth={2.1} />
                </span>
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="text-[0.6875rem] font-semibold uppercase tracking-wide text-fg-3">{meta.label}</span>
                  <p className="text-[0.8125rem] leading-snug text-fg-2">{s.message}</p>
                  <p className="flex flex-wrap items-center gap-1.5 text-[0.8125rem]">
                    <span className="rounded-md bg-danger/10 px-1.5 text-fg line-through decoration-danger/70">{s.original}</span>
                    <ArrowRight className="size-3.5 text-fg-3" />
                    <span className="rounded-md bg-success/12 px-1.5 font-semibold text-fg">{s.replacement || '(remove)'}</span>
                  </p>
                  <div className="flex gap-1.5 pt-0.5">
                    <Button size="xs" variant="primary" onClick={() => apply(s)}>
                      Apply
                    </Button>
                    <Button size="xs" variant="ghost" onClick={() => dismiss(s)}>
                      Dismiss
                    </Button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </Floating>
    </>
  );
}
