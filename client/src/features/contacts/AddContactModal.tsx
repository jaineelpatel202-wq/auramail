import { useState, type FormEvent } from 'react';
import { AtSign, User } from 'lucide-react';
import { Button, Field, Input, Modal, Textarea } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { isValidEmail } from '@/lib/utils';
import { useContactMutations } from './useContacts';

export function AddContactModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Modal open={open} onClose={onClose} size="sm" title="Add contact" description="Save someone to your contact book, even if they haven’t emailed you yet.">
      {open && <AddContactForm onDone={onClose} />}
    </Modal>
  );
}

function AddContactForm({ onDone }: { onDone: () => void }) {
  const { create } = useContactMutations();
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [notes, setNotes] = useState('');
  const [touched, setTouched] = useState(false);

  const emailError = touched && !isValidEmail(email) ? 'Enter a valid email address' : undefined;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (!isValidEmail(email)) return;
    create.mutate({ email: email.trim(), name: name.trim() || undefined, notes: notes.trim() || undefined }, { onSuccess: onDone });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4 pt-1">
      <Field label="Email address" htmlFor="new-contact-email" error={emailError}>
        <Input id="new-contact-email" type="email" autoFocus leftIcon={<AtSign />} value={email} onChange={(e) => setEmail(e.target.value)} onBlur={() => email && setTouched(true)} placeholder="priya@acme-corp.com" invalid={!!emailError} />
      </Field>
      <Field label="Name" htmlFor="new-contact-name" hint="Optional">
        <Input id="new-contact-name" leftIcon={<User />} value={name} onChange={(e) => setName(e.target.value)} placeholder="Priya Sharma" />
      </Field>
      <Field label="Notes" htmlFor="new-contact-notes" hint="Optional · only visible to you">
        <Textarea id="new-contact-notes" value={notes} onChange={(e) => setNotes(e.target.value)} className="min-h-20" />
      </Field>
      {create.isError && <p className="rounded-lg bg-danger/10 px-3 py-2 text-[0.8125rem] font-medium text-danger">{errorMessage(create.error)}</p>}
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" loading={create.isPending}>
          Add contact
        </Button>
      </div>
    </form>
  );
}
