import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, Check, CircleAlert, Copy, Eye, EyeOff, Info, RefreshCw, ShieldCheck, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Input, Skeleton, Spinner, Switch } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { SettingsSection } from '@/lib/stores';
import { SECTION_BY_ID } from '../meta';
import { useSaveStatus } from './saveStatus';

export const spring = { type: 'spring', bounce: 0, duration: 0.34 } as const;

/** Inset hairline between stacked rows (skipped for the first row), like grouped lists on macOS. */
export const ROW_SEPARATOR =
  "relative not-first:before:absolute not-first:before:left-4 not-first:before:right-4 not-first:before:top-0 not-first:before:h-px not-first:before:bg-separator not-first:before:content-['']";

/* ───────── Icon tile ───────── */

export function IconTile({ icon: Icon, tint, size = 28, className }: { icon: LucideIcon; tint: [string, string]; size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn('inline-flex shrink-0 items-center justify-center text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_1px_2px_rgba(0,0,0,0.14)]', className)}
      style={{ width: size, height: size, borderRadius: Math.round(size * 0.28), background: `linear-gradient(180deg, ${tint[0]}, ${tint[1]})` }}
    >
      <Icon style={{ width: Math.round(size * 0.58), height: Math.round(size * 0.58) }} strokeWidth={2.1} />
    </span>
  );
}

/* ───────── Section page ───────── */

