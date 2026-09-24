import { useEffect, useId, useRef, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Cloud, Mail, Server, X } from 'lucide-react';
import type { AccountStatus, ConnectionTestResult, SaveToSentMode } from '@shared/types';
import { Field, Input, Select, Spinner } from '@/components/ui';
import { cn, timeAgo } from '@/lib/utils';
import { PasswordInput } from './kit';

/* ───────── Colors ───────── */

export const ACCOUNT_COLORS = ['#0a84ff', '#5e5ce6', '#bf5af2', '#ff375f', '#ff9f0a', '#30d158', '#14b8c4', '#8e8e93'];

export function ColorPicker({ value, onChange, label = 'Account color' }: { value: string; onChange: (color: string) => void; label?: string }) {
  const normalized = value.toLowerCase();
  const isCustom = !ACCOUNT_COLORS.includes(normalized);
  const hex = /^#[0-9a-f]{6}$/i.test(value) ? value : '#0a84ff';
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      {ACCOUNT_COLORS.map((c) => {
        const selected = normalized === c;
        return (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={c}
            onClick={() => onChange(c)}
            className="flex size-8 items-center justify-center rounded-full transition-transform hover:scale-110 active:scale-95"
          >
            <span
              className="flex size-6 items-center justify-center rounded-full transition-shadow"
              style={{
                background: c,
                boxShadow: selected ? `0 0 0 2px var(--glass-strong), 0 0 0 4px ${c}` : 'inset 0 1px 0 rgba(255,255,255,0.3), inset 0 -1px 2px rgba(0,0,0,0.15)',
              }}
            >
              {selected && <Check className="size-3.5 text-white" strokeWidth={3} />}
            </span>
          </button>
        );
      })}
      <label
        className="relative flex size-8 cursor-pointer items-center justify-center rounded-full transition-transform hover:scale-110"
        title="Custom color"
      >
        <span
          className="flex size-6 items-center justify-center rounded-full"
          style={{ background: 'conic-gradient(from 90deg, #ff375f, #ff9f0a, #ffd60a, #30d158, #0a84ff, #5e5ce6, #bf5af2, #ff375f)' }}
        >
          {isCustom && <span className="size-3.5 rounded-full border-2 border-white" style={{ background: value }} />}
        </span>
        <input type="color" value={hex} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label="Custom color" />
      </label>
    </div>
  );
}

/* ───────── Live status ───────── */

export type StatusTone = 'success' | 'info' | 'warning' | 'danger' | 'neutral';

export function describeStatus(status: AccountStatus | undefined, syncEnabled: boolean): { tone: StatusTone; label: string; detail: string | null; busy: boolean } {
  if (!syncEnabled) return { tone: 'neutral', label: 'Paused', detail: 'Sync is turned off for this account.', busy: false };
  if (!status) return { tone: 'neutral', label: 'Waiting', detail: null, busy: false };
  const { imap, smtp, sync } = status;
  if (sync.inProgress || imap.state === 'syncing') {
    const pct = sync.progress && sync.progress.total > 0 ? Math.round((sync.progress.done / sync.progress.total) * 100) : null;
    return { tone: 'info', label: pct !== null ? `Syncing ${pct}%` : 'Syncing', detail: sync.progress?.folder ? `Syncing ${sync.progress.folder}` : null, busy: true };
  }
  if (imap.state === 'error') return { tone: 'danger', label: 'Connection error', detail: imap.lastError, busy: false };
  if (imap.state === 'connecting') return { tone: 'warning', label: 'Connecting', detail: null, busy: true };
  if (imap.state === 'disconnected') return { tone: 'neutral', label: 'Offline', detail: imap.lastError, busy: false };
  if (imap.state === 'disabled') return { tone: 'neutral', label: 'Paused', detail: null, busy: false };
  if (smtp.state === 'error') return { tone: 'warning', label: 'Sending issue', detail: smtp.lastError ? `SMTP: ${smtp.lastError}` : 'SMTP check failed', busy: false };
  return { tone: 'success', label: imap.state === 'idle' ? 'Live' : 'Connected', detail: imap.idleSupported ? 'Receiving new mail instantly (IDLE)' : null, busy: false };
}

const pillTones: Record<StatusTone, { dot: string; text: string }> = {
  success: { dot: 'bg-success', text: 'text-fg' },
  info: { dot: 'bg-info', text: 'text-fg' },
  warning: { dot: 'bg-warning', text: 'text-fg' },
  danger: { dot: 'bg-danger', text: 'text-danger' },
  neutral: { dot: 'bg-fg-3', text: 'text-fg-2' },
};

export function StatusPill({ status, syncEnabled }: { status: AccountStatus | undefined; syncEnabled: boolean }) {
  const s = describeStatus(status, syncEnabled);
  const t = pillTones[s.tone];
  return (
    <span className={cn('inline-flex h-6 items-center gap-1.5 rounded-full bg-fill-active px-2 text-xs font-medium whitespace-nowrap', t.text)} title={s.detail ?? undefined}>
      <span className="relative flex size-2">
        {s.busy && <span className={cn('absolute inset-0 animate-ping rounded-full opacity-60', t.dot)} />}
        <span className={cn('relative size-2 rounded-full', t.dot)} />
      </span>
      {s.label}
    </span>
  );
}

