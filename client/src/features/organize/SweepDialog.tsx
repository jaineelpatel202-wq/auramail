import { useEffect, useState } from 'react';
import type { Folder, MessageSummary } from '@shared/types';
import { Button, Checkbox, Modal, Popover, SegmentedControl } from '@/components/ui';
import { displayName } from '@/lib/utils';
import { FolderPickerList } from '@/features/mail/FolderPicker';
import { useFolders } from '@/lib/hooks';
import { useOrganizeActions } from './organizeApi';

/**
 * Outlook's Sweep: clean up everything from one sender in this folder — delete or archive it, optionally keep
 * the newest, and optionally keep doing it for future email.
 */
export function SweepDialog({ message, onClose }: { message: MessageSummary | null; onClose: () => void }) {
  const actions = useOrganizeActions();
  const { data: folders } = useFolders();
  const [action, setAction] = useState<'trash' | 'archive' | 'move'>('trash');
  const [folder, setFolder] = useState<Folder | null>(null);
  const [keepLatest, setKeepLatest] = useState(false);
  const [always, setAlways] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (message) {
      setAction('trash');
      setFolder(null);
      setKeepLatest(false);
      setAlways(false);
    }
  }, [message]);
  const here = folders?.find((f) => f.id === message?.folderId);
  const who = message ? displayName(message.from) || message.from.address : '';

  return (
    <Modal
      open={!!message}
      onClose={onClose}
      title="Sweep"
      description={message ? `Clean up email from ${who} <${message.from.address}> in ${here?.name ?? 'this folder'}.` : undefined}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={action === 'move' && !folder}
            onClick={async () => {
              if (!message) return;
              setBusy(true);
              await actions.sweep({ messageId: message.id, action, folderId: folder?.id, keepLatest, always });
              setBusy(false);
              onClose();
            }}
          >
            Sweep
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 px-6 pb-2">
        <SegmentedControl
          value={action}
          onChange={setAction}
          options={[
            { value: 'trash', label: 'Delete' },
            { value: 'archive', label: 'Archive' },
            { value: 'move', label: 'Move to…' },
          ]}
        />
        {action === 'move' && message && (
          <Popover
            width={300}
            trigger={({ toggle, ref }) => (
              <Button ref={ref} onClick={toggle}>
                {folder ? folder.name : 'Choose a folder'}
              </Button>
            )}
          >
            {(close) => (
              <FolderPickerList
                accountId={message.accountId}
                excludeFolderId={message.folderId}
                onPick={(f) => {
                  close();
                  setFolder(f);
                }}
              />
            )}
          </Popover>
        )}
        <Checkbox checked={keepLatest} onChange={setKeepLatest} label="Keep the newest email from this sender" />
        <Checkbox checked={always} onChange={setAlways} label="Do this for future email from this sender too" />
      </div>
    </Modal>
  );
}
