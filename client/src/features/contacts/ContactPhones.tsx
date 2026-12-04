import { useState } from 'react';
import { toast } from 'sonner';
import { Check, Copy, Phone, Plus, Smartphone, X } from 'lucide-react';
import type { Contact, ContactPhone, ContactPhoneType } from '@shared/types';
import { Button, IconButton, Input, Select } from '@/components/ui';
import { formatFullDate } from '@/lib/utils';
import { useContactMutations } from './useContacts';

export const PHONE_TYPE_LABEL: Record<ContactPhoneType, string> = { mobile: 'Mobile', work: 'Work', other: 'Other' };

/** tel: link value: digits and a leading +, extension as a pause. */
export function telHref(number: string): string {
  const [main, ext] = number.split(/\s*(?:ext\.?|extension|x)\s*/i);
  const digits = main.replace(/\(0\)/g, '').replace(/[^\d+]/g, '');
  return `tel:${digits}${ext ? ',' + ext.replace(/\D/g, '') : ''}`;
}

export function PhoneIcon({ type, className }: { type: ContactPhoneType; className?: string }) {
  return type === 'mobile' ? <Smartphone className={className} /> : <Phone className={className} />;
}

function PhoneRow({ p, onRemove }: { p: ContactPhone; onRemove: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(p.number);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      toast.error('Couldn’t copy to clipboard');
    }
  };
  return (
    <li className="group flex items-center gap-2.5 rounded-xl bg-fill px-3 py-2 text-sm">
      <PhoneIcon type={p.type} className="size-4 shrink-0 text-fg-3" />
      <div className="flex min-w-0 flex-1 flex-col">
        <a href={telHref(p.number)} className="truncate font-medium text-fg hover:text-accent hover:underline">
          {p.number}
        </a>
        <span className="truncate text-xs text-fg-3" title={p.source === 'signature' ? `Last seen ${formatFullDate(p.seenAt)}` : undefined}>
          {PHONE_TYPE_LABEL[p.type]}
          {p.source === 'signature' ? ' · from their email signature' : ''}
        </span>
      </div>
      <IconButton label={copied ? 'Copied' : 'Copy number'} size="sm" onClick={copy}>
        {copied ? <Check className="text-success" /> : <Copy />}
      </IconButton>
      <IconButton label="Remove number" size="sm" onClick={onRemove}>
        <X />
      </IconButton>
    </li>
  );
}

/** Phone numbers on the contact drawer: picked up from signatures, or added by hand. */
export function ContactPhones({ contact: c }: { contact: Contact }) {
  const { update } = useContactMutations();
  const [adding, setAdding] = useState(false);
  const [number, setNumber] = useState('');
  const [type, setType] = useState<ContactPhoneType>('mobile');
  const phones = c.phones ?? [];

  const save = (next: { number: string; type: ContactPhoneType }[]) => update.mutate({ id: c.id, phones: next });
  const add = () => {
    const n = number.replace(/\s+/g, ' ').trim();
    if (n.replace(/\D/g, '').length < 5) {
      toast.error('That doesn’t look like a phone number');
      return;
    }
    save([...phones.map(({ number, type }) => ({ number, type })), { number: n, type }]);
    setNumber('');
    setAdding(false);
  };

  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-fg-2">Phone</h3>
        {!adding && (
          <Button size="xs" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => setAdding(true)}>
            Add number
          </Button>
        )}
      </div>
      {phones.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {phones.map((p) => (
            <PhoneRow key={p.number} p={p} onRemove={() => save(phones.filter((x) => x !== p).map(({ number, type }) => ({ number, type })))} />
          ))}
        </ul>
      ) : (
        !adding && <p className="text-xs text-fg-3">No number yet. Numbers in their email signature are added here automatically.</p>
      )}
      {adding && (
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add();
          }}
        >
          <Select value={type} onChange={(e) => setType(e.target.value as ContactPhoneType)} aria-label="Number type" className="w-28">
            {(Object.keys(PHONE_TYPE_LABEL) as ContactPhoneType[]).map((t) => (
              <option key={t} value={t}>
                {PHONE_TYPE_LABEL[t]}
              </option>
            ))}
          </Select>
          <Input
            autoFocus
            type="tel"
            value={number}
            onChange={(e) => setNumber(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                setAdding(false);
              }
            }}
            placeholder="07700 900123"
            aria-label="Phone number"
            className="min-w-0 flex-1"
          />
          <Button size="sm" variant="primary" type="submit" loading={update.isPending}>
            Save
          </Button>
        </form>
      )}
    </section>
  );
}
