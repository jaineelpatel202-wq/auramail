import { forwardRef, useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { Loader2 } from 'lucide-react';
import { avatarGradient, cn, initials } from '@/lib/utils';

/* ───────── Button ───────── */

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'glass' | 'link';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
  iconRight?: ReactNode;
}

const buttonVariants: Record<ButtonVariant, string> = {
  primary: 'bg-accent text-on-accent hover:bg-accent-hover shadow-[0_1px_2px_rgba(0,0,0,0.12),inset_0_1px_0_rgba(255,255,255,0.18)]',
  secondary: 'bg-glass-strong text-fg border border-input-border hover:bg-fill-hover shadow-[0_1px_2px_rgba(15,23,42,0.06)]',
  ghost: 'text-fg hover:bg-fill-hover',
  danger: 'bg-danger text-white hover:brightness-110 shadow-[0_1px_2px_rgba(0,0,0,0.12)]',
  glass: 'glass-soft text-fg hover:bg-fill-hover',
  link: 'text-accent-text hover:underline underline-offset-2 px-0! h-auto!',
};

const buttonSizes: Record<ButtonSize, string> = {
  xs: 'h-7 px-2.5 text-xs gap-1 rounded-md',
  sm: 'h-8 px-3 text-[0.8125rem] gap-1.5 rounded-lg',
  md: 'h-9 px-4 text-sm gap-2 rounded-[10px]',
  lg: 'h-11 px-5 text-[0.9375rem] gap-2 rounded-xl',
};

/**
 * The button's own styling, for the few things that must be an anchor rather than a button — a download, where
 * the browser's own download manager should take over. Shared so an <a> cannot drift away from the real thing.
 */
export function buttonClasses(variant: ButtonVariant = 'secondary', size: ButtonSize = 'md', className?: string) {
  return cn(
    'inline-flex items-center justify-center font-medium whitespace-nowrap select-none transition-[background,box-shadow,transform,filter] duration-150 active:scale-[0.98] disabled:opacity-50 disabled:active:scale-100',
    buttonVariants[variant],
    buttonSizes[size],
    className,
  );
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading, icon, iconRight, className, children, disabled, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      className={buttonClasses(variant, size, className)}
      {...rest}
    >
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
      {iconRight}
    </button>
  );
});

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  size?: 'sm' | 'md' | 'lg';
  active?: boolean;
  variant?: 'ghost' | 'glass' | 'primary';
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, size = 'md', active, variant = 'ghost', className, children, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex items-center justify-center rounded-[10px] transition-[background,color,transform] duration-150 active:scale-95 disabled:opacity-40',
        size === 'sm' && 'size-7 [&_svg]:size-4',
        size === 'md' && 'size-9 [&_svg]:size-[18px]',
        size === 'lg' && 'size-11 [&_svg]:size-5',
        variant === 'ghost' && 'text-fg-2 hover:text-fg hover:bg-fill-hover',
        variant === 'glass' && 'glass-soft text-fg hover:bg-fill-hover',
        variant === 'primary' && 'bg-accent text-on-accent hover:bg-accent-hover',
        active && 'bg-accent-soft text-accent-text hover:bg-accent-soft',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
});

/* ───────── Form controls ───────── */

