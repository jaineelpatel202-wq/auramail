import { motion } from 'motion/react';
import { Inbox, Mail, Plus, ShieldCheck, Sparkles } from 'lucide-react';
import { Button, Kbd } from '@/components/ui';
import { useSettings, useTilt } from '@/lib/hooks';
import { useSettingsModal } from '@/lib/stores';
import { springs } from './motion';

/** Layered glass cards with depth — follows the pointer via useTilt. */
function GlassStack({ size = 'md' }: { size?: 'md' | 'lg' }) {
  const tilt = useTilt<HTMLDivElement>(10);
  const w = size === 'lg' ? 280 : 232;
  const h = size === 'lg' ? 190 : 156;
  return (
    <motion.div initial={{ opacity: 0, y: 18, rotateX: 14 }} animate={{ opacity: 1, y: 0, rotateX: 0 }} transition={springs.hero} style={{ transformPerspective: 1000 }}>
      <div ref={tilt.ref} onMouseMove={tilt.onMouseMove} onMouseLeave={tilt.onMouseLeave} className="tilt relative" style={{ width: w + 40, height: h + 44 }} aria-hidden>
        {/* back card */}
        <div
          className="glass-soft absolute rounded-[22px]"
          style={{ width: w, height: h, left: 36, top: 0, transform: 'translateZ(-40px) rotate(6deg)', opacity: 0.75 }}
        />
        {/* middle card */}
        <div className="glass absolute rounded-[22px]" style={{ width: w, height: h, left: 18, top: 14, transform: 'translateZ(-18px) rotate(2.5deg)' }}>
          <div className="absolute inset-x-5 top-5 h-2 w-16 rounded-full bg-fill-active" />
        </div>
        {/* front card */}
        <div className="glass-strong absolute flex flex-col gap-3 rounded-[22px] p-5" style={{ width: w, height: h, left: 0, top: 30, transform: 'translateZ(24px)' }}>
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 items-center justify-center rounded-full bg-gradient-to-br from-[#0a84ff] via-[#5e5ce6] to-[#af52de] text-white shadow-[0_6px_16px_-6px_rgba(94,92,230,0.7)]">
              <Mail className="size-4" strokeWidth={2.2} />
            </span>
            <div className="flex flex-1 flex-col gap-1.5">
              <span className="h-2 w-24 rounded-full bg-fill-active" />
              <span className="h-2 w-14 rounded-full bg-fill" />
            </div>
            <span className="size-2 rounded-full bg-accent" />
          </div>
          <span className="h-2 w-[85%] rounded-full bg-fill-active" />
          <span className="h-2 w-[70%] rounded-full bg-fill" />
          <span className="h-2 w-[55%] rounded-full bg-fill" />
          <div className="mt-auto flex gap-1.5">
            <span className="h-4 w-12 rounded-md bg-accent-soft" />
            <span className="h-4 w-9 rounded-md bg-fill-active" />
          </div>
        </div>
      </div>
    </motion.div>
  );
}

export function ReadingEmpty() {
  const { data: settings } = useSettings();
  const manualRead = !(settings?.reading.markAsReadOnOpen ?? false);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-7 px-8 py-10 text-center">
      <GlassStack />
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ ...springs.snappy, delay: 0.08 }} className="flex max-w-sm flex-col items-center gap-1.5">
        <h2 className="font-display text-[1.1875rem] font-semibold tracking-[-0.015em] text-fg">Select a conversation</h2>
        <p className="text-sm leading-relaxed text-fg-2">
          {manualRead ? 'Opening an email never marks it as read — you stay in control.' : 'Pick an email from the list to read it here.'}
        </p>
      </motion.div>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.18, duration: 0.3 }}
        className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs text-fg-3"
      >
        <span className="inline-flex items-center gap-1.5">
          <Kbd>J</Kbd>
          <Kbd>K</Kbd> navigate
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Kbd>E</Kbd> archive
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Kbd>R</Kbd> reply
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Kbd>U</Kbd> read/unread
        </span>
        <span className="inline-flex items-center gap-1.5">
          <Kbd>/</Kbd> search
        </span>
      </motion.div>
    </div>
  );
}

/** First-run: no linked accounts yet. */
export function WelcomeEmpty() {
  const openSettings = useSettingsModal((s) => s.openSettings);
  return (
    <div className="glass flex min-h-0 flex-1 items-center justify-center overflow-y-auto rounded-[var(--radius-xl)] px-6 py-10">
      <div className="flex max-w-lg flex-col items-center gap-8 text-center">
        <GlassStack size="lg" />
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...springs.snappy, delay: 0.1 }} className="flex flex-col items-center gap-2">
          <h1 className="text-[1.75rem] leading-tight font-semibold tracking-[-0.025em] text-balance text-fg">Link your first email account</h1>
          <p className="max-w-md text-[0.9375rem] leading-relaxed text-fg-2">
            Connect Gmail, Outlook, iCloud or any IMAP mailbox. Every account appears in one unified inbox, with its own folders right where you expect them.
          </p>
        </motion.div>
        <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ ...springs.snappy, delay: 0.16 }} className="flex flex-col items-center gap-5">
          <Button variant="primary" size="lg" icon={<Plus className="size-4" />} onClick={() => openSettings('accounts', { add: '1' })}>
            Link an account
          </Button>
          <div className="flex flex-wrap justify-center gap-2">
            {[
              { icon: <Inbox />, label: 'Unified inbox' },
              { icon: <Sparkles />, label: 'Private on-device AI' },
              { icon: <ShieldCheck />, label: 'Encrypted at rest' },
            ].map((f) => (
              <span key={f.label} className="glass-soft inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[0.8125rem] font-medium text-fg [&_svg]:size-3.5 [&_svg]:text-accent-text">
                {f.icon}
                {f.label}
              </span>
            ))}
          </div>
        </motion.div>
      </div>
    </div>
  );
}
