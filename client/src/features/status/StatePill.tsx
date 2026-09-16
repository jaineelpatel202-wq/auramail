import type { ReactNode } from 'react';
import { CircleCheck, CircleDashed, CircleOff, CircleX, LoaderCircle, Radio, Unplug } from 'lucide-react';
import type { AccountStatus, ImapState, SmtpState } from '@shared/types';
import { cn } from '@/lib/utils';

type Tone = 'success' | 'info' | 'warning' | 'danger' | 'neutral';

interface StateMeta {
  label: string;
  tone: Tone;
  icon: ReactNode;
  /** Animated live pulse on the dot */
  pulse?: boolean;
  spin?: boolean;
  description: string;
}

export const IMAP_META: Record<ImapState, StateMeta> = {
  connected: { label: 'Connected', tone: 'success', icon: <CircleCheck />, pulse: true, description: 'Connected to the IMAP server' },
  idle: { label: 'Live (IDLE)', tone: 'success', icon: <Radio />, pulse: true, description: 'Listening for new mail in real time' },
  syncing: { label: 'Syncing', tone: 'info', icon: <LoaderCircle />, spin: true, description: 'Downloading changes from the server' },
  connecting: { label: 'Connecting', tone: 'warning', icon: <CircleDashed />, pulse: true, description: 'Opening a connection…' },
  disconnected: { label: 'Disconnected', tone: 'neutral', icon: <Unplug />, description: 'Not connected — will retry automatically' },
  error: { label: 'Error', tone: 'danger', icon: <CircleX />, description: 'The last connection attempt failed' },
  disabled: { label: 'Sync paused', tone: 'neutral', icon: <CircleOff />, description: 'Sync is turned off for this account' },
};

export const SMTP_META: Record<SmtpState, StateMeta> = {
  ok: { label: 'Ready to send', tone: 'success', icon: <CircleCheck />, description: 'The SMTP server accepted our login' },
  error: { label: 'Error', tone: 'danger', icon: <CircleX />, description: 'The SMTP check failed' },
  unknown: { label: 'Not checked', tone: 'neutral', icon: <CircleDashed />, description: 'Run a check to verify sending' },
  checking: { label: 'Checking', tone: 'info', icon: <LoaderCircle />, spin: true, description: 'Verifying the SMTP server…' },
};

const TONE_CLASSES: Record<Tone, { pill: string; dot: string }> = {
  success: { pill: 'bg-success/12 text-success', dot: 'bg-success text-success' },
  info: { pill: 'bg-info/12 text-info', dot: 'bg-info text-info' },
  warning: { pill: 'bg-warning/14 text-warning', dot: 'bg-warning text-warning' },
  danger: { pill: 'bg-danger/12 text-danger', dot: 'bg-danger text-danger' },
  neutral: { pill: 'bg-fill-active text-fg-2', dot: 'bg-fg-3 text-fg-3' },
};

/** Status is never color-alone: dot + icon + label. */
export function StatePill({ meta, size = 'md' }: { meta: StateMeta; size?: 'sm' | 'md' }) {
  const tone = TONE_CLASSES[meta.tone];
  return (
    <span
      className={cn('inline-flex items-center gap-1.5 rounded-full font-semibold whitespace-nowrap', size === 'md' ? 'h-7 px-2.5 text-xs' : 'h-6 px-2 text-[0.6875rem]', tone.pill)}
      title={meta.description}
    >
      {meta.pulse ? (
        <span className={cn('pulse-ring size-2 rounded-full', tone.dot)} aria-hidden />
      ) : (
        <span className={cn('[&_svg]:size-3.5', meta.spin && '[&_svg]:animate-spin')} aria-hidden>
          {meta.icon}
        </span>
      )}
      {meta.label}
    </span>
  );
}

export type Health = 'healthy' | 'working' | 'attention' | 'paused';

export function accountHealth(s: AccountStatus, liveSyncing = false): Health {
  if (s.imap.state === 'error' || s.smtp.state === 'error') return 'attention';
  if (s.imap.state === 'disconnected') return 'attention';
  if (s.imap.state === 'disabled') return 'paused';
  if (s.imap.state === 'syncing' || s.imap.state === 'connecting' || s.sync.inProgress || liveSyncing) return 'working';
  return 'healthy';
}
