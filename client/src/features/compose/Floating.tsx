import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { cn } from '@/lib/utils';

let openOverlays = 0;
/** True while any composer popover is open (so Esc closes the popover instead of minimizing the window). */
export function composerOverlayOpen() {
  return openOverlays > 0;
}

export interface FloatingProps {
  open: boolean;
  onClose: () => void;
  anchorRef: RefObject<HTMLElement | null>;
  children: ReactNode;
  align?: 'start' | 'end';
  side?: 'bottom' | 'top';
  width?: number;
  matchAnchorWidth?: boolean;
  className?: string;
  /** Keep the editor selection when clicking non-input content in the panel (default true). */
  preserveSelection?: boolean;
}

/** Controlled, portal-based glass popover anchored to an element. */
export function Floating({ open, onClose, anchorRef, children, align = 'start', side = 'bottom', width, matchAnchorWidth, className, preserveSelection = true }: FloatingProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; width?: number; placedSide: 'top' | 'bottom' } | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    if (!open) {
      setPos(null);
      return;
    }
    const place = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const r = anchor.getBoundingClientRect();
      const w = matchAnchorWidth ? r.width : (panelRef.current?.offsetWidth ?? width ?? 240);
      const h = panelRef.current?.offsetHeight ?? 0;
      let left = align === 'end' ? r.right - w : r.left;
      left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
      let placedSide = side;
      let top = side === 'bottom' ? r.bottom + 6 : r.top - h - 6;
      if (side === 'bottom' && top + h > window.innerHeight - 8 && r.top - h - 6 > 8) {
        top = r.top - h - 6;
        placedSide = 'top';
      } else if (side === 'top' && top < 8) {
        top = r.bottom + 6;
        placedSide = 'bottom';
      }
      setPos({ top: Math.max(8, top), left, width: matchAnchorWidth ? r.width : undefined, placedSide });
    };
    place();
    const raf = requestAnimationFrame(place);
    // Re-place when the panel's content changes size (e.g. async lists in an upward-opening panel).
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => place()) : null;
    if (panelRef.current) ro?.observe(panelRef.current);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      ro?.disconnect();
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, align, side, width, matchAnchorWidth, anchorRef]);

  useEffect(() => {
    if (!open) return;
    openOverlays++;
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (panelRef.current?.contains(t) || anchorRef.current?.contains(t)) return;
      closeRef.current();
    };
    // Capture phase: the composer stops keydown propagation at the React root, so a bubbling document
    // listener would never see Esc. Closing here (and stopping) also keeps Esc from minimizing the window.
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
      }
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      // Defer so the Esc keydown that closed us is not seen as "no overlay" by the composer handler.
      setTimeout(() => {
        openOverlays = Math.max(0, openOverlays - 1);
      }, 0);
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open, anchorRef]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          ref={panelRef}
          data-aura-floating=""
          data-popover=""
          className={cn('glass-strong fixed z-[80] rounded-2xl p-1.5 text-fg', className)}
          style={{
            top: pos?.top ?? -9999,
            left: pos?.left ?? -9999,
            width: pos?.width ?? width,
            transformOrigin: `${pos?.placedSide === 'top' ? 'bottom' : 'top'} ${align === 'end' ? 'right' : 'left'}`,
          }}
          initial={{ opacity: 0, scale: 0.96, y: side === 'bottom' ? -4 : 4 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.97 }}
          transition={{ type: 'spring', stiffness: 520, damping: 40, mass: 0.7 }}
          onMouseDown={(e) => {
            if (!preserveSelection) return;
            const target = e.target as HTMLElement;
            if (!target.closest('input,textarea,select,[data-allow-focus]')) e.preventDefault();
          }}
        >
          {children}
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
