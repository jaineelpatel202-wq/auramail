import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, Copy, ExternalLink, RefreshCw, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Input, Modal, Switch, useConfirm } from '@/components/ui';
import { del, errorMessage, get, post } from '@/lib/api';
import { useSettings, useUpdateSettings } from '@/lib/hooks';

/** Mirrors CalendarFeedInfo in server/src/services/calendar/feed.ts */
interface FeedInfo {
  enabled: boolean;
  url?: string;
  webcalUrl?: string;
  createdAt?: number;
  lastFetchedAt?: number;
}

const FEED_KEY = ['calendar', 'feed-link'] as const;

/**
 * "Put this in my own calendar": automatic appointment detection, and a private subscription link that Apple
 * Calendar (the Mac's and iPhone's default), Outlook, Google Calendar and Samsung Calendar keep in sync by themselves.
 */
export function CalendarSyncDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data: settings } = useSettings();
  const save = useUpdateSettings();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const { data: feed } = useQuery({ queryKey: FEED_KEY, queryFn: () => get<FeedInfo>('/calendar/feed-link'), enabled: open });

  const create = useMutation({
    mutationFn: () => post<FeedInfo>('/calendar/feed-link'),
    onSuccess: (info) => qc.setQueryData(FEED_KEY, info),
    onError: (err) => toast.error('Couldn’t make the link', { description: errorMessage(err) }),
  });
  const remove = useMutation({
    mutationFn: () => del<FeedInfo>('/calendar/feed-link'),
    onSuccess: (info) => qc.setQueryData(FEED_KEY, info),
    onError: (err) => toast.error('Couldn’t turn the link off', { description: errorMessage(err) }),
  });

  const autoAdd = settings?.calendar?.autoAddAppointments ?? true;
  const copy = async () => {
    if (!feed?.url) return;
    try {
      await navigator.clipboard.writeText(feed.url);
      toast.success('Link copied');
    } catch {
      toast.error('Couldn’t copy — select the link and copy it yourself');
    }
  };

  const google = feed?.webcalUrl ? `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(feed.webcalUrl)}` : '';
  const outlook = feed?.url ? `https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(feed.url)}&name=AuraMail` : '';

  return (
    <Modal open={open} onClose={onClose} title="Add to your own calendar" description="AuraMail can find appointments in your email and keep your Mac’s, iPhone’s or Android phone’s calendar up to date by itself." size="lg">
      <div className="flex flex-col gap-5">
        <Switch
          checked={autoAdd}
          onChange={(v) => save.mutate({ calendar: { autoAddAppointments: v } })}
          label="Add appointments from email automatically"
          description="When an email confirms or arranges an appointment with a date and time (“your appointment is on Tuesday 9 December at 10:30”), it goes straight into the calendar. Read on this server only — nothing is sent to cloud AI. Newsletters, deadlines and anything already past are left out."
        />

        <div className="flex flex-col gap-2">
          <h4 className="text-sm font-semibold text-fg">Subscribe from your calendar app</h4>
          <p className="text-[0.8125rem] text-fg-2">
            A private link to this calendar. Your calendar app checks it on its own (Apple Calendar every 15 minutes; Google every few hours), so new appointments appear there without you doing anything. Anyone with the link can see your appointments, so keep it to yourself.
          </p>

          {feed?.enabled && feed.url ? (
            <>
              <div className="flex gap-2">
                <Input readOnly value={feed.url} onFocus={(e) => e.currentTarget.select()} aria-label="Calendar subscription link" />
                <Button icon={<Copy className="size-4" />} onClick={copy}>
                  Copy
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                <a className="contents" href={feed.webcalUrl}>
                  <Button variant="primary" icon={<CalendarCheck className="size-4" />}>
                    Apple Calendar (Mac / iPhone)
                  </Button>
                </a>
                <a className="contents" href={google} target="_blank" rel="noreferrer noopener">
                  <Button icon={<ExternalLink className="size-4" />}>Google / Android</Button>
                </a>
                <a className="contents" href={outlook} target="_blank" rel="noreferrer noopener">
                  <Button icon={<ExternalLink className="size-4" />}>Outlook</Button>
                </a>
              </div>
              <p className="text-[0.75rem] text-fg-2">
                {feed.lastFetchedAt ? `Last checked by a calendar app ${new Date(feed.lastFetchedAt).toLocaleString()}.` : 'No calendar app has checked this link yet.'} The AuraMail Android app can also write appointments straight into the phone’s
                calendar (Settings → Calendar on the phone).
              </p>
              <p className="text-[0.75rem] text-fg-2">
                <span className="font-semibold text-fg">Reminders on a Mac or iPhone:</span> Apple Calendar removes a subscription’s alerts unless you tell it not to. On the Mac, open Calendar, Control-click
                “AuraMail” → Get Info, and untick <span className="font-medium text-fg">Remove: Alerts</span>. Then the reminders you ask AuraMail’s AI for (“remind me twice, one day before”) go off there too.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<RefreshCw className="size-3.5" />}
                  loading={create.isPending}
                  onClick={async () => {
                    if (await confirm({ title: 'Make a new link?', description: 'The current link stops working straight away. Calendars subscribed to it need the new one.', confirmLabel: 'Make a new link' })) create.mutate();
                  }}
                >
                  New link
                </Button>
                <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} loading={remove.isPending} onClick={() => remove.mutate()}>
                  Turn off
                </Button>
              </div>
            </>
          ) : (
            <div>
              <Button variant="primary" loading={create.isPending} onClick={() => create.mutate()}>
                Create my calendar link
              </Button>
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}
