import { AnimatePresence, motion } from 'motion/react';
import { BellRing, X } from 'lucide-react';
import { Button } from '@/components/ui';

/** One-time, dismissible glass card (bottom-left) asking to enable instant browser notifications. */
export function PushPrompt({ open, busy, error, onEnable, onDismiss }: { open: boolean; busy: boolean; error: string | null; onEnable: () => void; onDismiss: () => void }) {
  return (
    <AnimatePresence>
      {open && (
        <motion.aside
          role="dialog"
          aria-labelledby="push-prompt-title"
          initial={{ opacity: 0, y: 24, scale: 0.96, rotateX: 10 }}
          animate={{ opacity: 1, y: 0, scale: 1, rotateX: 0 }}
          exit={{ opacity: 0, y: 24, scale: 0.97 }}
          transition={{ type: 'spring', stiffness: 320, damping: 30 }}
          style={{ transformPerspective: 1000 }}
          className="glass-strong fixed bottom-5 left-5 z-[70] md:left-[100px] flex w-[min(360px,calc(100vw-2.5rem))] flex-col gap-3 rounded-[22px] p-5"
        >
          <button type="button" onClick={onDismiss} aria-label="Not now" className="absolute right-3 top-3 flex size-7 items-center justify-center rounded-lg text-fg-2 transition-colors hover:bg-fill-hover hover:text-fg">
            <X className="size-4" />
          </button>
          <div className="flex items-center gap-3 pr-6">
            <motion.span
              className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-accent text-on-accent shadow-[0_10px_24px_-10px_var(--accent)]"
              animate={{ rotate: [0, -12, 10, -6, 3, 0] }}
              transition={{ duration: 0.9, delay: 0.5, ease: 'easeInOut' }}
            >
              <BellRing className="size-5" />
            </motion.span>
            <h2 id="push-prompt-title" className="text-[0.9375rem] font-semibold leading-snug tracking-tight text-fg">
              Get notified instantly when new mail arrives
            </h2>
          </div>
          <p className="text-[0.8125rem] leading-relaxed text-fg-2">Browser notifications work even when AuraMail is in the background — and you can add detected events to your calendar right from them.</p>
          {error && <p className="rounded-lg bg-danger/10 px-3 py-2 text-xs font-medium text-danger">{error}</p>}
          <div className="flex items-center justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={onDismiss}>
              Not now
            </Button>
            <Button variant="primary" size="sm" loading={busy} onClick={onEnable}>
              Turn on notifications
            </Button>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