const controlBase =
  'w-full bg-input text-fg border border-input-border rounded-[10px] px-3 text-sm transition-[border,box-shadow] duration-150 focus:outline-none focus:border-accent focus:ring-[3px] focus:ring-accent-soft disabled:opacity-60';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement> & { leftIcon?: ReactNode; invalid?: boolean }>(
  function Input({ className, leftIcon, invalid, ...rest }, ref) {
    if (leftIcon) {
      return (
        <div className={cn('relative', className)}>
          <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-3 [&_svg]:size-4">{leftIcon}</span>
          <input ref={ref} className={cn(controlBase, 'h-9 pl-9', invalid && 'border-danger')} {...rest} />
        </div>
      );
    }
    return <input ref={ref} className={cn(controlBase, 'h-9', invalid && 'border-danger', className)} {...rest} />;
  },
);

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={cn(controlBase, 'py-2 min-h-24 leading-relaxed', className)} {...rest} />;
});

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, children, ...rest }, ref) {
  return (
    <select
      ref={ref}
      className={cn(
        controlBase,
        'h-9 appearance-none pr-8 bg-[url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2712%27 height=%2712%27 viewBox=%270 0 24 24%27 fill=%27none%27 stroke=%27%236b7280%27 stroke-width=%272.5%27%3E%3Cpath d=%27m6 9 6 6 6-6%27/%3E%3C/svg%3E")] bg-[length:12px] bg-[right_0.75rem_center] bg-no-repeat',
        className,
      )}
      {...rest}
    >
      {children}
    </select>
  );
});

export function Field({ label, hint, error, children, className, htmlFor }: { label?: ReactNode; hint?: ReactNode; error?: ReactNode; children: ReactNode; className?: string; htmlFor?: string }) {
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {label && (
        <label htmlFor={htmlFor} className="text-[0.8125rem] font-medium text-fg">
          {label}
        </label>
      )}
      {children}
      {error ? <p className="text-xs font-medium text-danger">{error}</p> : hint ? <p className="text-xs text-fg-3">{hint}</p> : null}
    </div>
  );
}

export function Switch({ checked, onChange, disabled, label, description, id }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: ReactNode; description?: ReactNode; id?: string }) {
  const autoId = useId();
  const switchId = id ?? autoId;
  const control = (
    <button
      id={switchId}
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-[26px] w-[44px] shrink-0 items-center rounded-full transition-colors duration-200 disabled:opacity-50',
        checked ? 'bg-accent' : 'bg-fill-active',
      )}
    >
      <span
        className={cn(
          'inline-block size-[22px] rounded-full bg-white shadow-[0_2px_6px_rgba(0,0,0,0.2),0_0_0_0.5px_rgba(0,0,0,0.06)] transition-transform duration-200 ease-[cubic-bezier(0.3,1.4,0.6,1)]',
          checked ? 'translate-x-[20px]' : 'translate-x-[2px]',
        )}
      />
    </button>
  );
  if (!label) return control;
  return (
    <div className="flex items-start justify-between gap-6 py-1">
      <label htmlFor={switchId} className="flex flex-col gap-0.5 cursor-pointer">
        <span className="text-sm font-medium text-fg">{label}</span>
        {description && <span className="text-[0.8125rem] text-fg-2 leading-snug">{description}</span>}
      </label>
      {control}
    </div>
  );
}

