import { useSyncExternalStore } from 'react';
import type { Brand } from '@shared/types';
import { currentBrand } from '@/lib/theme';

/*
 * The brand lives on <html data-brand>, written before first paint from the saved appearance and again whenever
 * settings load or change. Reading it from there (rather than from the settings query) means the signed-out pages
 * show the brand the person last used, and every mark on screen switches the moment the setting is saved.
 */
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-brand', 'class'] });
  return () => observer.disconnect();
}

export function useBrand(): Brand {
  return useSyncExternalStore(subscribe, currentBrand, () => 'halo');
}
