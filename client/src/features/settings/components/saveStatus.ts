import { useCallback } from 'react';
import { create } from 'zustand';
import { toast } from 'sonner';
import type { DeepPartial, UserSettings } from '@shared/types';
import { errorMessage } from '@/lib/api';
import { useSettings, useUpdateSettings } from '@/lib/hooks';

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

/** Drives the subtle "Saved ✓" indicator in the settings window header. */
export const useSaveStatus = create<{ state: SaveState; pending: number }>(() => ({ state: 'idle', pending: 0 }));

let hideTimer: ReturnType<typeof setTimeout> | undefined;

function finish(result: 'saved' | 'error') {
  useSaveStatus.setState((s) => {
    const pending = Math.max(0, s.pending - 1);
    return { pending, state: pending > 0 ? 'saving' : result };
  });
  clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    if (useSaveStatus.getState().pending === 0) useSaveStatus.setState({ state: 'idle' });
  }, result === 'error' ? 3200 : 1800);
}

/** Wrap any autosave promise so the header shows Saving… → Saved. */
export function trackSave<T>(promise: Promise<T>): Promise<T> {
  clearTimeout(hideTimer);
  useSaveStatus.setState((s) => ({ pending: s.pending + 1, state: 'saving' }));
  return promise.then(
    (value) => {
      finish('saved');
      return value;
    },
    (err) => {
      finish('error');
      throw err;
    },
  );
}

/** Settings + an autosaving `save(patch)` (optimistic; appearance applies instantly). */
export function useSettingsPatch() {
  const { data: settings, isLoading, error, refetch } = useSettings();
  const { mutateAsync } = useUpdateSettings();
  const save = useCallback(
    (patch: DeepPartial<UserSettings>) => {
      trackSave(mutateAsync(patch)).catch((err) => toast.error('Couldn’t save setting', { description: errorMessage(err) }));
    },
    [mutateAsync],
  );
  return { settings, save, isLoading, error, refetch };
}
