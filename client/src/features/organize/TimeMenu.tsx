import { useState, type ReactNode } from 'react';
import { CalendarClock, X } from 'lucide-react';
import { Button, Input, MenuItem, MenuLabel, MenuSeparator } from '@/components/ui';
import { formatWhen, toLocalInput, type TimePreset } from './organizeApi';

/**
 * Outlook's time menus (Snooze, Flag, Schedule send): a few sensible presets, then "Choose a date and time".
 */
export function TimeMenu({
  title,
  presets,
  onPick,
  clearLabel,
  onClear,
  close,
  extra,
}: {
  title: string;
  presets: TimePreset[];
  onPick: (at: number) => void;
  clearLabel?: string;
  onClear?: () => void;
  close: () => void;
  extra?: ReactNode;
}) {
  const [custom, setCustom] = useState<string | null>(null);
  const pick = (ms: number) => {
    close();
    onPick(ms);
  };
  return (
    <div className="p-1">
      <MenuLabel>{title}</MenuLabel>
      {presets.map((p) => (
        <MenuItem key={p.key} onClick={() => pick(p.at)} shortcut={formatWhen(p.at)}>
          {p.label}
        </MenuItem>
      ))}
      <MenuSeparator />
      {custom === null ? (
        <MenuItem icon={<CalendarClock />} onClick={() => setCustom(toLocalInput(Date.now() + 86_400_000))}>
          Choose a date and time
        </MenuItem>
      ) : (
        <form
          className="flex flex-col gap-2 p-2"
          onSubmit={(e) => {
            e.preventDefault();
            const ms = new Date(custom).getTime();
            if (Number.isFinite(ms) && ms > Date.now()) pick(ms);
          }}
        >
          <Input type="datetime-local" value={custom} min={toLocalInput(Date.now())} onChange={(e) => setCustom(e.target.value)} autoFocus aria-label="Date and time" />
          <Button type="submit" size="sm" variant="primary" disabled={!custom || new Date(custom).getTime() <= Date.now()}>
            Save
          </Button>
        </form>
      )}
      {extra}
      {onClear && (
        <>
          <MenuSeparator />
          <MenuItem
            icon={<X />}
            onClick={() => {
              close();
              onClear();
            }}
          >
            {clearLabel ?? 'Clear'}
          </MenuItem>
        </>
      )}
    </div>
  );
}
