import { AnimatePresence, motion } from 'motion/react';
import { Cpu, ShieldCheck, TriangleAlert, X } from 'lucide-react';
import type { AIStatus } from '@shared/types';
import { Button } from '@/components/ui';
import { useLocalStorage } from '@/lib/hooks';
import { useSettingsModal } from '@/lib/stores';

/** Explains which AI is answering, with a path to a richer local model. Never blocks the page. */
export function AIStatusBanner({ status }: { status: AIStatus | undefined }) {
  const openSettings = useSettingsModal((s) => s.openSettings);
  const [dismissedLocal, setDismissedLocal] = useLocalStorage('am-ask-local-banner-dismissed', false);
  if (!status) return null;

  // Gemma selected but not usable yet (not downloaded, not enough memory…): the server falls back to the built-in engine
  const gemmaNotReady = status.provider === 'gemma' && status.model === 'auramail-local';
  const unavailable = (!status.available && status.provider !== 'local') || gemmaNotReady;
  const local = status.provider === 'local';
  const show = unavailable || (local && !dismissedLocal);

  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          initial={{ opacity: 0, y: -8, height: 0 }}
          animate={{ opacity: 1, y: 0, height: 'auto' }}
          exit={{ opacity: 0, y: -8, height: 0 }}
          transition={{ type: 'spring', stiffness: 380, damping: 36 }}
          className="overflow-hidden"
        >
          {unavailable ? (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-warning/30 bg-warning/10 px-4 py-3" role="status">
              <TriangleAlert className="size-5 shrink-0 text-warning" />
              <p className="min-w-0 flex-1 text-[0.8125rem] leading-snug text-fg">
                <span className="font-semibold">{gemmaNotReady ? 'Gemma isn’t ready' : status.provider === 'ollama' ? 'Ollama isn’t reachable' : 'Your local AI endpoint isn’t reachable'}</span>
                <span className="text-fg-2"> — answers use the built-in private AI until it’s {gemmaNotReady ? 'ready' : 'back'}.{status.note ? ` ${status.note}` : ''}</span>
              </p>
              <Button size="sm" variant="secondary" onClick={() => openSettings('ai')}>
                AI settings
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-accent-soft px-4 py-3" role="status">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-glass-strong text-accent-text">
                <ShieldCheck className="size-4" />
              </span>
              <p className="min-w-0 flex-1 text-[0.8125rem] leading-snug text-fg">
                <span className="font-semibold">Using built-in private AI.</span>{' '}
                <span className="text-fg-2">
                  {status.ollamaDetected
                    ? 'Ollama is running on this machine — switch to it in Settings → AI for richer answers.'
                    : 'Turn on Gemma in Settings → AI for richer answers. It runs inside AuraMail — nothing ever leaves your server.'}
                </span>
              </p>
              <div className="flex items-center gap-1">
                <Button size="sm" variant="secondary" icon={<Cpu className="size-3.5" />} onClick={() => openSettings('ai')}>
                  {status.ollamaDetected ? 'Use Ollama' : 'Set up Gemma'}
                </Button>
                <button type="button" onClick={() => setDismissedLocal(true)} aria-label="Dismiss" className="flex size-8 items-center justify-center rounded-lg text-fg-2 hover:bg-fill-hover hover:text-fg">
                  <X className="size-4" />
                </button>
              </div>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
