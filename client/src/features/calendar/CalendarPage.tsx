import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { motion } from 'motion/react';
import { CalendarDays, CalendarPlus, Check, ChevronLeft, ChevronRight, Clock, HelpCircle, Mail, MapPin, Repeat, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import type { CalendarEntry, CalendarRsvp } from '@shared/types';
import { Badge, Button, EmptyState, GlassPanel, Skeleton } from '@/components/ui';
import { errorMessage, get, post } from '@/lib/api';
import { useAccounts } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { MeetingDialog } from '@/features/meetings/MeetingDialog';

const DAY = 86_400_000;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const startOfDay = (ms: number) => new Date(new Date(ms).setHours(0, 0, 0, 0)).getTime();
const monthStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), 1).getTime();
const monthEnd = (d: Date) => new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();

/** The Monday-to-Sunday grid covering a whole month. */
function gridDays(month: Date): number[] {
  const first = new Date(monthStart(month));
  const lead = (first.getDay() + 6) % 7;
  const start = startOfDay(first.getTime() - lead * DAY);
  return Array.from({ length: 42 }, (_, i) => start + i * DAY);
}

const time = (ms: number) => new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(ms);
const dayLabel = (ms: number) => new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(ms);

function describeWhen(e: CalendarEntry): string {
  if (e.allDay) return 'All day';
  return `${time(e.start)} – ${time(e.end)}`;
}

