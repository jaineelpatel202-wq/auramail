import { BRANDS, type Brand, type UserSettings } from '@shared/types';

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
  const brand = a.brand ?? 'halo';
  root.dataset.brand = brand;
  root.dataset.accent = a.accent;
  root.dataset.backdrop = a.backdrop;
  root.dataset.glass = a.glass;
  root.dataset.surface = a.surface ?? 'glass';
  root.dataset.density = a.density;
  root.dataset.font = a.fontSize;
  const meta = document.querySelector('meta[name="theme-color"]');
  const solid = (a.surface ?? 'glass') === 'solid';
  const chrome = brand === 'classic' ? (dark ? (solid ? '#0b0d12' : '#07080c') : solid ? '#eef0f4' : '#e9edf4') : BRAND_CHROME[brand][dark ? 1 : 0];
  meta?.setAttribute('content', chrome);
  setFavicon(brand);
  try {
    localStorage.setItem('am-appearance', JSON.stringify(a));
  } catch {
    /* storage unavailable */
  }
}

/** Browser-chrome colour (light, dark) for each brand: its page background, so the tab bar blends in. */
const BRAND_CHROME: Record<Exclude<Brand, 'classic'>, [string, string]> = {
  halo: ['#f4f4f2', '#0b0b0f'],
  obsidian: ['#ededef', '#0a0a0c'],
  fold: ['#f3efe7', '#171410'],
};

/** The tab icon follows the brand. Notifications keep /icon.svg, which every device already has cached. */
export function brandIconUrl(brand: Brand | undefined): string {
  return !brand || brand === 'classic' ? '/icon.svg' : `/brand/${brand}.svg`;
}

function setFavicon(brand: Brand) {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  const href = brandIconUrl(brand);
  if (link && link.getAttribute('href') !== href) link.setAttribute('href', href);
}

/** The brand currently on screen, for code outside React (it is written to <html> before first paint). */
export function currentBrand(): Brand {
  const b = document.documentElement.dataset.brand as Brand | undefined;
  return b && (BRANDS as readonly string[]).includes(b) ? b : 'halo';
}

media?.addEventListener('change', () => {
  if (current?.mode === 'system') applyAppearance(current);
});

export function isDarkActive(): boolean {
  return document.documentElement.classList.contains('dark');
}