export function SectionPage({ id, actions, children, className }: { id: SettingsSection; actions?: ReactNode; children: ReactNode; className?: string }) {
  const meta = SECTION_BY_ID[id];
  return (
    <div className={cn('mx-auto flex w-full max-w-[880px] flex-col gap-8 px-5 pt-7 pb-14 sm:px-10', className)}>
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
        <div className="flex min-w-0 items-start gap-4">
          <IconTile icon={meta.icon} tint={meta.tint} size={44} className="mt-0.5" />
          <div className="min-w-0">
            <h2 className="font-display text-[1.5rem] leading-tight font-semibold tracking-[-0.02em] text-fg">{meta.label}</h2>
            <p className="mt-1 max-w-[560px] text-sm leading-relaxed text-fg-2">{meta.description}</p>
          </div>
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2 pt-1">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

/* ───────── Groups, cards & rows ───────── */

export function SettingsGroup({ title, description, actions, children, className }: { title?: ReactNode; description?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn('flex flex-col gap-2.5', className)}>
      {(title || actions) && (
        <div className="flex items-end justify-between gap-4 px-1">
          <div className="min-w-0">
            {title && <h3 className="text-[0.8125rem] font-semibold tracking-[-0.003em] text-fg">{title}</h3>}
            {description && <p className="mt-0.5 text-[0.8125rem] leading-snug text-fg-2">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function SettingsCard({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('rounded-[16px] border border-separator bg-fill', className)}>{children}</div>;
}

export interface SettingRowProps {
  label: ReactNode;
  description?: ReactNode;
  control?: ReactNode;
  htmlFor?: string;
  icon?: ReactNode;
  children?: ReactNode;
  disabled?: boolean;
  className?: string;
  /** Put the control under the label instead of on the right */
  stacked?: boolean;
}

export function SettingRow({ label, description, control, htmlFor, icon, children, disabled, className, stacked }: SettingRowProps) {
  const LabelTag = htmlFor ? 'label' : 'div';
  return (
    <div className={cn(ROW_SEPARATOR, 'px-4 py-3.5', className)}>
      <div className={cn('flex min-h-[2.25rem] gap-x-6 gap-y-3', stacked ? 'flex-col' : 'flex-wrap items-center justify-between sm:flex-nowrap')}>
        <div className="flex min-w-0 items-center gap-3">
          {icon}
          <div className="min-w-0">
            <LabelTag htmlFor={htmlFor} className={cn('block text-sm font-medium', disabled ? 'text-fg-2' : 'text-fg', htmlFor && !disabled && 'cursor-pointer')}>
              {label}
            </LabelTag>
            {description && <div className={cn('mt-0.5 text-[0.8125rem] leading-snug', disabled ? 'text-fg-3' : 'text-fg-2')}>{description}</div>}
          </div>
        </div>
        {control && <div className={cn('flex shrink-0 items-center gap-2', stacked && 'w-full')}>{control}</div>}
      </div>
      {children}
    </div>
  );
}

export function ToggleRow({ label, description, checked, onChange, disabled, icon }: { label: ReactNode; description?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; icon?: ReactNode }) {
  const id = useId();
  return <SettingRow label={label} description={description} htmlFor={id} icon={icon} disabled={disabled} control={<Switch id={id} checked={checked} onChange={onChange} disabled={disabled} />} />;
}

/** Height-animated reveal that keeps the grouped-row hairline. */
export function Reveal({ show, children, className }: { show: boolean; children: ReactNode; className?: string }) {
  return (
    <AnimatePresence initial={false}>
      {show && (
        <motion.div
          className={cn(ROW_SEPARATOR, 'overflow-hidden', className)}
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={spring}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* ───────── Feedback ───────── */

export function SaveIndicator() {
  const state = useSaveStatus((s) => s.state);
  return (
    <div className="flex h-7 min-w-[74px] items-center justify-end" aria-live="polite">
      <AnimatePresence mode="wait" initial={false}>
        {state === 'saving' && (
          <motion.span key="saving" className="flex items-center gap-1.5 text-xs font-medium text-fg-3" initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { delay: 0.25 } }} exit={{ opacity: 0 }}>
            <Spinner size={13} />
            Saving
          </motion.span>
        )}
        {state === 'saved' && (
          <motion.span
            key="saved"
            className="flex items-center gap-1 rounded-full bg-fill px-2 py-0.5 text-xs font-medium text-fg-2"
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0 }}
            transition={spring}
          >
            <Check className="size-3.5 text-success" strokeWidth={2.6} />
            Saved
          </motion.span>
        )}
        {state === 'error' && (
          <motion.span key="error" className="flex items-center gap-1 text-xs font-medium text-danger" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <CircleAlert className="size-3.5" />
            Not saved
          </motion.span>
        )}
      </AnimatePresence>
    </div>
  );
}

const calloutTones = {
  info: { icon: Info, cls: 'text-info' },
  success: { icon: ShieldCheck, cls: 'text-success' },
  warning: { icon: AlertTriangle, cls: 'text-warning' },
  danger: { icon: CircleAlert, cls: 'text-danger' },
};

export function Callout({ tone = 'info', icon, title, children, className }: { tone?: keyof typeof calloutTones; icon?: ReactNode; title?: ReactNode; children?: ReactNode; className?: string }) {
  const Icon = calloutTones[tone].icon;
  return (
    <div className={cn('flex gap-3 rounded-[14px] border border-separator bg-fill px-4 py-3', className)}>
      <span className={cn('mt-px shrink-0 [&_svg]:size-[18px]', calloutTones[tone].cls)}>{icon ?? <Icon />}</span>
      <div className="min-w-0 text-[0.8125rem] leading-relaxed text-fg-2">
        {title && <div className="text-sm font-semibold text-fg">{title}</div>}
        {children}
      </div>
    </div>
  );
}

export function LoadError({ error, onRetry, what = 'this section' }: { error: unknown; onRetry?: () => void; what?: string }) {
  return (
    <SettingsCard className="flex flex-col items-center gap-3 px-6 py-10 text-center">
      <span className="flex size-11 items-center justify-center rounded-full bg-fill-active text-danger">
        <CircleAlert className="size-5" />
      </span>
      <div>
        <p className="text-sm font-semibold text-fg">Couldn’t load {what}</p>
        <p className="mt-1 max-w-sm text-[0.8125rem] text-fg-2">{errorMessage(error)}</p>
      </div>
      {onRetry && (
        <Button size="sm" icon={<RefreshCw className="size-3.5" />} onClick={onRetry}>
          Try again
        </Button>
      )}
    </SettingsCard>
  );
}

export function RowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <SettingsCard>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={cn(ROW_SEPARATOR, 'flex items-center gap-3 px-4 py-4')}>
          <Skeleton className="size-9 rounded-full" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-3.5 w-1/3" />
            <Skeleton className="h-3 w-1/2" />
          </div>
          <Skeleton className="h-6 w-11 rounded-full" />
        </div>
      ))}
    </SettingsCard>
  );
}

/* ───────── Inputs ───────── */

/** Text input that saves on blur, Enter, or after the user pauses typing. */
export function AutosaveInput({
  value,
  onSave,
  debounceMs = 900,
  validate,
  className,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & { value: string; onSave: (v: string) => void; debounceMs?: number; validate?: (v: string) => string | null }) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  const lastSaved = useRef(value);
  const error = validate ? validate(draft) : null;

  useEffect(() => {
    if (!focused.current) {
      setDraft(value);
      lastSaved.current = value;
    }
  }, [value]);

  const commit = (v: string) => {
    if (v === lastSaved.current || (validate && validate(v))) return;
    lastSaved.current = v;
    onSave(v);
  };

  useEffect(() => {
    if (draft === lastSaved.current) return;
    const t = setTimeout(() => commit(draft), debounceMs);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, debounceMs]);

  return (
    <div className={cn('flex flex-col gap-1', className)}>
      <Input
        {...rest}
        value={draft}
        invalid={!!error}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={() => (focused.current = true)}
        onBlur={() => {
          focused.current = false;
          commit(draft);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      {error && <p className="text-xs font-medium text-danger">{error}</p>}
    </div>
  );
}

/** Slider that previews locally while dragging and saves once on release. */
export function RangeControl({
  id,
  value,
  min,
  max,
  step = 1,
  onCommit,
  format,
  className,
  label,
}: {
  id?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onCommit: (v: number) => void;
  format: (v: number) => string;
  className?: string;
  label?: string;
}) {
  const [local, setLocal] = useState(value);
  const dirty = useRef(false);
  useEffect(() => {
    if (!dirty.current) setLocal(value);
  }, [value]);
  const commit = () => {
    if (!dirty.current) return;
    dirty.current = false;
    if (local !== value) onCommit(local);
  };
  return (
    <div className={cn('flex items-center gap-3', className)}>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={local}
        aria-label={label}
        aria-valuetext={format(local)}
        onChange={(e) => {
          dirty.current = true;
          setLocal(Number(e.target.value));
        }}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
        className="h-1.5 w-44 cursor-pointer accent-[var(--accent)]"
      />
      <span className="min-w-10 text-right text-[0.8125rem] font-medium text-fg tabular-nums">{format(local)}</span>
    </div>
  );
}

export function PasswordInput({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  const [visible, setVisible] = useState(false);
  return (
    <div className={cn('relative', className)}>
      <Input {...rest} type={visible ? 'text' : 'password'} className="pr-10" />
      <button
        type="button"
        onClick={() => setVisible((v) => !v)}
        className="absolute top-1/2 right-1.5 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-fg-3 transition-colors hover:bg-fill-hover hover:text-fg"
        aria-label={visible ? 'Hide password' : 'Show password'}
        title={visible ? 'Hide password' : 'Show password'}
      >
        {visible ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  );
}

export async function copyText(text: string, label = 'Copied to clipboard') {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(label);
  } catch {
    toast.error('Couldn’t copy — select the text and copy it manually');
  }
}

export function CopyField({ value, label = 'Copy', mono = true }: { value: string; label?: string; mono?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-[10px] border border-input-border bg-input py-1 pr-1 pl-3">
      <code className={cn('min-w-0 flex-1 truncate text-[0.8125rem] text-fg', mono ? 'font-mono' : 'font-sans')} title={value}>
        {value}
      </code>
      <Button size="xs" variant="ghost" icon={<Copy className="size-3.5" />} onClick={() => copyText(value)} aria-label={`${label}: ${value}`}>
        {label}
      </Button>
    </div>
  );
}

/** Radio-style selectable card used for providers, sensitivity levels, body themes… */
export function OptionCard({
  selected,
  onSelect,
  title,
  description,
  icon,
  badge,
  children,
  className,
  disabled,
}: {
  selected: boolean;
  onSelect: () => void;
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
  children?: ReactNode;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <div
      className={cn(
        'relative flex flex-col rounded-[16px] border bg-fill transition-[border-color,box-shadow,background] duration-200',
        selected ? 'border-accent shadow-[0_0_0_3px_var(--accent-soft)]' : 'border-separator hover:bg-fill-hover',
        className,
      )}
    >
      <button
        type="button"
        role="radio"
        aria-checked={selected}
        disabled={disabled}
        onClick={onSelect}
        className="flex w-full items-start gap-3 rounded-[16px] px-4 py-3.5 text-left disabled:cursor-not-allowed"
      >
        {icon}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-fg">{title}</span>
            {badge}
          </div>
          {description && <div className="mt-0.5 text-[0.8125rem] leading-snug text-fg-2">{description}</div>}
        </div>
        <span className={cn('mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors', selected ? 'border-accent bg-accent' : 'border-input-border bg-input')}>
          {selected && <span className="size-[7px] rounded-full bg-white" />}
        </span>
      </button>
      {children}
    </div>
  );
}
