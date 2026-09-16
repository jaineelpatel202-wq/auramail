import { Moon, Sun } from 'lucide-react';
import { IconButton } from '@/components/ui';
import { useSettings, useUpdateSettings } from '@/lib/hooks';
import { isDarkActive } from '@/lib/theme';

export function ThemeToggle() {
  const { data } = useSettings();
  const update = useUpdateSettings();
  const dark = data ? data.appearance.mode === 'dark' || (data.appearance.mode === 'system' && isDarkActive()) : isDarkActive();
  return (
    <IconButton label={dark ? 'Switch to light mode' : 'Switch to dark mode'} onClick={() => update.mutate({ appearance: { mode: dark ? 'light' : 'dark' } })}>
      {dark ? <Sun /> : <Moon />}
    </IconButton>
  );
}
