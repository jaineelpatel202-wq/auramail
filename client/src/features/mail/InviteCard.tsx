import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Calendar, Check, HelpCircle, MapPin, Repeat, X } from 'lucide-react';
import { toast } from 'sonner';
import type { CalendarEntry, CalendarRsvp, MessageDetail } from '@shared/types';
import { Badge, Button } from '@/components/ui';
import { errorMessage, get, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { displayName } from '@/lib/utils';

/**
 * Accept or decline a meeting without leaving the email it arrived in.
 *
 * Everything behind this already existed — the invitation is parsed when the mail arrives, the answer is sent to
 * the organiser as a proper iCalendar REPLY, and the Calendar screen has had these buttons all along. They were
 * simply nowhere near the message, so answering a meeting request meant leaving your inbox to do it.
 */
export function InviteCard({ message }: { message: MessageDetail }) {
  const qc = useQueryClient();
  const { data: invite } = useQuery({
    queryKey: qk.invite(message.id),
    // 204 for an ordinary email, which is most of them; `get` gives back null and nothing renders.
    queryFn: () => get<CalendarEntry | null>(`/calendar/invite/${encodeURIComponent(message.id)}`),
    staleTime: 60_000,
  });

  const rsvp = useMutation({
    mutationFn: (response: CalendarRsvp) => post<CalendarEntry>(`/calendar/entries/${invite!.id}/rsvp`, { response }),
    onSuccess: (updated) => {
      qc.setQueryData(qk.invite(message.id), updated);
      void qc.invalidateQueries({ queryKey: ['calendar'] });
      toast.success(
        updated.rsvp === 'declined'
          ? 'Declined — the organiser has been told'
          : updated.rsvp === 'tentative'
            ? 'Answered “maybe” — the organiser has been told'
            : 'Accepted — the organiser has been told',
      );
    },
    onError: (err) => toast.error("Couldn't send your answer", { description: errorMessage(err) }),
  });

  if (!invite) return null;

  const when = new Date(invite.start).toLocaleString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    ...(invite.allDay ? {} : { hour: '2-digit', minute: '2-digit' }),
  });
  const until = invite.allDay
    ? null
    : new Date(invite.end).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  const answered = !!invite.rsvp;

  return (
    <div className="rounded-2xl border border-line bg-surface-2 p-3.5">
      <div className="flex items-start gap-2.5">
        <Calendar className="mt-0.5 size-4 shrink-0 text-fg-2" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="text-[0.9375rem] font-medium text-fg">{invite.title || '(no title)'}</p>
            {invite.status === 'cancelled' && <Badge tone="danger">Cancelled</Badge>}
            {invite.recurring && (
              <Badge tone="neutral">
                <Repeat className="size-3" /> Repeats
              </Badge>
            )}
            {invite.rsvp === 'accepted' && <Badge tone="success">Going</Badge>}
            {invite.rsvp === 'declined' && <Badge tone="danger">Not going</Badge>}
            {invite.rsvp === 'tentative' && <Badge tone="warning">Maybe</Badge>}
          </div>
          <p className="mt-0.5 text-[0.8125rem] text-fg-2">
            {when}
            {until ? ` – ${until}` : ''}
            {invite.attendees.length > 1 ? ` · ${invite.attendees.length} people` : ''}
          </p>
          {invite.location && (
            <p className="mt-0.5 flex items-center gap-1 text-[0.8125rem] text-fg-3">
              <MapPin className="size-3 shrink-0" /> {invite.location}
            </p>
          )}
          <p className="mt-0.5 text-[0.8125rem] text-fg-3">Invited by {displayName(invite.organizer) || invite.organizer.address}</p>

          {invite.canRsvp && invite.status !== 'cancelled' && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              <Button size="sm" variant={invite.rsvp === 'accepted' ? 'primary' : 'secondary'} disabled={rsvp.isPending} onClick={() => rsvp.mutate('accepted')}>
                <Check className="size-3.5" /> Accept
              </Button>
              <Button size="sm" variant={invite.rsvp === 'tentative' ? 'primary' : 'secondary'} disabled={rsvp.isPending} onClick={() => rsvp.mutate('tentative')}>
                <HelpCircle className="size-3.5" /> Maybe
              </Button>
              <Button size="sm" variant={invite.rsvp === 'declined' ? 'primary' : 'secondary'} disabled={rsvp.isPending} onClick={() => rsvp.mutate('declined')}>
                <X className="size-3.5" /> Decline
              </Button>
              {answered && <span className="text-xs text-fg-3">You can change your answer.</span>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