export function lastSyncText(lastSyncAt: number | null | undefined) {
  return lastSyncAt ? `Synced ${timeAgo(lastSyncAt)}` : 'Not synced yet';
}

/* ───────── Provider logos ───────── */

const PROVIDER_STYLE: Record<string, { bg: string; label?: string; icon?: 'cloud' | 'server' | 'mail' }> = {
  gmail: { bg: 'linear-gradient(135deg, #ea4335, #c5221f)', label: 'G' },
  outlook: { bg: 'linear-gradient(135deg, #1a8cff, #0063b1)', label: 'O' },
  yahoo: { bg: 'linear-gradient(135deg, #7b2cf0, #5a00c7)', label: 'Y!' },
  icloud: { bg: 'linear-gradient(135deg, #5ac8fa, #1e7cf2)', icon: 'cloud' },
  zoho: { bg: 'linear-gradient(135deg, #f0b429, #d9480f)', label: 'Z' },
  fastmail: { bg: 'linear-gradient(135deg, #3b82f6, #1d4ed8)', label: 'F' },
  gmx: { bg: 'linear-gradient(135deg, #2f5bd3, #1c3d8f)', label: 'GMX' },
  custom: { bg: 'linear-gradient(135deg, #9ca3af, #4b5563)', icon: 'server' },
};

export function ProviderLogo({ provider, size = 40, name }: { provider: string; size?: number; name?: string }) {
  const style = PROVIDER_STYLE[provider] ?? { bg: 'linear-gradient(135deg, #9ca3af, #4b5563)', label: (name ?? provider).slice(0, 1).toUpperCase() || undefined, icon: name ? undefined : 'mail' };
  const iconSize = Math.round(size * 0.5);
  return (
    <span
      aria-hidden
      className="inline-flex shrink-0 items-center justify-center font-bold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_2px_6px_-2px_rgba(0,0,0,0.3)]"
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), background: style.bg, fontSize: style.label && style.label.length > 2 ? size * 0.28 : size * 0.42 }}
    >
      {style.icon === 'cloud' ? <Cloud style={{ width: iconSize, height: iconSize }} /> : style.icon === 'server' ? <Server style={{ width: iconSize, height: iconSize }} /> : style.icon === 'mail' ? <Mail style={{ width: iconSize, height: iconSize }} /> : style.label}
    </span>
  );
}

export const PROVIDER_NAMES: Record<string, string> = {
  gmail: 'Gmail',
  outlook: 'Outlook',
  yahoo: 'Yahoo',
  icloud: 'iCloud',
  zoho: 'Zoho',
  fastmail: 'Fastmail',
  gmx: 'GMX',
  custom: 'IMAP',
};

/* ───────── Server endpoint fields ───────── */

export interface EndpointDraft {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  password: string;
}

const DEFAULT_PORTS = { imap: { secure: 993, starttls: 143 }, smtp: { secure: 465, starttls: 587 } };

export function EndpointFields({
  kind,
  value,
  onChange,
  passwordPlaceholder,
  hidePassword,
  usernamePlaceholder,
}: {
  kind: 'imap' | 'smtp';
  value: EndpointDraft;
  onChange: (next: EndpointDraft) => void;
  passwordPlaceholder?: string;
  hidePassword?: boolean;
  usernamePlaceholder?: string;
}) {
  const id = useId();
  const set = (patch: Partial<EndpointDraft>) => onChange({ ...value, ...patch });
  const ports = DEFAULT_PORTS[kind];
  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-center gap-2">
        <span className="flex size-6 items-center justify-center rounded-md bg-accent-soft text-[0.625rem] font-bold text-accent-text">{kind === 'imap' ? 'IN' : 'OUT'}</span>
        <span className="text-[0.8125rem] font-semibold text-fg">{kind === 'imap' ? 'Incoming mail (IMAP)' : 'Outgoing mail (SMTP)'}</span>
      </div>
      <div className="grid grid-cols-[1fr_88px] gap-3">
        <Field label="Server" htmlFor={`${id}-host`}>
          <Input id={`${id}-host`} value={value.host} onChange={(e) => set({ host: e.target.value.trim() })} placeholder={kind === 'imap' ? 'imap.example.com' : 'smtp.example.com'} spellCheck={false} autoCapitalize="off" />
        </Field>
        <Field label="Port" htmlFor={`${id}-port`}>
          <Input id={`${id}-port`} type="number" min={1} max={65535} value={value.port || ''} onChange={(e) => set({ port: Number(e.target.value) })} className="tabular-nums" />
        </Field>
      </div>
      <Field label="Security" htmlFor={`${id}-sec`} hint={value.secure ? 'Encrypted from the first byte (implicit TLS).' : 'Connects, then upgrades to encryption (STARTTLS).'}>
        <Select
          id={`${id}-sec`}
          value={value.secure ? 'tls' : 'starttls'}
          onChange={(e) => {
            const secure = e.target.value === 'tls';
            const port = secure && value.port === ports.starttls ? ports.secure : !secure && value.port === ports.secure ? ports.starttls : value.port;
            set({ secure, port });
          }}
        >
          <option value="tls">SSL/TLS (port {ports.secure})</option>
          <option value="starttls">STARTTLS (port {ports.starttls})</option>
        </Select>
      </Field>
      <Field label="Username" htmlFor={`${id}-user`}>
        <Input id={`${id}-user`} value={value.user} onChange={(e) => set({ user: e.target.value })} placeholder={usernamePlaceholder ?? 'Usually your email address'} spellCheck={false} autoCapitalize="off" autoComplete="off" />
      </Field>
      {!hidePassword && (
        <Field label="Password" htmlFor={`${id}-pw`}>
          <PasswordInput id={`${id}-pw`} value={value.password} onChange={(e) => set({ password: e.target.value })} placeholder={passwordPlaceholder ?? 'Password or app password'} autoComplete="new-password" />
        </Field>
      )}
    </div>
  );
}

