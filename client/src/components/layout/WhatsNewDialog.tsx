import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import type { WhatsNewResponse } from '@shared/whatsNew';
import { Button, Modal } from '@/components/ui';
import { errorMessage, get, post } from '@/lib/api';

const KEY = ['whats-new'] as const;

/**
 * Shown once per release: what the release added, closed with "I understand". The acknowledgement is stored with
 * the user's settings on the server, so it isn't shown again on another browser or on the Android app.
 */
export function WhatsNewDialog() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => get<WhatsNewResponse>('/settings/whats-new', undefined, signal),
    staleTime: 60 * 60_000,
    retry: false,
  });
  const ack = useMutation({
    mutationFn: (id: string) => post<WhatsNewResponse>('/settings/whats-new/ack', { id }),
    onSuccess: (res) => qc.setQueryData(KEY, res),
    onError: (err) => toast.error('Couldn’t save that', { description: errorMessage(err) }),
  });

  const release = data?.release;
  const open = !!release && !data.acknowledged && !ack.isSuccess;
  if (!release) return null;
  const when = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${release.date}T12:00:00Z`));

  return (
    <Modal
      open={open}
      // Only "I understand" closes it: the point is that the user has seen what changed
      onClose={() => undefined}
      dismissible={false}
      size="md"
      title={
        <span className="flex items-center gap-2">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-[9px] bg-gradient-to-br from-[#0a84ff] via-[#5e5ce6] to-[#af52de] text-white">
            <Sparkles className="size-3.5" strokeWidth={2.2} />
          </span>
          {release.title}
        </span>
      }
      description={`Released ${when}`}
      footer={
        <div className="flex w-full justify-end">
          <Button variant="primary" loading={ack.isPending} onClick={() => ack.mutate(release.id)} autoFocus>
            I understand
          </Button>
        </div>
      }
    >
      <ul className="flex flex-col gap-3.5">
        {release.items.map((item) => (
          <li key={item.title} className="flex flex-col gap-1">
            <span className="text-sm font-semibold text-fg">{item.title}</span>
            <span className="text-[0.8125rem] leading-relaxed text-fg-2">{item.body}</span>
            {item.example && <span className="mt-0.5 self-start rounded-[8px] border border-input-border bg-input px-2 py-0.5 text-xs text-fg">“{item.example}”</span>}
          </li>
        ))}
      </ul>
    </Modal>
  );
}
