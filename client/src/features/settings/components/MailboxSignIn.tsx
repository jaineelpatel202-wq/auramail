import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { RefreshCw } from 'lucide-react';
import { toast } from 'sonner';
import type { Account } from '@shared/types';
import { Button } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { signInToMailbox, type MailboxProvider } from '@/lib/mailboxSignIn';
import { ProviderLogo } from './accountUi';

const LABEL: Record<MailboxProvider, string> = { google: 'Google', microsoft: 'Microsoft' };

/** "Continue with Google / Microsoft" — links a mailbox without a password (Gmail, Microsoft 365, NHSmail). */
export function MailboxSignInButtons({ onSignedIn }: { onSignedIn: (email: string) => void }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState<MailboxProvider | null>(null);

  const start = async (provider: MailboxProvider) => {
    setBusy(provider);
    try {
      const result = await signInToMailbox(provider);
      if (result.status === 'error') {
        toast.error(`Couldn’t sign in to ${LABEL[provider]}`, { description: result.message });
        return;
      }
      await qc.refetchQueries({ queryKey: qk.accounts });
      toast.success(result.status === 'reconnected' ? `${result.email ?? 'Mailbox'} reconnected` : `${result.email ?? 'Mailbox'} added`);
      if (result.email) onSignedIn(result.email);
    } catch (err) {
      toast.error(`Couldn’t sign in to ${LABEL[provider]}`, { description: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="grid gap-2.5 sm:grid-cols-2">
      {(['google', 'microsoft'] as const).map((provider) => (
        <Button
          key={provider}
          variant="secondary"
          size="lg"
          className="justify-center"
          loading={busy === provider}
          disabled={!!busy}
          icon={<ProviderLogo provider={provider === 'google' ? 'gmail' : 'outlook'} name={LABEL[provider]} size={18} />}
          onClick={() => start(provider)}
        >
          Continue with {LABEL[provider]}
        </Button>
      ))}
    </div>
  );
}

/** Shown on a linked mailbox whose Google/Microsoft access was revoked or expired. */
export function ReconnectButton({ account, size = 'sm' }: { account: Account; size?: 'sm' | 'md' }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  if (!account.oauthProvider) return null;

  const reconnect = async () => {
    setBusy(true);
    try {
      const result = await signInToMailbox(account.oauthProvider!, { accountId: account.id });
      if (result.status === 'error') toast.error('Couldn’t reconnect', { description: result.message });
      else toast.success(`${account.email} reconnected`);
      await qc.refetchQueries({ queryKey: qk.accounts });
      qc.invalidateQueries({ queryKey: qk.status });
    } catch (err) {
      toast.error('Couldn’t reconnect', { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button size={size} variant={account.needsReconnect ? 'primary' : 'secondary'} icon={<RefreshCw className="size-3.5" />} loading={busy} onClick={reconnect}>
      {account.needsReconnect ? 'Reconnect' : 'Sign in again'}
    </Button>
  );
}
