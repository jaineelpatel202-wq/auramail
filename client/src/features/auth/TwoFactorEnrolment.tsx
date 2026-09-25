import { useState } from 'react';
import { ClipboardCopy, KeyRound, ShieldCheck } from 'lucide-react';
import { startRegistration } from '@simplewebauthn/browser';
import { toast } from 'sonner';
import type { User } from '@shared/types';
import { Button, Field, Input } from '@/components/ui';
import { errorMessage, post } from '@/lib/api';
import { AuthLayout } from './AuthLayout';

interface Factor {
  id: string;
  kind: 'passkey' | 'totp';
  label: string;
}

/**
 * Setting up a second factor, either during a forced first sign-in or from Settings.
 *
 * Recovery codes are shown exactly once, at the end. That is the whole safety net for someone who loses their
 * phone, so the screen refuses to move on until they say they have written them down — a dialog nobody reads is
 * how people end up locked out of their own mail.
 */
export function TwoFactorEnrolment({ onDone, inSettings = false }: { onDone?: (user: User) => void; inSettings?: boolean }) {
  const [stage, setStage] = useState<'choose' | 'totp' | 'codes'>('choose');
  const [secret, setSecret] = useState('');
  const [qr, setQr] = useState<string | null>(null);
  const [uri, setUri] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [codes, setCodes] = useState<string[]>([]);
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);

  const finish = (result: { recoveryCodes?: string[]; user?: User }) => {
    if (result.user) setUser(result.user);
    if (result.recoveryCodes?.length) {
      setCodes(result.recoveryCodes);
      setStage('codes');
      return;
    }
    // Not the first factor, so there are no new recovery codes to hand over.
    if (result.user && onDone) onDone(result.user);
    else toast.success('Sign-in method added');
  };

  const addPasskey = async () => {
    setError(null);
    setBusy('passkey');
    try {
      const options = await post<Parameters<typeof startRegistration>[0]['optionsJSON']>('/auth/2fa/enrol/passkey/options', {});
      const answer = await startRegistration({ optionsJSON: options });
      const result = await post<{ factor: Factor; recoveryCodes?: string[]; user?: User }>('/auth/2fa/enrol/passkey', { name: name.trim(), response: answer });
      finish(result);
    } catch (err) {
      const message = errorMessage(err);
      setError(/NotAllowed|abort/i.test(message) ? null : message);
    } finally {
      setBusy(null);
    }
  };

  const startTotp = async () => {
    setError(null);
    setBusy('totp');
    try {
      const r = await post<{ secret: string; uri: string; qr?: string }>('/auth/2fa/enrol/totp/start', {});
      setSecret(r.secret);
      setUri(r.uri);
      setQr(r.qr ?? null);
      setStage('totp');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const confirmTotp = async () => {
    setError(null);
    setBusy('confirm');
    try {
      const result = await post<{ factor: Factor; recoveryCodes?: string[]; user?: User }>('/auth/2fa/enrol/totp', { secret, code, name: name.trim() });
      finish(result);
    } catch (err) {
      setError(errorMessage(err));
      setCode('');
    } finally {
      setBusy(null);
    }
  };

  const body = (
    <div className="flex flex-col gap-4">
      {stage === 'choose' && (
        <>
          <Button variant="primary" size="lg" loading={busy === 'passkey'} onClick={addPasskey} iconRight={<ShieldCheck className="size-4" />}>
            Set up a passkey
          </Button>
          <p className="-mt-1 text-center text-xs text-fg-3">Touch ID, Windows Hello, or your phone. Nothing to type and nothing to lose.</p>
          <div className="flex items-center gap-3 text-xs text-fg-3">
            <span className="h-px flex-1 bg-separator" /> or <span className="h-px flex-1 bg-separator" />
          </div>
          <Button variant="secondary" size="lg" loading={busy === 'totp'} onClick={startTotp} iconRight={<KeyRound className="size-4" />}>
            Use an authenticator app
          </Button>
          {error && <p className="text-center text-[0.8125rem] text-danger">{error}</p>}
        </>
      )}

      {stage === 'totp' && (
        <>
          {qr && <img src={qr} alt="Scan this with your authenticator app" className="mx-auto rounded-[12px] bg-white p-2" width={200} height={200} />}
          <div className="rounded-[12px] bg-fill px-3 py-2">
            <p className="text-[0.6875rem] font-semibold tracking-wide text-fg-3 uppercase">Or enter this key by hand</p>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate font-mono text-[0.8125rem] text-fg">{secret}</code>
              <button
                type="button"
                className="shrink-0 text-fg-3 hover:text-fg"
                aria-label="Copy the setup key"
                onClick={() => {
                  void navigator.clipboard.writeText(uri || secret);
                  toast.success('Copied');
                }}
              >
                <ClipboardCopy className="size-4" />
              </button>
            </div>
          </div>
          <Field label="Code from the app" htmlFor="enrol-code" error={error} hint="Six digits. If it doesn't work, wait for the next one.">
            <Input id="enrol-code" autoFocus inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" />
          </Field>
          <Field label="What is this device called?" htmlFor="enrol-name">
            <Input id="enrol-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="My phone" />
          </Field>
          <Button variant="primary" size="lg" loading={busy === 'confirm'} disabled={code.trim().length < 6} onClick={confirmTotp}>
            Confirm
          </Button>
          <button type="button" onClick={() => setStage('choose')} className="text-center text-xs font-medium text-fg-3 hover:text-fg">
            Back
          </button>
        </>
      )}

      {stage === 'codes' && (
        <>
          <p className="text-[0.8125rem] leading-relaxed text-fg-2">
            These are the only way back in if you lose your phone. Each one works once. Keep them somewhere other than the device you just set up.
          </p>
          <ul className="grid grid-cols-2 gap-1.5 rounded-[12px] bg-fill p-3 font-mono text-[0.8125rem] text-fg">
            {codes.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              className="flex-1"
              icon={<ClipboardCopy className="size-4" />}
              onClick={() => {
                void navigator.clipboard.writeText(codes.join('\n'));
                toast.success('Recovery codes copied');
              }}
            >
              Copy
            </Button>
            <Button
              variant="secondary"
              className="flex-1"
              onClick={() => {
                const blob = new Blob([`AuraMail recovery codes\n\n${codes.join('\n')}\n`], { type: 'text/plain' });
                const a = document.createElement('a');
                a.href = URL.createObjectURL(blob);
                a.download = 'auramail-recovery-codes.txt';
                a.click();
                URL.revokeObjectURL(a.href);
              }}
            >
              Download
            </Button>
          </div>
          <label className="flex items-start gap-2 text-[0.8125rem] text-fg-2">
            <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} className="mt-0.5" />
            I have saved these somewhere safe.
          </label>
          <Button
            variant="primary"
            size="lg"
            disabled={!acknowledged}
            onClick={() => {
              if (user && onDone) onDone(user);
              else toast.success('Two-factor authentication is on');
            }}
          >
            Done
          </Button>
        </>
      )}
    </div>
  );

  if (inSettings) return body;
  return (
    <AuthLayout
      title={stage === 'codes' ? 'Save your recovery codes' : 'Protect your mailbox'}
      subtitle={stage === 'codes' ? 'Shown once, and never again.' : 'Your administrator requires a second way to prove it is you.'}
    >
      {body}
    </AuthLayout>
  );
}
