import type { UserSettings } from '@shared/types';

type Appearance = UserSettings['appearance'];

const media = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
let current: Appearance | null = null;

/** Apply appearance settings to <html>. Safe to call repeatedly; persists to localStorage for flash-free boot. */
export function applyAppearance(a: Appearance) {
  current = a;
  const root = document.documentElement;
  const dark = a.mode === 'dark' || (a.mode === 'system' && !!media?.matches);
  root.classList.toggle('dark', dark);
  root.classList.toggle('reduce-motion', a.reduceMotion);
  root.dataset.accent = a.accent;
  root.dataset.backdrop = a.backdrop;
  root.dataset.glass = a.glass;
  root.dataset.density = a.density;
  root.dataset.font = a.fontSize;
  const meta = document.querySelector('meta[name="theme-color"]');
  meta?.setAttribute('content', dark ? '#07080c' : '#e9edf4');
  try {
    localStorage.setItem('am-appearance', JSON.stringify(a));
  } catch {
    /* storage unavailable */
  }
}

media?.addEventListener('change', () => {
  if (current?.mode === 'system') applyAppearance(current);
});

export function isDarkActive(): boolean {
  return document.documentElement.classList.contains('dark');
}
