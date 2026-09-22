import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Lock, MailPlus, Plus } from 'lucide-react';
import type { Folder } from '@shared/types';
import { Button, EmptyState } from '@/components/ui';
import { useAccounts, useFolders } from '@/lib/hooks';
import { useSettingsModal } from '@/lib/stores';
import type { SectionProps } from '../SettingsWindow';
import { useStatuses } from '../data';
import { Callout, LoadError, RowsSkeleton, SectionPage, SettingsCard, spring } from '../components/kit';
import { AccountCard } from '../components/AccountCard';
import { AccountWizard } from '../components/AccountWizard';

export function AccountsSection({ params }: SectionProps) {
  const accounts = useAccounts();
  const folders = useFolders();
  const statuses = useStatuses();
  const [expanded, setExpanded] = useState<string | null>(null);
  const [wizardOpen, setWizardOpen] = useState(false);
  const cardRefs = useRef(new Map<string, HTMLDivElement>());

  // Deep links: { add: '1' } opens the wizard, { accountId } expands and reveals that account.
  useEffect(() => {
    if (params.add === '1') setWizardOpen(true);
    if (params.accountId) {
      setExpanded(params.accountId);
      setTimeout(() => cardRefs.current.get(params.accountId)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 320);
    }
    if (params.add || params.accountId) useSettingsModal.setState({ params: {} });
  }, [params.add, params.accountId]);

  const foldersByAccount = useMemo(() => {
    const map = new Map<string, Folder[]>();
    for (const f of folders.data ?? []) {
      const list = map.get(f.accountId);
      if (list) list.push(f);
      else map.set(f.accountId, [f]);
    }
    return map;
  }, [folders.data]);

  const list = [...(accounts.data ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);

  return (
    <SectionPage
      id="accounts"
      actions={
        list.length > 0 && (
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setWizardOpen(true)}>
            Add account
          </Button>
        )
      }
    >
      {accounts.isLoading ? (
        <RowsSkeleton rows={2} />
      ) : accounts.error ? (
        <LoadError error={accounts.error} onRetry={() => accounts.refetch()} what="your accounts" />
      ) : list.length === 0 ? (
        <SettingsCard>
          <EmptyState
            icon={<MailPlus />}
            title="Link your first email account"
            description="Gmail, Outlook, iCloud, Yahoo or any IMAP/SMTP mailbox. Everything syncs into one unified inbox."
            action={
              <Button variant="primary" size="lg" icon={<Plus className="size-4" />} onClick={() => setWizardOpen(true)}>
                Add account
              </Button>
            }
            className="py-14"
          />
        </SettingsCard>
      ) : (
        <div className="flex flex-col gap-3">
          <AnimatePresence initial={false}>
            {list.map((account, i) => (
              <motion.div key={account.id} layout="position" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0, transition: { ...spring, delay: Math.min(i, 6) * 0.03 } }} exit={{ opacity: 0, height: 0 }}>
                <AccountCard
                  ref={(el) => {
                    if (el) cardRefs.current.set(account.id, el);
                    else cardRefs.current.delete(account.id);
                  }}
                  account={account}
                  status={statuses.data?.find((s) => s.accountId === account.id)}
                  folders={foldersByAccount.get(account.id) ?? []}
                  foldersLoading={folders.isLoading}
                  expanded={expanded === account.id}
                  onToggle={() => setExpanded((cur) => (cur === account.id ? null : account.id))}
                />
              </motion.div>
            ))}
          </AnimatePresence>
          <p className="px-1 text-xs text-fg-3">Click an account to edit it, check its servers or browse its folder structure. The switch pauses syncing.</p>
        </div>
      )}

      <Callout icon={<Lock />} title="Your credentials stay on this server">
        Sign in with Google or Microsoft and AuraMail never sees a password at all — it keeps an access token instead. Passwords for other mailboxes are encrypted with AES-256-GCM and are never sent back to
        the browser.
      </Callout>

      <AccountWizard open={wizardOpen} onClose={() => setWizardOpen(false)} />
    </SectionPage>
  );
}
