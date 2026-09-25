import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { startAuthentication } from '@simplewebauthn/browser';
import type { AuthState, User } from '@shared/types';
import { Button, Field, Input } from '@/components/ui';
import { errorMessage, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { AuthLayout } from './AuthLayout';

export interface MfaChallenge {
  required: true;
  /** No factor is set up yet, but one is required — enrol before going any further. */
  enrol: boolean;
  methods: ('passkey' | 'totp')[];
  recoveryCodes: number;
  passkeysAvailable: boolean;
}

/**
 * The second step of signing in.
 *
 * Until this succeeds the session exists but carries no identity: `loadSession` gives it no `req.user`, so every
 * route in the app treats it as a stranger. Getting this wrong is worse than getting the password wrong, so the
 * failure states say what to do rather than just refusing.
 */
export function TwoFactorChallenge({ challenge, onCancel }: { challenge: MfaChallenge; onCancel: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'code' | 'passkey' | null>(null);

  const signedIn = (user: User) => {
    qc.setQueryData<AuthState>(qk.auth, { setupRequired: false, user });
    navigate('/mail', { replace: true });
  };

  const withCode = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy('code');
    try {
      const { user } = await post<{ user: User; recoveryCodesLeft?: number }>('/auth/2fa/verify', { code });
      signedIn(user);
    } catch (err) {
      setError(errorMessage(err));
      setCode('');
    } finally {
      setBusy(null);
    }
  };

  const withPasskey = async () => {
    setError(null);
    setBusy('passkey');
    try {
      const options = await post<Parameters<typeof startAuthentication>[0]['optionsJSON']>('/auth/2fa/passkey/options', {});
      const answer = await startAuthentication({ optionsJSON: options });
      const { user } = await post<{ user: User }>('/auth/2fa/passkey/verify', answer);
      signedIn(user);
    } catch (err) {
      // A cancelled prompt is not a failure worth shouting about.
      const message = errorMessage(err);
      setError(/NotAllowed|abort/i.test(message) ? null : message);
    } finally {
      setBusy(null);
    }
  };

  const hasPasskey = challenge.methods.includes('passkey') && challenge.passkeysAvailable;
  const hasTotp = challenge.methods.includes('totp');

  return (
    <AuthLayout title="One more step" subtitle="Confirm it's you before your mail is unlocked.">
      <div className="flex flex-col gap-4">
        {hasPasskey && (
          <Button variant="primary" size="lg" loading={busy === 'passkey'} onClick={withPasskey} iconRight={<ShieldCheck className="size-4" />}>
            Use a passkey
          </Button>
        )}

        {hasPasskey && hasTotp && (
          <div className="flex items-center gap-3 text-xs text-fg-3">
            <span className="h-px flex-1 bg-separator" /> or <span className="h-px flex-1 bg-separator" />
          </div>
        )}

        {(hasTotp || challenge.recoveryCodes > 0) && (
          <form onSubmit={withCode} className="flex flex-col gap-4">
            <Field
              label={hasTotp ? 'Code from your authenticator app' : 'Recovery code'}
              htmlFor="mfa-code"
              error={error}
              hint={hasTotp && challenge.recoveryCodes > 0 ? 'A recovery code works here too.' : undefined}
            >
              <Input
                id="mfa-code"
                autoFocus
                required
                inputMode={hasTotp ? 'numeric' : 'text'}
                autoComplete="one-time-code"
                leftIcon={<KeyRound />}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder={hasTotp ? '123456' : 'XXXXX-XXXXX'}
              />
            </Field>
            <Button type="submit" variant={hasPasskey ? 'secondary' : 'primary'} size="lg" loading={busy === 'code'} disabled={!code.trim()}>
              Confirm
            </Button>
          </form>
        )}

        {!hasPasskey && !hasTotp && challenge.recoveryCodes === 0 && (
          <p className="rounded-[12px] bg-fill px-4 py-3 text-[0.8125rem] leading-relaxed text-fg-2">
            This account needs a second sign-in method and has none set up. Ask your AuraMail administrator to reset it for you.
          </p>
        )}

        <button type="button" onClick={onCancel} className="text-center text-xs font-medium text-fg-3 hover:text-fg">
          Sign in as someone else
        </button>
      </div>
    </AuthLayout>
  );
}
