import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * A menu at the pointer, for right-clicking a conversation.
 *
 * Right-clicking a message is the first thing a hand trained on Outlook or Mail does, and until now it got the
 * browser's own menu — reload, view source, inspect. The Mac app has had this menu since it shipped; this is the
 * same actions, in the same order, for the web.
 *
 * It is a portal rather than a popover anchored to the row, because it opens where the pointer is and must not
 * be clipped by the scrolling list it belongs to.
 */
export function RowContextMenu({ x, y, onClose, children }: { x: number; y: number; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y, ready: false });

  // Flip rather than overflow: a menu opened near the bottom-right of the window opens up and to the left.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const pad = 8;
    setPos({
      left: Math.max(pad, x + width + pad > window.innerWidth ? x - width : x),
      top: Math.max(pad, y + height + pad > window.innerHeight ? y - height : y),
      ready: true,
    });
  }, [x, y]);

  useEffect(() => {
    const away = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    // `capture` so a click that also lands on a row closes the menu instead of opening another one.
    document.addEventListener('mousedown', away, true);
    document.addEventListener('keydown', key);
    window.addEventListener('blur', onClose);
    window.addEventListener('resize', onClose);
    document.addEventListener('scroll', onClose, true);
    return () => {
      document.removeEventListener('mousedown', away, true);
      document.removeEventListener('keydown', key);
      window.removeEventListener('blur', onClose);
      window.removeEventListener('resize', onClose);
      document.removeEventListener('scroll', onClose, true);
    };
  }, [onClose]);

  return createPortal(
    <div
      ref={ref}
      role="menu"
      // Hidden for the first frame while it is measured, so it never flashes in the wrong corner.
      style={{ left: pos.left, top: pos.top, visibility: pos.ready ? 'visible' : 'hidden' }}
      className="fixed z-[70] min-w-[220px] rounded-xl border border-line bg-surface p-1 shadow-lg"
      onContextMenu={(e) => e.preventDefault()}
    >
      {children}
    </div>,
    document.body,
  );
}