/* ───────── Save copy to Sent ───────── */

export const SAVE_TO_SENT: { value: SaveToSentMode; label: string; description: string }[] = [
  { value: 'auto', label: 'Automatic', description: 'Skips the copy for providers that already file sent mail themselves (like Gmail and Outlook) so nothing is duplicated.' },
  { value: 'always', label: 'Always', description: 'Uploads a copy of every message you send to this account’s Sent folder.' },
  { value: 'never', label: 'Never', description: 'Doesn’t upload a copy — choose this if your server already saves sent mail.' },
];

export const SYNC_WINDOWS = [
  { value: 7, label: 'Last week' },
  { value: 30, label: 'Last 30 days' },
  { value: 90, label: 'Last 3 months' },
  { value: 180, label: 'Last 6 months' },
  { value: 365, label: 'Last year' },
  { value: 1825, label: 'Last 5 years' },
  { value: 0, label: 'All mail' },
];

/* ───────── Connection checks ───────── */

type CheckState = 'idle' | 'running' | 'ok' | 'fail';

export function ConnectionChecks({ running, result, error, hosts }: { running: boolean; result: ConnectionTestResult | null; error?: string | null; hosts?: { imap?: string; smtp?: string } }) {
  const rows: { key: 'imap' | 'smtp'; title: string; state: CheckState; detail: ReactNode }[] = (['imap', 'smtp'] as const).map((key) => {
    const r = result?.[key];
    const title = key === 'imap' ? 'Incoming mail (IMAP)' : 'Outgoing mail (SMTP)';
    if (running) return { key, title, state: 'running', detail: hosts?.[key] ? `Connecting to ${hosts[key]}…` : 'Connecting…' };
    if (error) return { key, title, state: 'fail', detail: error };
    if (!r) return { key, title, state: 'idle', detail: 'Not tested yet' };
    if (r.ok) {
      const bits = [r.latencyMs != null ? `${r.latencyMs} ms` : null, key === 'imap' && result?.imap.folderCount != null ? `${result.imap.folderCount} folders found` : null].filter(Boolean);
      return { key, title, state: 'ok', detail: bits.length ? `Connected · ${bits.join(' · ')}` : 'Connected' };
    }
    return { key, title, state: 'fail', detail: r.error ?? 'Connection failed' };
  });

  return (
    <div className="flex flex-col gap-2">
      {rows.map((row, i) => (
        <motion.div
          key={row.key}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: 'spring', bounce: 0, duration: 0.35, delay: i * 0.06 }}
          className="flex items-start gap-3 rounded-[12px] border border-separator bg-fill px-3.5 py-3"
        >
          <CheckIcon state={row.state} />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium text-fg">{row.title}</div>
            <div className={cn('mt-0.5 text-[0.8125rem] break-words', row.state === 'fail' ? 'text-danger' : 'text-fg-2')}>{row.detail}</div>
          </div>
        </motion.div>
      ))}
    </div>
  );
}

function CheckIcon({ state }: { state: CheckState }) {
  return (
    <span className="relative mt-px flex size-6 shrink-0 items-center justify-center">
      <AnimatePresence mode="wait" initial={false}>
        {state === 'running' && (
          <motion.span key="run" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <Spinner size={20} className="text-accent-text" />
          </motion.span>
        )}
        {state === 'idle' && <motion.span key="idle" className="size-5 rounded-full border-2 border-input-border" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />}
        {(state === 'ok' || state === 'fail') && (
          <motion.span
            key={state}
            className={cn('flex size-6 items-center justify-center rounded-full text-white', state === 'ok' ? 'bg-success' : 'bg-danger')}
            initial={{ scale: 0.3, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ type: 'spring', bounce: 0.45, duration: 0.45 }}
          >
            {state === 'ok' ? <Check className="size-3.5" strokeWidth={3} /> : <X className="size-3.5" strokeWidth={3} />}
          </motion.span>
        )}
      </AnimatePresence>
    </span>
  );
}

/** Debounce a callback (latest args win). */
export function useDebouncedCallback<A extends unknown[]>(fn: (...args: A) => void, ms: number) {
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (...args: A) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => fnRef.current(...args), ms);
  };
}
