import { useQuery } from '@tanstack/react-query';
import { Quote } from 'lucide-react';
import type { StyleCard } from '@shared/types';
import { Skeleton } from '@/components/ui';
import { get } from '@/lib/api';
import { qk } from '@/lib/queryKeys';

function rhythm(words?: number): string | null {
  if (!words) return null;
  if (words <= 12) return `short, direct sentences (~${words} words)`;
  if (words >= 22) return `longer, flowing sentences (~${words} words)`;
  return `medium-length sentences (~${words} words)`;
}

/**
 * What AuraAI has worked out about how you write, per mailbox.
 *
 * This is here because it was previously invisible: a greeting learned from a run of forwarded newsletters would
 * shape every draft and suggestion forever, with nothing on screen to show it and no way to tell. Seeing it is
 * what makes it fixable — and it is also the honest answer to "what does it actually know about me?".
 */
export function VoiceCard() {
  const { data, isLoading, isError } = useQuery({
    queryKey: qk.aiStyle,
    queryFn: () => get<StyleCard>('/ai/style'),
    staleTime: 5 * 60_000,
    retry: false,
  });

  if (isLoading) return <div className="flex flex-col gap-2 px-4 py-3.5"><Skeleton className="h-4 w-48" /><Skeleton className="h-4 w-72" /></div>;
  if (isError || !data) return <p className="px-4 py-3.5 text-[0.8125rem] text-fg-2">Couldn’t read what’s been learned.</p>;

  const learned = data.accounts.filter((a) => a.samples > 0);

  if (!learned.length) {
    return (
      <p className="px-4 py-3.5 text-[0.8125rem] leading-relaxed text-fg-2">
        {data.learning
          ? 'Nothing learned yet — send a few replies and your greeting, sign-off and phrasing will appear here.'
          : 'Learning from your sent mail is switched off, so nothing has been learned.'}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3.5 px-4 py-3.5">
      {learned.map((a) => (
        <div key={a.accountId || 'all'} className="flex flex-col gap-1.5">
          <p className="text-[0.8125rem] font-semibold text-fg">{a.accountName}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[0.8125rem]">
            {a.greeting && (
              <>
                <dt className="text-fg-3">Greets with</dt>
                <dd className="text-fg">“{a.greeting.replace('{name}', 'their name')}”</dd>
              </>
            )}
            {a.signoff && (
              <>
                <dt className="text-fg-3">Signs off</dt>
                <dd className="text-fg">
                  “{a.signoff}”{a.signName ? ` then “${a.signName}”` : ''}
                </dd>
              </>
            )}
            {rhythm(a.avgSentenceWords) && (
              <>
                <dt className="text-fg-3">Writes in</dt>
                <dd className="text-fg">{rhythm(a.avgSentenceWords)}</dd>
              </>
            )}
            {a.formality && (
              <>
                <dt className="text-fg-3">Register</dt>
                <dd className="text-fg capitalize">{a.formality}</dd>
              </>
            )}
            <dt className="text-fg-3">Learned from</dt>
            <dd className="text-fg-2">
              {a.samples.toLocaleString()} sent message{a.samples === 1 ? '' : 's'}
            </dd>
          </dl>
          {a.topPhrases.length > 0 && (
            <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
              <Quote className="size-3 shrink-0 text-fg-3" />
              {a.topPhrases.map((p) => (
                <span key={p} className="rounded-full bg-fill px-2 py-0.5 text-xs text-fg-2">
                  {p}
                </span>
              ))}
            </div>
          )}
        </div>
      ))}
      <p className="text-[0.6875rem] leading-relaxed text-fg-3">
        Built from {data.learnedFrom.replies.toLocaleString()} of your replies and {data.learnedFrom.lessons.toLocaleString()} lesson
        {data.learnedFrom.lessons === 1 ? '' : 's'} learned from what you actually sent. It never leaves this server. If something here is
        wrong, turning “Learn from my sent mail” off and on rebuilds it from your mailbox.
      </p>
    </div>
  );
}
