import { CalendarClock, Send, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Button, EmptyState, Modal, Spinner } from '@/components/ui';
import { errorMessage, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { useComposer } from '@/lib/stores';
import type { CancelSendResponse } from '@shared/types';
import { formatWhen, useOutbox } from './organizeApi';

/** Emails waiting for their scheduled send time: send now, or cancel and edit. */
export function ScheduledDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data, isLoading } = useOutbox();
  const qc = useQueryClient();
  const openComposer = useComposer((s) => s.openComposer);
  const items = (data ?? []).filter((i) => i.status === 'queued' && i.sendAt > Date.now() + 30_000).sort((a, b) => a.sendAt - b.sendAt);
  const refresh = () => void qc.invalidateQueries({ queryKey: qk.outbox });

  return (
    <Modal open={open} onClose={onClose} title="Scheduled" description="Emails that will be sent later. Cancel one to edit it." size="md">
      <div className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto px-6 pb-6">
        {isLoading ? (
          <div className="flex justify-center py-8">
            <Spinner />
          </div>
        ) : items.length === 0 ? (
          <EmptyState icon={<CalendarClock />} title="Nothing scheduled" description="Use the arrow beside Send to choose when an email goes out." />
        ) : (
          items.map((item) => (
            <div key={item.id} className="flex items-center gap-3 rounded-2xl bg-fill px-4 py-3">
              <CalendarClock className="size-5 shrink-0 text-accent-text" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-fg">{item.subject || '(no subject)'}</div>
                <div className="truncate text-xs text-fg-2">
                  To {item.to.map((a) => a.name || a.address).join(', ') || '—'} · {formatWhen(item.sendAt)}
                </div>
              </div>
              <Button
                size="sm"
                variant="ghost"
                icon={<Send className="size-4" />}
                onClick={async () => {
                  try {
                    await post(`/send/${encodeURIComponent(item.id)}/send-now`);
                    toast.success('Sending now');
                  } catch (err) {
                    toast.error("Couldn't send it", { description: errorMessage(err) });
                  }
                  refresh();
                }}
              >
                Send now
              </Button>
              <Button
                size="sm"
                variant="ghost"
                icon={<X className="size-4" />}
                onClick={async () => {
                  try {
                    const r = await post<CancelSendResponse>(`/send/${encodeURIComponent(item.id)}/cancel`);
                    if (!r.ok) toast.error(r.reason ?? 'Could not cancel');
                    else if (r.request) {
                      openComposer({ mode: r.request.mode, restore: { ...r.request, sendAt: null } });
                      onClose();
                    }
                  } catch (err) {
                    toast.error("Couldn't cancel it", { description: errorMessage(err) });
                  }
                  refresh();
                }}
              >
                Edit
              </Button>
            </div>
          ))
        )}
      </div>
    </Modal>
  );
}
