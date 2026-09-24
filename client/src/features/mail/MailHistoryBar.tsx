import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CloudDownload } from 'lucide-react';
import { toast } from 'sonner';
import type { Account, AccountStatus } from '@shared/types';
import { Button, Spinner } from '@/components/ui';
import { errorMessage, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { useAccountStatuses } from './mailApi';

/** Plain-English name for a sync window, so the bar reads like a sentence. */
function windowName(days: number): string {
  if (days === 7) return 'week';
  if (days === 30) return '30 days';
  if (days === 90) return '3 months';
  if (days === 180) return '6 months';
  if (days === 365) return 'year';
  if (days === 1825) return '5 years';
  return `${days.toLocaleString()} days`;
}

/**
 * A permanent line under the message list saying how much of the mailbox is actually here — and a way to fetch the
 * rest. AuraMail downloads a window of mail by default, so without this the older half of an account is simply
 * missing with nothing on screen to explain it.
 *
 * It hides itself only when there is genuinely nothing left to fetch: every account in view set to all mail, and
 * every folder already walked back to the beginning.
 */
export function MailHistoryBar({ accountId, accountsById }: { accountId: string | null; accountsById: Map<string, Account> }) {
  const { data: statuses } = useAccountStatuses();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);

  const accounts = [...accountsById.values()].filter((a) => a.syncEnabled && (!accountId || a.id === accountId));
  if (!accounts.length) return null;

  const byId = new Map((statuses ?? []).map((s) => [s.accountId, s]));
  const mine = accounts.map((a) => byId.get(a.id)).filter((s): s is AccountStatus => !!s);
  const pending = mine.reduce((n, s) => n + s.sync.historyPending, 0);
  const downloading = mine.some((s) => s.sync.historyRunning || (s.sync.inProgress && s.sync.historyPending > 0));
  const stored = mine.reduce((n, s) => n + s.sync.messagesStored, 0);
  const limited = accounts.filter((a) => a.syncDays > 0);

  // Everything is here and set to stay that way.
  if (!pending && !limited.length) return null;

  // Accounts already set to all mail only need a nudge; the rest need their window opened up first.
  const loadAll = limited.length > 0;
  const run = async () => {
    setBusy(true);
    try {
      await Promise.all(accounts.map((a) => post(loadAll ? `/accounts/${a.id}/history` : `/accounts/${a.id}/sync`, loadAll ? { days: 0 } : undefined)));
      await Promise.all([qc.invalidateQueries({ queryKey: qk.accounts }), qc.invalidateQueries({ queryKey: qk.status })]);
      toast.success(loadAll ? 'Downloading all your mail' : 'Picking up where the download stopped', {
        description: 'It carries on in the background, and new mail still arrives first.',
      });
    } catch (err) {
      toast.error('Couldn’t start the download', { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  const message = downloading
    ? `Downloading older mail… ${stored.toLocaleString()} message${stored === 1 ? '' : 's'} so far`
    : pending
      ? 'Older mail hasn’t finished downloading.'
      : limited.length === 1
        ? `Only mail from the last ${windowName(limited[0].syncDays)} is downloaded.`
        : 'Only recent mail is downloaded.';

  return (
    <div className="flex shrink-0 items-center gap-2 px-4 py-1.5 text-xs text-fg-2 hairline-t">
      {downloading ? <Spinner size={13} /> : <CloudDownload className="size-3.5 shrink-0 text-fg-3" />}
      <span className="min-w-0 flex-1 truncate" aria-live="polite">
        {message}
      </span>
      {(loadAll || !downloading) && (
        <Button size="xs" variant="ghost" loading={busy} onClick={run} className="shrink-0 text-accent-text">
          {loadAll ? 'Load all mail' : 'Resume'}
        </Button>
      )}
    </div>
  );
}
