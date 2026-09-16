import { useEffect, useState } from 'react';

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches);
  useEffect(() => {
    const mql = window.matchMedia(query);
    const on = () => setMatches(mql.matches);
    on();
    mql.addEventListener('change', on);
    return () => mql.removeEventListener('change', on);
  }, [query]);
  return matches;
}

/** Reactive "is dark theme active" (html.dark is toggled by applyAppearance). */
export function useIsDark(): boolean {
  const [dark, setDark] = useState(() => typeof document !== 'undefined' && document.documentElement.classList.contains('dark'));
  useEffect(() => {
    const root = document.documentElement;
    const obs = new MutationObserver(() => setDark(root.classList.contains('dark')));
    obs.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  return dark;
}

/** Size of an element (pass the element itself, e.g. from a callback ref stored in state). */
export function useElementSize(el: HTMLElement | null): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!el) return;
    const r = el.getBoundingClientRect();
    setSize({ width: r.width, height: r.height });
    const ro = new ResizeObserver((entries) => {
      for (const e of entries) setSize((prev) => (prev.width === e.contentRect.width && prev.height === e.contentRect.height ? prev : { width: e.contentRect.width, height: e.contentRect.height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return size;
}

/** True when a keyboard event originates from a text-entry control (shortcuts must not fire). */
export function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || !(target instanceof Element)) return false;
  const el = target as HTMLElement;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    return !['checkbox', 'radio', 'button', 'submit', 'range', 'color'].includes(type);
  }
  return !!el.closest('[contenteditable="true"], [role="textbox"]');
}

/** True when a popover/menu (components/ui Popover) is open — Esc belongs to it. */
export function isPopoverOpen(): boolean {
  return !!document.querySelector('[data-popover]');
}

/** True when a modal dialog (settings, confirm) is open — global shortcuts should pause. */
export function isDialogOpen(): boolean {
  return !!document.querySelector('[role="dialog"][aria-modal="true"]');
}