export function Checkbox({ checked, onChange, label, disabled, className }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; disabled?: boolean; className?: string }) {
  return (
    <label className={cn('inline-flex items-center gap-2 cursor-pointer select-none text-sm text-fg', disabled && 'opacity-50 cursor-not-allowed', className)}>
      <input type="checkbox" className="size-4 rounded accent-[var(--accent)]" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export function SegmentedControl<T extends string>({ value, onChange, options, size = 'md', className }: { value: T; onChange: (v: T) => void; options: { value: T; label: ReactNode; icon?: ReactNode }[]; size?: 'sm' | 'md'; className?: string }) {
  return (
    <div className={cn('inline-flex rounded-[10px] bg-fill p-0.5 gap-0.5', className)} role="tablist">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-all duration-150 [&_svg]:size-3.5',
            size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-[0.8125rem]',
            value === o.value ? 'bg-glass-strong text-fg shadow-[0_1px_3px_rgba(15,23,42,0.12),0_0_0_0.5px_var(--glass-edge)]' : 'text-fg-2 hover:text-fg',
          )}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ───────── Display ───────── */

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'blue' | 'indigo' | 'violet' | 'pink' | 'orange' | 'amber' | 'emerald' | 'teal' | 'cyan';

const toneClasses: Record<BadgeTone, string> = {
  neutral: 'bg-fill-active text-fg-2',
  accent: 'bg-accent-soft text-accent-text',
  success: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300',
  warning: 'bg-amber-500/18 text-amber-800 dark:text-amber-300',
  danger: 'bg-rose-500/14 text-rose-700 dark:text-rose-300',
  blue: 'bg-blue-500/14 text-blue-800 dark:text-blue-300',
  indigo: 'bg-indigo-500/14 text-indigo-800 dark:text-indigo-300',
  violet: 'bg-violet-500/14 text-violet-800 dark:text-violet-300',
  pink: 'bg-pink-500/14 text-pink-800 dark:text-pink-300',
  orange: 'bg-orange-500/15 text-orange-800 dark:text-orange-300',
  amber: 'bg-amber-500/18 text-amber-800 dark:text-amber-300',
  emerald: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300',
  teal: 'bg-teal-500/15 text-teal-800 dark:text-teal-300',
  cyan: 'bg-cyan-500/15 text-cyan-800 dark:text-cyan-300',
};

export function Badge({ tone = 'neutral', children, className, icon }: { tone?: BadgeTone; children: ReactNode; className?: string; icon?: ReactNode }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-md px-1.5 py-px text-[0.6875rem] font-semibold leading-[1.1rem] whitespace-nowrap [&_svg]:size-3', toneClasses[tone], className)}>
      {icon}
      {children}
    </span>
  );
}

export function Avatar({ name, email, size = 36, color, className }: { name?: string; email?: string; size?: number; color?: string; className?: string }) {
  const seed = email || name || '?';
  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white select-none shadow-[inset_0_1px_0_rgba(255,255,255,0.25)]', className)}
      style={{ width: size, height: size, fontSize: Math.max(10, size * 0.38), background: color ?? avatarGradient(seed) }}
      aria-hidden
    >
      {initials(name || email || '?')}
    </span>
  );
}

export function Spinner({ className, size = 18 }: { className?: string; size?: number }) {
  return <Loader2 className={cn('animate-spin text-fg-3', className)} style={{ width: size, height: size }} />;
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-[5px] border border-input-border bg-glass-strong px-1 font-sans text-[0.6875rem] font-medium text-fg-2">{children}</kbd>;
}

export function Divider({ className, vertical }: { className?: string; vertical?: boolean }) {
  return <div className={cn(vertical ? 'w-px self-stretch bg-separator' : 'h-px w-full bg-separator', className)} />;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-fill-active', className)} />;
}

export function EmptyState({ icon, title, description, action, className }: { icon?: ReactNode; title: ReactNode; description?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center justify-center gap-3 px-6 py-12 text-center', className)}>
      {icon && <div className="flex size-14 items-center justify-center rounded-2xl bg-accent-soft text-accent-text [&_svg]:size-7">{icon}</div>}
      <div className="flex flex-col gap-1">
        <h3 className="text-[0.9375rem] font-semibold text-fg">{title}</h3>
        {description && <p className="max-w-sm text-sm text-fg-2 leading-relaxed">{description}</p>}
      </div>
      {action}
    </div>
  );
}

export function GlassPanel({ className, children, strong, ...rest }: React.HTMLAttributes<HTMLDivElement> & { strong?: boolean }) {
  return (
    <div className={cn(strong ? 'glass-strong' : 'glass', 'rounded-[var(--radius-xl)]', className)} {...rest}>
      {children}
    </div>
  );
}

export function SectionHeader({ title, description, actions, className }: { title: ReactNode; description?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-start justify-between gap-4', className)}>
      <div className="flex flex-col gap-0.5 min-w-0">
        <h2 className="text-[1.0625rem] font-semibold tracking-tight text-fg">{title}</h2>
        {description && <p className="text-sm text-fg-2">{description}</p>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}
