import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { useRealtimeEvent } from '@/lib/realtime';
import { useComposer } from '@/lib/stores';
import { ComposerWindow } from './ComposerWindow';
import { setComposeNavigate, useComposeLocal } from './composeStore';

/**
 * Renders every open composer (from `useComposer().windows`) as glass windows docked bottom-right.
 * Other features open composers with `useComposer.getState().openComposer(init)`.
 */
export function ComposerHost() {
  const windows = useComposer((s) => s.windows);
  const toggleMaximize = useComposer((s) => s.toggleMaximize);
  const navigate = useNavigate();
  const anyUnsaved = useComposeLocal((s) => Object.keys(s.unsaved).length > 0);
  const maximized = windows.find((w) => w.maximized && !w.minimized);

  useEffect(() => {
    setComposeNavigate((to) => navigate(to));
    return () => setComposeNavigate(null);
  }, [navigate]);

  useRealtimeEvent('outbox:updated', (event) => {
    useComposeLocal.getState().updateStatus(event.item);
  });

  useEffect(() => {
    if (!anyUnsaved) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [anyUnsaved]);

  return (
    <div className="pointer-events-none fixed right-0 bottom-0 z-[45] flex max-w-full items-end justify-end gap-3 p-3">
      <AnimatePresence>
        {maximized && (
          <motion.div
            key="composer-scrim"
            className="pointer-events-auto fixed inset-0 z-[1] bg-slate-950/25 backdrop-blur-[3px] dark:bg-black/50"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => toggleMaximize(maximized.id)}
            aria-hidden
          />
        )}
      </AnimatePresence>
      <AnimatePresence initial={false}>
        {windows.map((w) => (
          <ComposerWindow key={w.id} win={w} />
        ))}
      </AnimatePresence>
    </div>
  );
}
