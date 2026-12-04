import { useQuery } from '@tanstack/react-query';
import { Check, Plus } from 'lucide-react';
import type { MessageDetail, SignaturePhones } from '@shared/types';
import { get } from '@/lib/api';
import { cn } from '@/lib/utils';
import { PHONE_TYPE_LABEL, PhoneIcon, telHref } from './ContactPhones';
import { useContactMutations } from './useContacts';

/**
 * Phone numbers from the sender's signature, shown under their address in the reading pane: click the number to call,
 * or save it to their contact in one click. Numbers are usually saved automatically when the mail arrives, in which
 * case this shows them as already in contacts.
 */
export function SenderPhones({ message: m, bodyReady }: { message: MessageDetail; bodyReady: boolean }) {
  const enabled = bodyReady && !m.isOutgoing && !m.isDraft;
  const { data } = useQuery({
    queryKey: ['signature-phones', m.id],
    queryFn: ({ signal }) => get<SignaturePhones | null>('/contacts/signature', { messageId: m.id }, signal),
    enabled,
    staleTime: 60_000,
  });
  const { addPhone } = useContactMutations();
  if (!enabled || !data?.phones.length) return null;

  return (
    <div className="mt-1.5 flex flex-wrap items-center gap-1.5" aria-label="Phone numbers from the sender’s signature">
      {data.phones.map((p) => (
        <span key={p.number} className="inline-flex items-center overflow-hidden rounded-full bg-glass-soft text-[0.8125rem] shadow-[inset_0_0_0_1px_var(--separator)]">
          <a href={telHref(p.number)} className="inline-flex items-center gap-1.5 py-0.5 pl-2.5 pr-2 text-fg-2 hover:text-accent" title={`Call ${PHONE_TYPE_LABEL[p.type].toLowerCase()} number`}>
            <PhoneIcon type={p.type} className="size-3.5 text-fg-3" />
            <span className="tabular-nums">{p.number}</span>
          </a>
          {p.saved ? (
            <span className="inline-flex items-center gap-1 py-0.5 pl-1.5 pr-2.5 text-xs text-success border-l border-separator" title="Already in this contact">
              <Check className="size-3.5" />
              In contacts
            </span>
          ) : (
            <button
              type="button"
              disabled={addPhone.isPending}
              onClick={() => addPhone.mutate({ email: data.email, name: data.name || undefined, number: p.number, type: p.type })}
              className={cn('inline-flex items-center gap-1 py-0.5 pl-1.5 pr-2.5 text-xs font-medium text-accent hover:bg-accent-soft border-l border-separator', addPhone.isPending && 'opacity-60')}
              title={`Save to ${data.name || data.email}`}
            >
              <Plus className="size-3.5" />
              Save to contact
            </button>
          )}
        </span>
      ))}
    </div>
  );
}
