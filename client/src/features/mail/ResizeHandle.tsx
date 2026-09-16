import { useRef, useState } from 'react';
import { cn } from '@/lib/utils';

/**
 * Vertical drag handle living in the gap to the right of a pane. Tracks the pointer 1:1 (respecting the grab offset),
 * commits on release, supports keyboard (←/→) and double-click to reset.
 */
export function ResizeHandle({
  width,
  min,
  max,
  defaultWidth,
  onResize,
  onCommit,
  label = 'Resize pane',
}: {
  width: number;
  min: number;
  max: number;
  defaultWidth: number;
  onResize: (w: number) => void;
  onCommit: (w: number) => void;
  label?: string;
}) {
  const start = useRef<{ x: number; w: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const clamp = (w: number) => Math.round(Math.min(max, Math.max(min, w)));

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, w: width };
        setDragging(true);
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        onResize(clamp(start.current.w + e.clientX - start.current.x));
      }}
      onPointerUp={(e) => {
        if (!start.current) return;
        const w = clamp(start.current.w + e.clientX - start.current.x);
        start.current = null;
        setDragging(false);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        onCommit(w);
      }}
      onPointerCancel={() => {
        start.current = null;
        setDragging(false);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
      }}
      onDoubleClick={() => onCommit(defaultWidth)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          onCommit(clamp(width + (e.key === 'ArrowLeft' ? -16 : 16)));
        }
      }}
      className="group absolute top-0 -right-[calc(var(--pane-gap)/2+7px)] bottom-0 z-10 flex w-[14px] cursor-col-resize items-center justify-center outline-none"
    >
      <span
        className={cn(
          'h-10 w-[3px] rounded-full transition-[background,height,opacity] duration-150',
          dragging ? 'h-16 bg-accent opacity-100' : 'bg-fill-active opacity-0 group-hover:opacity-100 group-focus-visible:bg-accent group-focus-visible:opacity-100',
        )}
      />
    </div>
  );
}
