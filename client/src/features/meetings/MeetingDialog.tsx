import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, Clock, MapPin, Users } from 'lucide-react';
import { toast } from 'sonner';
import type { Address, MeetingResponse } from '@shared/types';
import { Button, Field, Input, Modal, Select, Textarea } from '@/components/ui';
import { errorMessage, post } from '@/lib/api';
import { useAccounts } from '@/lib/hooks';
import { useIntegrations } from '@/features/settings/data';
import { qk } from '@/lib/queryKeys';
import { parseAddressList } from '@/lib/utils';
import { RecipientInput, type RecipientInputHandle } from '@/features/compose/RecipientInput';

const DURATIONS = [15, 30, 45, 60, 90, 120];

/** Local date/time (what the user sees) → ISO instant for the server. */
function toIso(dateValue: string, timeValue: string): string | null {
  if (!dateValue || !timeValue) return null;
  const d = new Date(`${dateValue}T${timeValue}`);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function defaultSlot() {
  const d = new Date(Date.now() + 60 * 60_000);
  d.setMinutes(d.getMinutes() > 30 ? 60 : 30, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}

export function MeetingDialog({ open, onClose, initialAttendees = [] }: { open: boolean; onClose: () => void; initialAttendees?: string[] }) {
  const { data: accounts = [] } = useAccounts();
  const integrations = useIntegrations();
  const qc = useQueryClient();
  const ids = { title: useId(), date: useId(), time: useId(), duration: useId(), location: useId(), description: useId() };

  const [accountId, setAccountId] = useState('');
  const [title, setTitle] = useState('');
  const [slot, setSlot] = useState(defaultSlot);
  const [duration, setDuration] = useState(30);
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [attendees, setAttendees] = useState<Address[]>([]);
  const attendeesRef = useRef<RecipientInputHandle>(null);
  const [addToCalendar, setAddToCalendar] = useState(false);
  const [saving, setSaving] = useState(false);

  const calendarConnected = !!(integrations.data?.google.connected || integrations.data?.microsoft.connected);
  const sendable = useMemo(() => accounts.filter((a) => !a.needsReconnect), [accounts]);

  useEffect(() => {
    if (!open) return;
    setTitle('');
    setSlot(defaultSlot());
    setDuration(30);
    setLocation('');
    setDescription('');
    setAttendees(parseAddressList(initialAttendees.join(', ')));
    setAddToCalendar(false);
    setAccountId((cur) => cur || sendable[0]?.id || accounts[0]?.id || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = async () => {
    const start = toIso(slot.date, slot.time);
    // pick up anything typed but not yet turned into a chip
    const list = attendeesRef.current?.commit() ?? attendees;
    if (!title.trim()) return toast.error('Give the meeting a title');
    if (!start) return toast.error('Pick a date and time');
    if (!list.length) return toast.error('Add at least one attendee');
    if (!accountId) return toast.error('Choose which mailbox sends the invitation');
    setSaving(true);
    try {
      const res = await post<MeetingResponse>('/calendar/meetings', {
        accountId,
        title: title.trim(),
        start,
        durationMinutes: duration,
        location: location.trim() || undefined,
        description: description.trim() || undefined,
        attendees: list.map((a) => ({ email: a.address, ...(a.name ? { name: a.name } : {}) })),
        addToMyCalendar: addToCalendar,
      });
      qc.invalidateQueries({ queryKey: qk.outbox });
      toast.success(`Invitation sent to ${res.meeting.attendees.length} ${res.meeting.attendees.length === 1 ? 'person' : 'people'}`, {
        description: res.calendarError ?? (res.calendarLink ? 'Also added to your calendar.' : undefined),
      });
      onClose();
    } catch (err) {
      toast.error('Couldn’t send the invitation', { description: errorMessage(err) });
    } finally {
      setSaving(false);
    }
  };

  const count = attendees.length;

  return (
    <Modal open={open} onClose={onClose} title="New meeting" description="AuraMail emails a calendar invitation from your mailbox — attendees get Accept and Decline in their own mail app." size="lg">
      <div className="flex flex-col gap-4 px-7 py-5">
        <Field label="Title" htmlFor={ids.title}>
          <Input id={ids.title} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ward round handover" autoFocus />
        </Field>

        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Date" htmlFor={ids.date}>
            <Input id={ids.date} type="date" value={slot.date} onChange={(e) => setSlot((s) => ({ ...s, date: e.target.value }))} />
          </Field>
          <Field label="Start" htmlFor={ids.time}>
            <Input id={ids.time} type="time" value={slot.time} onChange={(e) => setSlot((s) => ({ ...s, time: e.target.value }))} />
          </Field>
          <Field label="Length" htmlFor={ids.duration}>
            <Select id={ids.duration} value={String(duration)} onChange={(e) => setDuration(Number(e.target.value))}>
              {DURATIONS.map((m) => (
                <option key={m} value={m}>
                  {m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : `${m / 60} hours`}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div className="flex flex-col gap-1.5">
          <RecipientInput
            ref={attendeesRef}
            label="Attendees"
            value={attendees}
            onChange={setAttendees}
            placeholder="a.clinician@nhs.net, jane@nhs.net"
          />
          <p className="text-[0.8125rem] text-fg-2">Paste a whole list — commas, semicolons, new lines and “Name &lt;a@b.com&gt;” all work.</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Location or link" htmlFor={ids.location}>
            <Input id={ids.location} value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Teams, room 4, or a link" leftIcon={<MapPin />} />
          </Field>
          <Field label="Send from" hint={sendable.length ? undefined : 'Reconnect a mailbox to send invitations'}>
            <Select value={accountId} onChange={(e) => setAccountId(e.target.value)}>
              {accounts.map((a) => (
                <option key={a.id} value={a.id} disabled={a.needsReconnect}>
                  {a.email}
                  {a.needsReconnect ? ' (needs reconnect)' : ''}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <Field label="Details" htmlFor={ids.description}>
          <Textarea id={ids.description} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Agenda, dial-in details, what to bring…" className="min-h-20" />
        </Field>

        {calendarConnected && (
          <label className="flex items-center gap-2.5 text-[0.8125rem] text-fg">
            <input type="checkbox" checked={addToCalendar} onChange={(e) => setAddToCalendar(e.target.checked)} className="size-4 accent-[var(--accent)]" />
            Also add it to my connected calendar
          </label>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 px-7 py-4 hairline-t">
        <span className="text-[0.8125rem] text-fg-2">
          <Users className="mr-1.5 inline size-3.5" />
          {count} {count === 1 ? 'attendee' : 'attendees'}
          <Clock className="mx-1.5 inline size-3.5" />
          {duration < 60 ? `${duration} min` : `${duration / 60} h`}
        </span>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="primary" icon={<CalendarPlus className="size-4" />} loading={saving} onClick={submit}>
            Send invitation
          </Button>
        </div>
      </div>
    </Modal>
  );
}
