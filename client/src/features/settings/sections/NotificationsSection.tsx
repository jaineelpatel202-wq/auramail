import { useState } from 'react';
import { AppWindow, BellRing, CalendarDays, Eye, Inbox, MonitorSmartphone, Send, Volume2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge, Button } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { usePushStatus } from '@/features/notifications/push';
import type { SectionProps } from '../SettingsWindow';
import { LoadError, RowsSkeleton, SectionPage, SettingRow, SettingsCard, SettingsGroup, ToggleRow } from '../components/kit';
import { useSettingsPatch } from '../components/saveStatus';

export function NotificationsSection(_: SectionProps) {
  const { settings, save, error, refetch } = useSettingsPatch();
  const push = usePushStatus();
  const [action, setAction] = useState<'enable' | 'disable' | 'test' | null>(null);

  if (!settings) return <SectionPage id="notifications">{error ? <LoadError error={error} onRetry={refetch} what="settings" /> : <RowsSkeleton />}</SectionPage>;
  const n = settings.notifications;
  const off = !n.enabled;

  const run = async (kind: 'enable' | 'disable' | 'test') => {
    setAction(kind);
    try {
      if (kind === 'enable') {
        if (await push.enable()) {
          if (!n.push) save({ notifications: { push: true } });
          toast.success('Push notifications are on for this browser');
        }
      } else if (kind === 'disable') {
        await push.disable();
        toast.success('Push notifications turned off for this browser');
      } else {
        const res = await push.test();
        if (res.sent > 0) toast.success('Test notification sent', { description: `Delivered to ${res.sent} device${res.sent === 1 ? '' : 's'}.` });
        else if (res.ok) toast.warning('No devices are subscribed yet', { description: 'Enable push in this browser first.' });
      }
    } catch (err) {
      toast.error('Couldn’t update push notifications', { description: errorMessage(err) });
    } finally {
      setAction(null);
    }
  };
  const busy = push.busy ? action : null;

  const permissionBadge =
    push.permission === 'unsupported' || !push.supported ? (
      <Badge tone="neutral">Not supported here</Badge>
    ) : push.permission === 'denied' ? (
      <Badge tone="danger">Blocked by browser</Badge>
    ) : push.subscribed ? (
      <Badge tone="success">On for this browser</Badge>
    ) : push.permission === 'granted' ? (
      <Badge tone="warning">Allowed · not subscribed</Badge>
    ) : (
      <Badge tone="neutral">Not enabled</Badge>
    );

  return (
    <SectionPage id="notifications">
      <SettingsCard>
        <ToggleRow
          icon={<BellRing className="size-[18px] text-fg-2" />}
          label="Allow notifications"
          description="Show alerts for new mail inside AuraMail and on this device."
          checked={n.enabled}
          onChange={(v) => save({ notifications: { enabled: v } })}
        />
      </SettingsCard>

      <SettingsGroup title="Browser push" description="Get notified even when AuraMail isn’t open in a tab.">
        <SettingsCard>
          <SettingRow
            icon={<MonitorSmartphone className="size-[18px] text-fg-2" />}
            label={<span className="inline-flex flex-wrap items-center gap-2">This browser {permissionBadge}</span>}
            disabled={off}
            description={
              push.error ? (
                <span className="text-danger">{push.error}</span>
              ) : push.permission === 'unsupported' || !push.supported
                ? 'Push needs a browser with service workers and a secure (https) connection.'
                : push.permission === 'denied'
                  ? 'Notifications are blocked. Allow them in your browser’s site settings, then enable push again.'
                  : push.subscribed
                    ? 'New mail alerts are delivered here, even with AuraMail closed.'
                    : 'Turn on to receive alerts on this device.'
            }
            control={
              push.subscribed ? (
                <>
                  <Button size="sm" variant="ghost" icon={<Send className="size-3.5" />} loading={busy === 'test'} disabled={off || push.busy} onClick={() => run('test')}>
                    Send test
                  </Button>
                  <Button size="sm" loading={busy === 'disable'} disabled={push.busy} onClick={() => run('disable')}>
                    Disable
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="primary" loading={busy === 'enable'} disabled={off || push.busy || !push.supported || push.permission === 'denied'} onClick={() => run('enable')}>
                  Enable push
                </Button>
              )
            }
          />
          <ToggleRow
            label="Use push notifications"
            description="Your account-wide preference. Other signed-in browsers keep their own subscription."
            checked={n.push}
            disabled={off}
            onChange={(v) => save({ notifications: { push: v } })}
          />
        </SettingsCard>
      </SettingsGroup>

      <SettingsGroup title="What to notify about">
        <SettingsCard>
          <ToggleRow icon={<Inbox className="size-[18px] text-fg-2" />} label="Inbox only" description="Skip mail sorted into other folders by your filters." checked={n.inboxOnly} disabled={off} onChange={(v) => save({ notifications: { inboxOnly: v } })} />
          <ToggleRow icon={<Eye className="size-[18px] text-fg-2" />} label="Show message preview" description="Include the sender and subject in the alert. Turn off on shared screens." checked={n.showPreview} disabled={off} onChange={(v) => save({ notifications: { showPreview: v } })} />
          <ToggleRow
            icon={<AppWindow className="size-[18px] text-fg-2" />}
            label="Show alerts while AuraMail is open"
            description="Also show the system notification (Notification Center on a Mac) when you’re already looking at AuraMail. Off: only the in-app pop-up appears."
            checked={n.showWhileOpen}
            disabled={off}
            onChange={(v) => save({ notifications: { showWhileOpen: v } })}
          />
          <ToggleRow icon={<Volume2 className="size-[18px] text-fg-2" />} label="Play a sound" description="A soft chime when new mail arrives while AuraMail is open." checked={n.sound} disabled={off} onChange={(v) => save({ notifications: { sound: v } })} />
          <ToggleRow
            icon={<CalendarDays className="size-[18px] text-fg-2" />}
            label="Calendar suggestions"
            description="When an email mentions a meeting or booking, offer to add it to your calendar."
            checked={n.calendarSuggestions}
            disabled={off}
            onChange={(v) => save({ notifications: { calendarSuggestions: v } })}
          />
        </SettingsCard>
      </SettingsGroup>
    </SectionPage>
  );
}