export function CalendarPage() {
  const [month, setMonth] = useState(() => new Date());
  const [selectedDay, setSelectedDay] = useState<number>(() => startOfDay(Date.now()));
  const [openEntry, setOpenEntry] = useState<CalendarEntry | null>(null);
  const [meetingOpen, setMeetingOpen] = useState(false);
  const { data: accounts = [] } = useAccounts();
  const navigate = useNavigate();
  const qc = useQueryClient();

  // A month either side, so the grid's leading and trailing days aren't empty
  const from = monthStart(month) - 7 * DAY;
  const to = monthEnd(month) + 7 * DAY;
  const key = ['calendar', from, to] as const;
  const { data: entries = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => get<CalendarEntry[]>('/calendar/entries', { from, to }, signal),
    staleTime: 30_000,
  });

  const byDay = useMemo(() => {
    const map = new Map<number, CalendarEntry[]>();
    for (const e of entries) {
      // An entry spanning days appears on each of them
      for (let d = startOfDay(e.start); d < e.end; d += DAY) {
        const list = map.get(d) ?? [];
        list.push(e);
        map.set(d, list);
        if (list.length > 40) break;
      }
    }
    for (const list of map.values()) list.sort((a, b) => a.start - b.start);
    return map;
  }, [entries]);

  const rsvp = useMutation({
    mutationFn: ({ id, response }: { id: string; response: CalendarRsvp }) => post<CalendarEntry>(`/calendar/entries/${id}/rsvp`, { response }),
    onSuccess: (updated) => {
      setOpenEntry(updated);
      qc.invalidateQueries({ queryKey: ['calendar'] });
      toast.success(updated.rsvp === 'declined' ? 'Declined — the organiser has been told' : updated.rsvp === 'tentative' ? 'Answered “maybe”' : 'Accepted — the organiser has been told');
    },
    onError: (err) => toast.error('Couldn’t send your reply', { description: errorMessage(err) }),
  });

  const todayList = byDay.get(selectedDay) ?? [];
  const accountOf = (id: string) => accounts.find((a) => a.id === id);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" aria-label="Previous month" onClick={() => setMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))}>
            <ChevronLeft className="size-4" />
          </Button>
          <h1 className="min-w-[11ch] text-center text-lg font-semibold text-fg">{new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' }).format(month)}</h1>
          <Button size="sm" variant="ghost" aria-label="Next month" onClick={() => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))}>
            <ChevronRight className="size-4" />
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setMonth(new Date());
              setSelectedDay(startOfDay(Date.now()));
            }}
          >
            Today
          </Button>
        </div>
        <Button variant="primary" icon={<CalendarPlus className="size-4" />} onClick={() => setMeetingOpen(true)}>
          New meeting
        </Button>
      </header>

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <GlassPanel className="flex min-h-0 flex-col p-3">
          {isError ? (
            <EmptyState icon={<CalendarDays />} title="Couldn’t load your calendar" description={errorMessage(error)} action={<Button onClick={() => refetch()}>Try again</Button>} />
          ) : (
            <>
              <div className="grid grid-cols-7 gap-1 px-1 pb-1.5">
                {WEEKDAYS.map((d) => (
                  <div key={d} className="text-center text-[0.75rem] font-medium text-fg-2">
                    {d}
                  </div>
                ))}
              </div>
              <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6 gap-1">
                {gridDays(month).map((day) => {
                  const list = byDay.get(day) ?? [];
                  const inMonth = new Date(day).getMonth() === month.getMonth();
                  const isToday = day === startOfDay(Date.now());
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => setSelectedDay(day)}
                      aria-current={day === selectedDay ? 'date' : undefined}
                      className={cn(
                        'flex min-h-0 flex-col gap-0.5 rounded-[10px] border p-1.5 text-left transition-colors',
                        day === selectedDay ? 'border-accent bg-accent-soft' : 'border-transparent hover:bg-fill-hover',
                        !inMonth && 'opacity-45',
                      )}
                    >
                      <span className={cn('text-[0.75rem] font-semibold', isToday ? 'text-accent-text' : 'text-fg')}>{new Date(day).getDate()}</span>
                      <span className="flex min-h-0 flex-col gap-0.5 overflow-hidden">
                        {isLoading
                          ? null
                          : list.slice(0, 3).map((e) => (
                              <span
                                key={`${e.id}-${day}`}
                                className={cn(
                                  'truncate rounded px-1 py-px text-[0.6875rem] leading-tight',
                                  e.status === 'cancelled' ? 'text-fg-3 line-through' : e.source === 'meeting' ? 'bg-accent/15 text-accent-text' : 'bg-fill-active text-fg',
                                )}
                                title={e.title}
                              >
                                {e.allDay ? e.title : `${time(e.start)} ${e.title}`}
                              </span>
                            ))}
                        {list.length > 3 && <span className="px-1 text-[0.6875rem] text-fg-2">+{list.length - 3} more</span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </GlassPanel>

        <GlassPanel className="flex min-h-0 flex-col gap-3 p-4">
          <div>
            <h2 className="text-sm font-semibold text-fg">{dayLabel(selectedDay)}</h2>
            <p className="text-[0.8125rem] text-fg-2">
              {isLoading ? 'Loading…' : todayList.length === 0 ? 'Nothing scheduled' : `${todayList.length} ${todayList.length === 1 ? 'event' : 'events'}`}
            </p>
          </div>
          <div className="scroll-area -mx-1 flex min-h-0 flex-1 flex-col gap-2 px-1">
            {isLoading ? (
              Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-16 rounded-[12px]" />)
            ) : todayList.length === 0 ? (
              <p className="text-[0.8125rem] text-fg-2">Invitations people email you appear here automatically, alongside meetings you organise in AuraMail.</p>
            ) : (
              todayList.map((e) => (
                <motion.button
                  key={e.id}
                  type="button"
                  layout="position"
                  onClick={() => setOpenEntry(e)}
                  className={cn('rounded-[12px] border border-separator bg-fill px-3 py-2.5 text-left transition-colors hover:bg-fill-hover', openEntry?.id === e.id && 'border-accent')}
                >
                  <div className="flex items-center gap-2">
                    <span className={cn('truncate text-sm font-medium', e.status === 'cancelled' ? 'text-fg-2 line-through' : 'text-fg')}>{e.title}</span>
                    {e.source === 'meeting' && <Badge tone="accent">Organised by you</Badge>}
                    {e.rsvp === 'accepted' && <Badge tone="success">Going</Badge>}
                    {e.rsvp === 'declined' && <Badge tone="neutral">Not going</Badge>}
                    {e.rsvp === 'tentative' && <Badge tone="warning">Maybe</Badge>}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[0.8125rem] text-fg-2">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="size-3.5" />
                      {describeWhen(e)}
                    </span>
                    {e.location && (
                      <span className="inline-flex min-w-0 items-center gap-1">
                        <MapPin className="size-3.5 shrink-0" />
                        <span className="truncate">{e.location}</span>
                      </span>
                    )}
                    {e.recurring && (
                      <span className="inline-flex items-center gap-1" title="This invitation repeats — AuraMail shows the first occurrence">
                        <Repeat className="size-3.5" />
                        Repeats
                      </span>
                    )}
                  </div>
                </motion.button>
              ))
            )}
          </div>
        </GlassPanel>
      </div>

      {openEntry && (
        <div className="fixed inset-0 z-50 flex items-end justify-center p-4 sm:items-center" role="dialog" aria-modal="true" aria-label={openEntry.title}>
          <button type="button" aria-label="Close" className="absolute inset-0 bg-black/30 backdrop-blur-[2px]" onClick={() => setOpenEntry(null)} />
          <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="glass relative w-full max-w-lg rounded-[18px] p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className={cn('text-base font-semibold', openEntry.status === 'cancelled' ? 'text-fg-2 line-through' : 'text-fg')}>{openEntry.title}</h3>
                <p className="mt-0.5 text-[0.8125rem] text-fg-2">
                  {dayLabel(openEntry.start)} · {describeWhen(openEntry)}
                </p>
              </div>
              <Button size="sm" variant="ghost" aria-label="Close" onClick={() => setOpenEntry(null)}>
                <X className="size-4" />
              </Button>
            </div>

            <dl className="mt-3 flex flex-col gap-1.5 text-[0.8125rem]">
              {openEntry.location && (
                <div className="flex gap-2">
                  <dt className="shrink-0 text-fg-2">
                    <MapPin className="size-4" />
                  </dt>
                  <dd className="min-w-0 break-words text-fg">{openEntry.location}</dd>
                </div>
              )}
              <div className="flex gap-2">
                <dt className="shrink-0 text-fg-2">
                  <Users className="size-4" />
                </dt>
                <dd className="min-w-0 text-fg">
                  {openEntry.organizer.address && (
                    <div className="text-fg-2">
                      Organised by <span className="text-fg">{openEntry.organizer.name || openEntry.organizer.address}</span>
                    </div>
                  )}
                  {openEntry.attendees.length > 0 && <div className="mt-0.5 break-words">{openEntry.attendees.map((a) => a.name || a.email).join(', ')}</div>}
                </dd>
              </div>
              <div className="flex gap-2">
                <dt className="shrink-0 text-fg-2">
                  <Mail className="size-4" />
                </dt>
                <dd className="text-fg-2">{accountOf(openEntry.accountId)?.email ?? 'this mailbox'}</dd>
              </div>
            </dl>

            {openEntry.description && <p className="mt-3 max-h-40 overflow-auto whitespace-pre-wrap rounded-[12px] bg-fill px-3 py-2 text-[0.8125rem] text-fg">{openEntry.description}</p>}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                {openEntry.canRsvp ? (
                  (
                    [
                      ['accepted', 'Accept', Check],
                      ['tentative', 'Maybe', HelpCircle],
                      ['declined', 'Decline', X],
                    ] as const
                  ).map(([response, label, Icon]) => (
                    <Button
                      key={response}
                      size="sm"
                      variant={openEntry.rsvp === response ? 'primary' : 'secondary'}
                      icon={<Icon className="size-3.5" />}
                      loading={rsvp.isPending && rsvp.variables?.response === response}
                      disabled={rsvp.isPending}
                      onClick={() => rsvp.mutate({ id: openEntry.id, response })}
                    >
                      {label}
                    </Button>
                  ))
                ) : openEntry.status === 'cancelled' ? (
                  <Badge tone="danger">Cancelled</Badge>
                ) : null}
              </div>
              {openEntry.messageId && (
                <Button
                  size="sm"
                  variant="ghost"
                  icon={<Mail className="size-3.5" />}
                  // Messages open inside search/mail by id — search for the invitation and open it there
                  onClick={() => navigate(`/search?q=${encodeURIComponent(openEntry.title)}&message=${encodeURIComponent(openEntry.messageId!)}`)}
                >
                  Open the email
                </Button>
              )}
            </div>
          </motion.div>
        </div>
      )}

      <MeetingDialog open={meetingOpen} onClose={() => setMeetingOpen(false)} />
    </div>
  );
}
