import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { motion } from 'motion/react';
import { Bell, CalendarDays, CalendarPlus, CalendarSync, Check, ChevronLeft, ChevronRight, Clock, HelpCircle, Mail, MapPin, Repeat, Sparkles, Trash2, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import type { CalendarEntry, CalendarRsvp } from '@shared/types';
import { describeReminder } from '@shared/calendarCommand';
import { Badge, Button, EmptyState, GlassPanel, Skeleton } from '@/components/ui';
import { errorMessage, get, post } from '@/lib/api';
import { useAccounts, useLocalStorage } from '@/lib/hooks';
import { cn } from '@/lib/utils';
import { MeetingDialog } from '@/features/meetings/MeetingDialog';
import { CalendarSyncDialog } from './CalendarSyncDialog';
import { AccountDot, DAY, gridDays, groupByDay, rangeFor, startOfDay, step, time, titleFor, TimeGrid, WEEKDAYS, weekStart, YearGrid, type CalendarView } from './views';

const dayLabel = (ms: number) => new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' }).format(ms);

function describeWhen(e: CalendarEntry): string {
  if (e.allDay) return 'All day';
  return `${time(e.start)} – ${time(e.end)}`;
}

/** Reminder times offered as toggles in an appointment's details (minutes before the start). */
const REMINDER_CHOICES = [10080, 1440, 60, 30, 15];

const VIEWS: { id: CalendarView; label: string }[] = [
  { id: 'day', label: 'Day' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'year', label: 'Year' },
];

export function CalendarPage() {
  const [view, setView] = useLocalStorage<CalendarView>('am.calendar.view', 'month');
  /** The point in time the current view is centred on. */
  const [anchor, setAnchor] = useState<number>(() => Date.now());
  const month = useMemo(() => new Date(anchor), [anchor]);
  const [selectedDay, setSelectedDay] = useState<number>(() => startOfDay(Date.now()));
  const [openEntry, setOpenEntry] = useState<CalendarEntry | null>(null);
  const [meetingOpen, setMeetingOpen] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const { data: accounts = [] } = useAccounts();
  const navigate = useNavigate();
  const qc = useQueryClient();

  // Each view asks for the window it needs, with a margin so its edges aren't empty.
  const { from, to } = useMemo(() => rangeFor(view, anchor), [view, anchor]);
  const key = ['calendar', from, to] as const;
  const { data: entries = [], isLoading, isError, error, refetch } = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => get<CalendarEntry[]>('/calendar/entries', { from, to }, signal),
    staleTime: 30_000,
  });

  const byDay = useMemo(() => groupByDay(entries), [entries]);

  const rsvp = useMutation({
    mutationFn: ({ id, response }: { id: string; response: CalendarRsvp }) => post<CalendarEntry>(`/calendar/entries/${id}/rsvp`, { response }),
    onSuccess: (updated) => {
      setOpenEntry(updated);
      qc.invalidateQueries({ queryKey: ['calendar'] });
      toast.success(updated.rsvp === 'declined' ? 'Declined — the organiser has been told' : updated.rsvp === 'tentative' ? 'Answered “maybe”' : 'Accepted — the organiser has been told');
    },
    onError: (err) => toast.error('Couldn’t send your reply', { description: errorMessage(err) }),
  });

  const reminders = useMutation({
    mutationFn: ({ id, minutes }: { id: string; minutes: number[] }) => post<CalendarEntry>(`/calendar/entries/${id}/reminders`, { minutes }),
    onSuccess: (updated) => {
      setOpenEntry(updated);
      qc.invalidateQueries({ queryKey: ['calendar'] });
    },
    onError: (err) => toast.error('Couldn’t change the reminders', { description: errorMessage(err) }),
  });

  const dismiss = useMutation({
    mutationFn: (id: string) => post(`/calendar/entries/${id}/dismiss`),
    onSuccess: () => {
      setOpenEntry(null);
      qc.invalidateQueries({ queryKey: ['calendar'] });
      toast.success('Removed from your calendar');
    },
    onError: (err) => toast.error('Couldn’t remove it', { description: errorMessage(err) }),
  });

  // This detail panel is hand-rolled rather than the shared Modal, which handles this itself — so Escape has to be
  // wired up here, or the only way out of an appointment is the mouse.
  useEffect(() => {
    if (!openEntry) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenEntry(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openEntry]);

  const todayList = byDay.get(selectedDay) ?? [];
  const accountOf = (id: string) => accounts.find((a) => a.id === id);
  const colorOf = (id: string) => accountOf(id)?.color;
  /** Only worth a legend when there is more than one mailbox to tell apart. */
  const legend = accounts.length > 1 ? accounts : [];

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" aria-label={`Previous ${view}`} onClick={() => setAnchor((a) => step(view, a, -1))}>
            <ChevronLeft className="size-4" />
          </Button>
          <h1 className="min-w-[14ch] text-center text-lg font-semibold text-fg">{titleFor(view, anchor)}</h1>
          <Button size="sm" variant="ghost" aria-label={`Next ${view}`} onClick={() => setAnchor((a) => step(view, a, 1))}>
            <ChevronRight className="size-4" />
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => {
              setAnchor(Date.now());
              setSelectedDay(startOfDay(Date.now()));
            }}
          >
            Today
          </Button>
        </div>

        <div className="flex items-center gap-0.5 rounded-full bg-fill p-0.5" role="tablist" aria-label="Calendar view">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              type="button"
              role="tab"
              aria-selected={view === v.id}
              onClick={() => setView(v.id)}
              className={cn(
                'rounded-full px-3 py-1 text-[0.8125rem] font-medium transition-colors',
                view === v.id ? 'bg-glass-strong text-fg shadow-[0_1px_2px_rgba(15,23,42,0.1)]' : 'text-fg-2 hover:text-fg',
              )}
            >
              {v.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          {legend.length > 0 && (
            <div className="hidden items-center gap-2.5 md:flex" aria-label="Mailbox colours">
              {legend.map((a) => (
                <span key={a.id} className="flex items-center gap-1.5 text-[0.75rem] text-fg-2" title={a.email}>
                  <AccountDot color={a.color} />
                  <span className="max-w-[12ch] truncate">{a.displayName || a.email}</span>
                </span>
              ))}
            </div>
          )}
          <Button variant="secondary" icon={<CalendarSync className="size-4" />} onClick={() => setSyncOpen(true)}>
            Sync to my calendar
          </Button>
          <Button variant="primary" icon={<CalendarPlus className="size-4" />} onClick={() => setMeetingOpen(true)}>
            New meeting
          </Button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <GlassPanel className="flex min-h-0 flex-col p-3">
          {isError ? (
            <EmptyState icon={<CalendarDays />} title="Couldn’t load your calendar" description={errorMessage(error)} action={<Button onClick={() => refetch()}>Try again</Button>} />
          ) : (
            <>
              {view === 'year' ? (
                <YearGrid
                  year={month.getFullYear()}
                  byDay={byDay}
                  selectedDay={selectedDay}
                  colorOf={colorOf}
                  onOpen={setOpenEntry}
                  onPickDay={(day, next) => {
                    setSelectedDay(startOfDay(day));
                    setAnchor(day);
                    setView(next);
                  }}
                />
              ) : view === 'day' || view === 'week' ? (
                <TimeGrid
                  days={view === 'day' ? [startOfDay(anchor)] : Array.from({ length: 7 }, (_, i) => weekStart(anchor) + i * DAY)}
                  byDay={byDay}
                  selectedDay={selectedDay}
                  colorOf={colorOf}
                  onPickDay={setSelectedDay}
                  onOpen={setOpenEntry}
                />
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
                          onDoubleClick={() => {
                            setAnchor(day);
                            setView('day');
                          }}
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
                                    role="button"
                                    tabIndex={0}
                                    onClick={(ev) => {
                                      ev.stopPropagation();
                                      setOpenEntry(e);
                                    }}
                                    onKeyDown={(ev) => {
                                      if (ev.key === 'Enter' || ev.key === ' ') {
                                        ev.stopPropagation();
                                        setOpenEntry(e);
                                      }
                                    }}
                                    className={cn(
                                      'flex items-center gap-1 truncate rounded px-1 py-px text-[0.6875rem] leading-tight',
                                      e.status === 'cancelled' ? 'text-fg-3 line-through' : e.source === 'meeting' ? 'bg-accent/15 text-accent-text' : 'bg-fill-active text-fg',
                                    )}
                                    title={`${e.allDay ? 'All day' : `${time(e.start)} – ${time(e.end)}`} · ${accountOf(e.accountId)?.displayName ?? ''}`}
                                  >
                                    <AccountDot color={colorOf(e.accountId)} />
                                    <span className="truncate">{e.allDay ? e.title : `${time(e.start)} ${e.title}`}</span>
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
              <p className="text-[0.8125rem] text-fg-2">Invitations and appointments people email you appear here automatically, alongside meetings you organise in AuraMail.</p>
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
                    {e.source === 'detected' && (
                      <Badge tone="neutral" icon={<Sparkles className="size-3" />}>
                        From email
                      </Badge>
                    )}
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
              {openEntry.source !== 'meeting' && openEntry.status !== 'cancelled' && (
                <div className="flex gap-2">
                  <dt className="shrink-0 pt-0.5 text-fg-2">
                    <Bell className="size-4" />
                  </dt>
                  <dd className="flex min-w-0 flex-wrap items-center gap-1.5">
                    {REMINDER_CHOICES.map((m) => {
                      const on = (openEntry.reminders ?? []).includes(m);
                      return (
                        <button
                          key={m}
                          type="button"
                          aria-pressed={on}
                          disabled={reminders.isPending}
                          onClick={() => {
                            const now = openEntry.reminders ?? [];
                            reminders.mutate({ id: openEntry.id, minutes: on ? now.filter((x) => x !== m) : [...now, m] });
                          }}
                          className={cn(
                            'rounded-full border px-2 py-0.5 text-xs font-medium transition-colors disabled:opacity-60',
                            on ? 'border-accent bg-accent-soft text-fg' : 'border-input-border bg-input text-fg-2 hover:border-accent',
                          )}
                        >
                          {describeReminder(m).replace(/ before$/, '')}
                        </button>
                      );
                    })}
                    {(openEntry.reminders ?? []).filter((m) => !REMINDER_CHOICES.includes(m)).map((m) => (
                      <span key={m} className="rounded-full border border-accent bg-accent-soft px-2 py-0.5 text-xs font-medium text-fg">
                        {describeReminder(m).replace(/ before$/, '')}
                      </span>
                    ))}
                    <span className="text-xs text-fg-3">{(openEntry.reminders ?? []).length ? 'before' : 'No reminders'}</span>
                  </dd>
                </div>
              )}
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
                ) : openEntry.source === 'detected' ? (
                  <>
                    <Badge tone="neutral" icon={<Sparkles className="size-3" />}>
                      {openEntry.addedByAi ? 'Added by AI' : 'Added from an email'}
                    </Badge>
                    <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} loading={dismiss.isPending} onClick={() => dismiss.mutate(openEntry.id)}>
                      Remove
                    </Button>
                  </>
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
      <CalendarSyncDialog open={syncOpen} onClose={() => setSyncOpen(false)} />
    </div>
  );
}
