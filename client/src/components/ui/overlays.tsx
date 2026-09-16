import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button, IconButton } from './primitives';

const spring = { type: 'spring', stiffness: 420, damping: 34, mass: 0.8 } as const;

/* ───────── Modal ───────── */

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'full';
  className?: string;
  /** Hide default header (render your own) */
  bare?: boolean;
  dismissible?: boolean;
}

const modalSizes = {
  sm: 'max-w-md',
  md: 'max-w-xl',
  lg: 'max-w-3xl',
  xl: 'max-w-5xl',
  full: 'max-w-[min(1320px,calc(100vw-2rem))] h-[min(880px,calc(100vh-2rem))]',
};

export function Modal({ open, onClose, title, description, children, footer, size = 'md', className, bare, dismissible = true }: ModalProps) {
  useEffect(() => {
    if (!open || !dismissible) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose, dismissible]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <motion.div
            className="absolute inset-0 bg-slate-950/30 dark:bg-black/55 backdrop-blur-[3px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={() => dismissible && onClose()}
          />
          <motion.div
            className={cn('glass-strong relative flex w-full flex-col overflow-hidden rounded-[22px]', modalSizes[size], size !== 'full' && 'max-h-[calc(100vh-2rem)]', className)}
            initial={{ opacity: 0, scale: 0.96, y: 12, rotateX: 6 }}
            animate={{ opacity: 1, scale: 1, y: 0, rotateX: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={spring}
            style={{ transformPerspective: 1200 }}
          >
            {!bare && (title || dismissible) && (
              <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-3">
                <div className="flex flex-col gap-1 min-w-0">
                  {title && <h2 className="text-[1.0625rem] font-semibold tracking-tight text-fg">{title}</h2>}
                  {description && <p className="text-sm text-fg-2">{description}</p>}
                </div>
                {dismissible && (
                  <IconButton label="Close" size="sm" onClick={onClose} className="-mr-2">
                    <X />
                  </IconButton>
                )}
              </div>
            )}
            <div className={cn('min-h-0 flex-1', !bare && 'overflow-y-auto scroll-area px-6 pb-5')}>{children}</div>
            {footer && <div className="flex items-center justify-end gap-2 px-6 py-4 hairline-t">{footer}</div>}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

/* ───────── Confirm dialog (promise-based) ───────── */

interface ConfirmOptions {
  title: ReactNode;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

const ConfirmContext = createContext<(opts: ConfirmOptions) => Promise<boolean>>(async () => false);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<(ConfirmOptions & { resolve: (v: boolean) => void }) | null>(null);
  const confirm = useCallback((opts: ConfirmOptions) => new Promise<boolean>((resolve) => setState({ ...opts, resolve })), []);
  const close = (v: boolean) => {
    state?.resolve(v);
    setState(null);
  };
  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Modal
        open={!!state}
        onClose={() => close(false)}
        size="sm"
        title={state?.title}
        description={state?.description}
        footer={
          <>
            <Button variant="ghost" onClick={() => close(false)}>
              {state?.cancelLabel ?? 'Cancel'}
            </Button>
            <Button variant={state?.danger ? 'danger' : 'primary'} onClick={() => close(true)} autoFocus>
              {state?.confirmLabel ?? 'Confirm'}
            </Button>
          </>
        }
      >
        <span />
      </Modal>
    </ConfirmContext.Provider>
  );
}

/** const confirm = useConfirm(); if (await confirm({ title: 'Delete?', danger: true })) … */
export function useConfirm() {
  return useContext(ConfirmContext);
}

/* ───────── Popover / Menu ───────── */

export interface PopoverProps {
  trigger: (props: { open: boolean; toggle: () => void; ref: React.RefObject<HTMLButtonElement | null> }) => ReactNode;
  children: ReactNode | ((close: () => void) => ReactNode);
  align?: 'start' | 'end';
  side?: 'bottom' | 'top';
  className?: string;
  width?: number;
}

export function Popover({ trigger, children, align = 'start', side = 'bottom', className, width }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const close = useCallback(() => setOpen(false), []);

  useLayoutEffect(() => {
    if (!open || !ref.current) return;
    const place = () => {
      const r = ref.current!.getBoundingClientRect();
      const w = panelRef.current?.offsetWidth ?? width ?? 220;
      const h = panelRef.current?.offsetHeight ?? 0;
      let left = align === 'end' ? r.right - w : r.left;
      left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
      let top = side === 'bottom' ? r.bottom + 6 : r.top - h - 6;
      if (side === 'bottom' && top + h > window.innerHeight - 8) top = Math.max(8, r.top - h - 6);
      setPos({ top, left });
    };
    place();
    const raf = requestAnimationFrame(place);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, align, side, width]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (panelRef.current?.contains(e.target as Node) || ref.current?.contains(e.target as Node)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <>
      {trigger({ open, toggle: () => setOpen((o) => !o), ref })}
      {createPortal(
        <AnimatePresence>
          {open && (
            <motion.div
              ref={panelRef}
              data-popover=""
              className={cn('glass-strong fixed z-[80] rounded-2xl p-1.5', className)}
              style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, width }}
              initial={{ opacity: 0, scale: 0.96, y: side === 'bottom' ? -4 : 4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97 }}
              transition={{ duration: 0.14, ease: [0.2, 0.8, 0.2, 1] }}
            >
              {typeof children === 'function' ? children(close) : children}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

export function MenuItem({ icon, children, onClick, danger, shortcut, active, disabled }: { icon?: ReactNode; children: ReactNode; onClick?: () => void; danger?: boolean; shortcut?: ReactNode; active?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium transition-colors [&_svg]:size-4 [&_svg]:shrink-0 disabled:opacity-50',
        danger ? 'text-danger hover:bg-danger/10' : 'text-fg hover:bg-fill-hover',
        active && 'bg-accent-soft text-accent-text',
      )}
    >
      {icon && <span className={cn(danger ? 'text-danger' : active ? 'text-accent-text' : 'text-fg-2')}>{icon}</span>}
      <span className="flex-1 truncate">{children}</span>
      {shortcut && <span className="text-xs text-fg-3">{shortcut}</span>}
    </button>
  );
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return <div className="px-2.5 pt-2 pb-1 text-[0.6875rem] font-semibold uppercase tracking-wide text-fg-3">{children}</div>;
}

export function MenuSeparator() {
  return <div className="my-1 h-px bg-separator" />;
}
