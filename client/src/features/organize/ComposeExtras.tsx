import { useState } from 'react';
import { ChevronDown, FileText, MailCheck, Plus, Settings2 } from 'lucide-react';
import type { MailTemplate } from '@shared/types';
import { Checkbox, IconButton, MenuItem, MenuLabel, MenuSeparator, Popover, SegmentedControl } from '@/components/ui';
import { useSettings, useUpdateSettings } from '@/lib/hooks';
import { useSettingsModal } from '@/lib/stores';
import { cn } from '@/lib/utils';
import { TemplateEditor } from '@/features/settings/sections/OrganizeSections';
import { TimeMenu } from './TimeMenu';
import type { TimePreset } from './organizeApi';

/** Tomorrow morning, tomorrow afternoon, Monday morning — Outlook's schedule-send choices. */
function schedulePresets(now = new Date()): TimePreset[] {
  const at = (days: number, h: number) => {
    const d = new Date(now.getTime() + days * 86_400_000);
    d.setHours(h, 0, 0, 0);
    return d.getTime();
  };
  const day = now.getDay();
  const toMonday = (8 - day) % 7 || 7;
  return [
    { key: 'morning', label: 'Tomorrow morning', at: at(1, 8) },
    { key: 'afternoon', label: 'Tomorrow afternoon', at: at(1, 13) },
    { key: 'monday', label: 'Monday morning', at: at(toMonday, 8) },
  ];
}

/** The ▾ beside Send: send later. */
export function ScheduleSendButton({ disabled, onSchedule }: { disabled?: boolean; onSchedule: (at: number) => void }) {
  return (
    <Popover
      width={300}
      side="top"
      align="start"
      trigger={({ toggle, ref, open }) => (
        <IconButton ref={ref} label="Schedule send" onClick={toggle} active={open} disabled={disabled} className="-ml-1 mr-1">
          <ChevronDown />
        </IconButton>
      )}
    >
      {(close) => <TimeMenu title="Schedule send" presets={schedulePresets()} close={close} onPick={onSchedule} />}
    </Popover>
  );
}

/** Importance and read receipt. */
export function MessageOptionsButton({
  importance,
  readReceipt,
  onImportance,
  onReadReceipt,
}: {
  importance: 'high' | 'normal' | 'low';
  readReceipt: boolean;
  onImportance: (v: 'high' | 'normal' | 'low') => void;
  onReadReceipt: (v: boolean) => void;
}) {
  const on = importance !== 'normal' || readReceipt;
  return (
    <Popover
      width={280}
      side="top"
      align="start"
      trigger={({ toggle, ref, open }) => (
        <IconButton ref={ref} label="Message options (importance, read receipt)" onClick={toggle} active={open || on}>
          {importance === 'high' ? <span className="text-base leading-none font-black text-danger">!</span> : <MailCheck strokeWidth={1.9} />}
        </IconButton>
      )}
    >
      <div className="flex flex-col gap-3 p-3">
        <div>
          <div className="mb-1.5 text-xs font-semibold text-fg-2">Importance</div>
          <SegmentedControl
            size="sm"
            value={importance}
            onChange={onImportance}
            options={[
              { value: 'low', label: 'Low' },
              { value: 'normal', label: 'Normal' },
              { value: 'high', label: 'High' },
            ]}
          />
        </div>
        <Checkbox checked={readReceipt} onChange={onReadReceipt} label="Request a read receipt" />
      </div>
    </Popover>
  );
}

/** Insert one of My templates, or save what you have written as a new one. */
export function TemplatesButton({ onInsert, current }: { onInsert: (t: MailTemplate) => void; current: () => { subject: string; html: string } }) {
  const { data: settings } = useSettings();
  const update = useUpdateSettings();
  const openSettings = useSettingsModal((s) => s.openSettings);
  const [editing, setEditing] = useState<MailTemplate | null>(null);
  const templates = settings?.templates ?? [];
  return (
    <>
      <Popover
        width={280}
        side="top"
        align="start"
        trigger={({ toggle, ref, open }) => (
          <IconButton ref={ref} label="Templates" onClick={toggle} active={open}>
            <FileText strokeWidth={1.9} />
          </IconButton>
        )}
      >
        {(close) => (
          <div className="p-1">
            <MenuLabel>My templates</MenuLabel>
            {templates.length === 0 && <p className="px-2.5 py-1.5 text-xs text-fg-3">Save emails you send often and insert them in one click.</p>}
            <div className={cn('flex flex-col', templates.length > 6 && 'max-h-64 overflow-y-auto')}>
              {templates.map((t) => (
                <MenuItem
                  key={t.id}
                  icon={<FileText />}
                  onClick={() => {
                    close();
                    onInsert(t);
                  }}
                >
                  {t.name}
                </MenuItem>
              ))}
            </div>
            <MenuSeparator />
            <MenuItem
              icon={<Plus />}
              onClick={() => {
                close();
                const c = current();
                setEditing({ id: Math.random().toString(36).slice(2, 12), name: c.subject, subject: c.subject, html: c.html });
              }}
            >
              Save this email as a template
            </MenuItem>
            <MenuItem
              icon={<Settings2 />}
              onClick={() => {
                close();
                openSettings('templates');
              }}
            >
              Manage templates
            </MenuItem>
          </div>
        )}
      </Popover>
      <TemplateEditor template={editing} onClose={() => setEditing(null)} onSave={(t) => update.mutate({ templates: [...templates, t] })} />
    </>
  );
}
