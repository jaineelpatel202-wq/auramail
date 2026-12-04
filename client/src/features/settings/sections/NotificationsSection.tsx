import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AppWindow, BellRing, CalendarDays, Eye, Inbox, KeyRound, MonitorSmartphone, Send, Smartphone, Trash2, Upload, Volume2 } from 'lucide-react';
import { toast } from 'sonner';
import { Badge, Button } from '@/components/ui';
import { del, errorMessage, get, post, put } from '@/lib/api';
import { useCurrentUser } from '@/lib/hooks';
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

      <AndroidPushGroup disabled={off} />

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

interface FcmStatus {
  configured: boolean;
  clientConfigured?: boolean;
  devices: number;
  projectId?: string | null;
  source?: 'environment' | 'app' | null;
}

/**
 * Push for the Android app (Firebase Cloud Messaging). Everyone sees how many phones are registered; an administrator
 * can add the Firebase service-account key here. The key file is read in the browser and sent straight to this server,
 * which stores it encrypted; it is never shown again.
 */
function AndroidPushGroup({ disabled }: { disabled: boolean }) {
  const isAdmin = useCurrentUser()?.role === 'admin';
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ['fcm-status'], queryFn: () => get<FcmStatus>('/push/fcm/status') });
  const file = useRef<HTMLInputElement>(null);
  const clientFile = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<'upload' | 'remove' | 'test' | 'client' | null>(null);
  const st = status.data;
  const ready = !!st?.configured && !!st?.clientConfigured;

  const uploadClient = async (f: File | undefined) => {
    if (!f) return;
    setBusy('client');
    try {
      await put('/push/fcm/client', { googleServicesJson: await f.text() });
      toast.success('Android app config saved', { description: 'Open the Android app again to switch on push.' });
      await qc.invalidateQueries({ queryKey: ['fcm-status'] });
    } catch (err) {
      toast.error('Couldn’t save the Android app config', { description: errorMessage(err) });
    } finally {
      setBusy(null);
      if (clientFile.current) clientFile.current.value = '';
    }
  };

  const upload = async (f: File | undefined) => {
    if (!f) return;
    setBusy('upload');
    try {
      const text = await f.text();
      await put('/push/fcm/config', { serviceAccountJson: text });
      toast.success('Firebase key saved', { description: 'The Android app can now get push notifications.' });
      await qc.invalidateQueries({ queryKey: ['fcm-status'] });
    } catch (err) {
      toast.error('Couldn’t save the Firebase key', { description: errorMessage(err) });
    } finally {
      setBusy(null);
      if (file.current) file.current.value = '';
    }
  };
  const remove = async () => {
    setBusy('remove');
    try {
      await del('/push/fcm/config');
      toast.success('Firebase key removed');
      await qc.invalidateQueries({ queryKey: ['fcm-status'] });
    } catch (err) {
      toast.error('Couldn’t remove the Firebase key', { description: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };
  const test = async () => {
    setBusy('test');
    try {
      const r = await post<{ ok: boolean; sent: number }>('/push/fcm/test');
      if (r.sent > 0) toast.success('Test push sent', { description: `Delivered to ${r.sent} phone${r.sent === 1 ? '' : 's'}.` });
      else toast.warning('No phones registered yet', { description: 'Sign in to the Android app (with notifications allowed), then try again.' });
    } catch (err) {
      toast.error('Couldn’t send a test push', { description: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <SettingsGroup title="Android app push" description="Instant new-mail alerts on your phone through Firebase Cloud Messaging. Only a wake-up ping goes through Google; your mail never does.">
      <SettingsCard>
        <SettingRow
          icon={<Smartphone className="size-[18px] text-fg-2" />}
          label={
            <span className="inline-flex flex-wrap items-center gap-2">
              Phones {st ? ready ? <Badge tone="success">Ready</Badge> : <Badge tone="warning">Setup needed</Badge> : null}
            </span>
          }
          disabled={disabled}
          description={
            status.error
              ? errorMessage(status.error)
              : !st
                ? 'Checking…'
                : `${st.devices} phone${st.devices === 1 ? '' : 's'} registered for your account.` + (ready ? '' : isAdmin ? ' Add both Firebase files below to turn on push.' : ' Ask your administrator to finish the Firebase setup.')
          }
          control={
            ready ? (
              <Button size="sm" variant="ghost" icon={<Send className="size-3.5" />} loading={busy === 'test'} disabled={disabled || !!busy} onClick={test}>
                Send test
              </Button>
            ) : undefined
          }
        />
        {isAdmin && (
          <SettingRow
            icon={<Smartphone className="size-[18px] text-fg-2" />}
            label="Android app config"
            description={
              st?.clientConfigured
                ? 'google-services.json is saved. Upload a new one to replace it.'
                : 'In the Firebase console: Project settings → Your apps → the Android app → download google-services.json, then upload it here.'
            }
            control={
              <>
                <input ref={clientFile} type="file" accept="application/json,.json" className="hidden" onChange={(e) => void uploadClient(e.target.files?.[0])} />
                <Button size="sm" variant={st?.clientConfigured ? undefined : 'primary'} icon={<Upload className="size-3.5" />} loading={busy === 'client'} disabled={!!busy} onClick={() => clientFile.current?.click()}>
                  {st?.clientConfigured ? 'Replace file' : 'Upload google-services.json'}
                </Button>
              </>
            }
          />
        )}
        {isAdmin && (
          <SettingRow
            icon={<KeyRound className="size-[18px] text-fg-2" />}
            label="Firebase key"
            description={
              st?.source === 'environment'
                ? `Set by the server environment (project ${st.projectId ?? 'unknown'}).`
                : st?.configured
                  ? `Using project ${st.projectId ?? 'unknown'}. Upload a new key file to replace it.`
                  : 'In the Firebase console: Project settings → Service accounts → Generate new private key. Then upload that .json file here. It is stored encrypted and never shown again.'
            }
            control={
              st?.source === 'environment' ? undefined : (
                <>
                  <input ref={file} type="file" accept="application/json,.json" className="hidden" onChange={(e) => void upload(e.target.files?.[0])} />
                  {st?.configured && (
                    <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} loading={busy === 'remove'} disabled={!!busy} onClick={remove}>
                      Remove
                    </Button>
                  )}
                  <Button size="sm" variant={st?.configured ? undefined : 'primary'} icon={<Upload className="size-3.5" />} loading={busy === 'upload'} disabled={!!busy} onClick={() => file.current?.click()}>
                    {st?.configured ? 'Replace key' : 'Upload key file'}
                  </Button>
                </>
              )
            }
          />
        )}
      </SettingsCard>
    </SettingsGroup>
  );
}
