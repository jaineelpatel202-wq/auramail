import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { motion } from 'motion/react';
import { ArrowUp } from 'lucide-react';
import { Kbd } from '@/components/ui';
import { cn } from '@/lib/utils';
import { AccountPicker } from '../dashboard/FilterPicker';

export interface AskComposerHandle {
  /** Fill the input; selects `select` (e.g. "…") so the user can type over the placeholder. */
  fill: (text: string, select?: string) => void;
  focus: () => void;
}

export const AskComposer = forwardRef<AskComposerHandle, { onSend: (text: string) => void; busy: boolean; accountId: string | undefined; onAccountChange: (id: string | undefined) => void }>(
  function AskComposer({ onSend, busy, accountId, onAccountChange }, ref) {
    const [value, setValue] = useState('');
    const area = useRef<HTMLTextAreaElement>(null);

    useImperativeHandle(ref, () => ({
      fill: (text, select) => {
        setValue(text);
        requestAnimationFrame(() => {
          const el = area.current;
          if (!el) return;
          el.focus();
          const at = select ? text.indexOf(select) : -1;
          if (at >= 0) el.setSelectionRange(at, at + select!.length);
          else el.setSelectionRange(text.length, text.length);
        });
      },
      focus: () => area.current?.focus(),
    }));

    // Auto-grow up to ~8 lines.
    useLayoutEffect(() => {
      const el = area.current;
      if (!el) return;
      el.style.height = '0px';
      el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
    }, [value]);

    const submit = () => {
      const text = value.trim();
      if (!text || busy) return;
      onSend(text);
      setValue('');
    };

    const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault();
        submit();
      }
    };

    const canSend = !!value.trim() && !busy;

    return (
      <div className="glass-strong flex flex-col gap-2 rounded-[22px] p-2.5 pl-4 transition-shadow focus-within:shadow-[var(--glass-shadow),var(--glass-highlight),0_0_0_3px_var(--accent-soft)]">
        <div className="flex items-end gap-2">
          <textarea
            ref={area}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={onKeyDown}
            rows={1}
            placeholder="Ask anything about your email…"
            aria-label="Ask a question about your email"
            className="scroll-area max-h-[220px] min-h-[40px] flex-1 resize-none bg-transparent py-2 text-[0.9375rem] leading-relaxed text-fg outline-none"
          />
          <motion.button
            type="button"
            onClick={submit}
            disabled={!canSend}
            whileTap={canSend ? { scale: 0.9 } : undefined}
            aria-label="Send question"
            className={cn('mb-0.5 flex size-10 shrink-0 items-center justify-center rounded-full transition-colors', canSend ? 'bg-accent text-on-accent shadow-[0_8px_18px_-8px_var(--accent)] hover:bg-accent-hover' : 'bg-fill-active text-fg-3')}
          >
            <ArrowUp className="size-5" strokeWidth={2.4} />
          </motion.button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pr-1">
          <AccountPicker value={accountId} onChange={onAccountChange} variant="chip" allLabel="Search all accounts" />
          <span className="hidden items-center gap-1.5 text-xs text-fg-3 sm:flex">
            <Kbd>↵</Kbd> to send · <Kbd>⇧</Kbd>
            <Kbd>↵</Kbd> new line
          </span>
        </div>
      </div>
    );
  },
);
