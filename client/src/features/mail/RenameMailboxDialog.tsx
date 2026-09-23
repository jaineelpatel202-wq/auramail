import { useEffect, useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { Account } from '@shared/types';
import { Button, Field, Input, Modal } from '@/components/ui';
import { errorMessage, patch } from '@/lib/api';
import { qk } from '@/lib/queryKeys';

/**
 * Give a linked mailbox a name of your own ("NHSmail", "Work"). It starts as the address; clearing the field puts
 * the address back, so a mailbox is never left nameless.
 */
export function RenameMailboxDialog({ account, onClose }: { account: Account | null; onClose: () => void }) {
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const qc = useQueryClient();
  const id = useId();

  useEffect(() => {
    if (account) setName(account.displayName === account.email ? '' : account.displayName);
  }, [account]);

  if (!account) return null;

  const save = async () => {
    setSaving(true);
    try {
      const next = await patch<Account>(`/accounts/${account.id}`, { displayName: name.trim() || account.email });
      qc.setQueryData<Account[]>(qk.accounts, (prev) => prev?.map((a) => (a.id === next.id ? next : a)));
      toast.success(`Renamed to ${next.displayName}`);
      onClose();
    } catch (err) {
      toast.error('Couldn’t rename the mailbox', { description: errorMessage(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open onClose={onClose} title="Name this mailbox" description="Shown in the sidebar and beside pinned folders, so you can tell your accounts apart at a glance.">
      <div className="px-7 py-5">
        <Field label="Name" htmlFor={id} hint={`Leave it empty to use ${account.email}`}>
          <Input
            id={id}
            value={name}
            placeholder={account.email}
            autoFocus
            maxLength={100}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !saving) void save();
            }}
          />
        </Field>
      </div>
      <div className="flex justify-end gap-2 px-7 py-4 hairline-t">
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button variant="primary" loading={saving} onClick={save}>
          Save
        </Button>
      </div>
    </Modal>
  );
}
