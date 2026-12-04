import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ClipboardList, PenLine } from 'lucide-react';
import { buildOfferHtml, formatDuration, daysPhrase, looksLikeBriefingEmail, type BriefingResponse } from '@shared/brokerage';
import type { MessageDetail } from '@shared/types';
import { Badge, Button, Checkbox, Input, Select, Skeleton } from '@/components/ui';
import { get } from '@/lib/api';
import { useComposer } from '@/lib/stores';

const VISITS = ['Morning visit', 'Lunch visit', 'Tea visit', 'Bedtime visit'];

/** Tomorrow, as yyyy-mm-dd in the person's own day. The council runs seven days: weekends included. */
function tomorrow(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * A council brokerage briefing, read, with its offer one click away.
 *
 * The calls, carers, postcode and Care First ID come from the attached Package Briefing. The person picks the
 * start date and first visit — the one thing that decides whether the offer is right, and the one thing
 * Brokerage pass straight to the family — and the reply opens in the composer in their own template, for them to
 * read and send. Nothing is sent from here.
 */
export function BriefingCard({ message }: { message: MessageDetail }) {
  const candidate = useMemo(() => looksLikeBriefingEmail({ from: message.from, subject: message.subject, text: message.text, snippet: message.snippet }), [message]);
  const { data, isLoading } = useQuery({
    queryKey: ['brokerage', message.id],
    queryFn: () => get<BriefingResponse>(`/brokerage/${encodeURIComponent(message.id)}`),
    enabled: candidate,
    staleTime: 5 * 60_000,
  });
  const openComposer = useComposer((s) => s.openComposer);
  const b = data?.briefing ?? null;
  const [startDate, setStartDate] = useState(tomorrow);
  const [visit, setVisit] = useState<string | null>(null);
  const [afterAssessment, setAfterAssessment] = useState(false);

  if (!candidate) return null;
  if (isLoading)
    return (
      <div className="rounded-2xl border border-line bg-surface-2 p-3.5">
        <Skeleton className="h-4 w-48" />
        <Skeleton className="mt-2 h-3.5 w-64" />
      </div>
    );
  if (!data?.isBriefing || !b) return null;

  const firstVisit = visit ?? b.calls[0]?.visit ?? 'Morning visit';
  const draft = () => {
    const html = buildOfferHtml(b, { company: data.company ?? '', startDate: startDate || null, startVisit: firstVisit, afterAssessment });
    openComposer({ mode: 'reply', relatedMessageId: message.id, accountId: message.accountId, html });
  };

  return (
    <div className="rounded-2xl border border-line bg-surface-2 p-3.5">
      <div className="flex items-start gap-2.5">
        <ClipboardList className="mt-0.5 size-4 shrink-0 text-fg-2" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="text-[0.9375rem] font-medium text-fg">Brokerage briefing</p>
            {b.urgency && <Badge tone={/urgent|discharge/i.test(b.urgency) ? 'danger' : 'neutral'}>{b.urgency}</Badge>}
            {b.deadline && <span className="text-[0.8125rem] text-fg-2">Reply by {b.deadline}</span>}
          </div>
          <p className="mt-0.5 text-[0.8125rem] text-fg-2">
            Care First ID {b.reference ?? '?'} · {b.postcode ?? '?'} · {data.company ?? 'company?'}
            {b.carerGender ? ` · ${b.carerGender}` : ''}
          </p>
          {b.calls.length > 0 && (
            <ul className="mt-1.5 space-y-0.5 text-[0.8125rem] text-fg">
              {b.calls.map((c) => (
                <li key={c.n}>
                  Call {c.n}: {c.window ?? c.band} · {formatDuration(c.minutes)} · {c.carers ?? '?'} carer{c.carers === 1 ? '' : 's'} · {daysPhrase(c.days)}
                </li>
              ))}
            </ul>
          )}
          {b.warnings.length > 0 && (
            <ul className="mt-1.5 space-y-0.5 text-[0.8125rem] text-warning">
              {b.warnings.map((w) => (
                <li key={w} className="flex items-start gap-1">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {w}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-[0.8125rem] text-fg-2">
              Start
              <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="h-8 w-[9.5rem]" aria-label="Start date" />
            </label>
            {!afterAssessment && (
              <Select value={firstVisit} onChange={(e) => setVisit(e.target.value)} className="h-8 w-[9.5rem]" aria-label="First visit">
                {VISITS.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </Select>
            )}
            <Checkbox checked={afterAssessment} onChange={setAfterAssessment} label="After initial assessment" />
            <Button size="sm" variant="primary" onClick={draft}>
              <PenLine className="size-3.5" /> Draft offer
            </Button>
          </div>
          <p className="mt-1.5 text-xs text-fg-3">The offer opens as a reply for you to check and send. Brokerage tell the family exactly what it says.</p>
        </div>
      </div>
    </div>
  );
}
