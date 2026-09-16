import { clsx, type ClassValue } from 'clsx';
import { format, isThisYear, isToday, isYesterday, formatDistanceToNowStrict } from 'date-fns';
import type { Address } from '@shared/types';

export function cn(...inputs: ClassValue[]) {
  return clsx(inputs);
}

/** List timestamp: 14:05 · Yesterday · Mon 3 · 12 Mar · 12/03/2023 */
export function formatListDate(ms: number): string {
  const d = new Date(ms);
  if (isToday(d)) return format(d, 'HH:mm');
  if (isYesterday(d)) return 'Yesterday';
  if (Date.now() - ms < 6 * 86_400_000) return format(d, 'EEE');
  if (isThisYear(d)) return format(d, 'd MMM');
  return format(d, 'dd/MM/yyyy');
}

export function formatFullDate(ms: number): string {
  return format(new Date(ms), "EEE d MMM yyyy 'at' HH:mm");
}

export function timeAgo(ms: number): string {
  return formatDistanceToNowStrict(new Date(ms), { addSuffix: true });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function displayName(a: Address | null | undefined): string {
  if (!a) return '';
  return a.name?.trim() || a.address;
}

export function formatAddress(a: Address): string {
  return a.name ? `${a.name} <${a.address}>` : a.address;
}

export function initials(nameOrEmail: string): string {
  const clean = nameOrEmail.replace(/<.*?>/g, '').replace(/["']/g, '').trim();
  if (!clean) return '?';
  const base = clean.includes('@') && !clean.includes(' ') ? clean.split('@')[0] : clean;
  const parts = base.split(/[\s._-]+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

/** Deterministic avatar gradient from a string. */
export function avatarGradient(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  const hue = h % 360;
  return `linear-gradient(135deg, hsl(${hue} 75% 52%), hsl(${(hue + 40) % 360} 70% 42%))`;
}

export function parseAddressList(input: string): Address[] {
  return input
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const m = s.match(/^(.*)<([^>]+)>$/);
      if (m) return { name: m[1].trim().replace(/^"|"$/g, ''), address: m[2].trim() };
      return { name: '', address: s };
    });
}

export const isValidEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());

export const CATEGORY_META: Record<string, { label: string; tone: string }> = {
  primary: { label: 'Primary', tone: 'blue' },
  work: { label: 'Work', tone: 'indigo' },
  finance: { label: 'Finance', tone: 'emerald' },
  social: { label: 'Social', tone: 'pink' },
  promotions: { label: 'Promotions', tone: 'orange' },
  updates: { label: 'Updates', tone: 'cyan' },
  travel: { label: 'Travel', tone: 'teal' },
  personal: { label: 'Personal', tone: 'violet' },
  forums: { label: 'Forums', tone: 'amber' },
};
