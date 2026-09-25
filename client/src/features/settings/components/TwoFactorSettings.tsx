import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, ShieldCheck, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button, Field, Input, Modal, Skeleton } from '@/components/ui';
import { errorMessage, get, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { TwoFactorEnrolment } from '@/features/auth/TwoFactorEnrolment';
import { SettingsCard, SettingsGroup } from './kit';

interface Factor {
  id: string;
  kind: 'passkey' | 'totp';
  label: string;
  createdAt: number;
  lastUsedAt: number | null;
}

interface FactorsState {
  factors: Factor[];
  recoveryCodes: number;
  required: boolean;
  passkeysAvailable: boolean;
}

/**
 * Two-factor authentication in Settings.
 *
 * Removing a factor and regenerating recovery codes both ask for the password, so an unlocked screen someone
 * walked away from cannot be used to quietly strip an account's protection.
 */
export function TwoFactorSettings() {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState<{ what: 'remove' | 'codes'; id?: string } | null>(null);
  const [password, setPassword] = useState('');
  const [newCodes, setNewCodes] = useState<string[] | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: qk.twoFactor,
    queryFn: () => get<FactorsState>('/auth/2fa/factors'),
    staleTime: 30_000,
  });

  const act = useMutation({
    mutationFn: async (req: { what: 'remove' | 'codes'; id?: string; password: string }) =>
      req.what === 'remove'
        ? post<FactorsState>(`/auth/2fa/factors/${req.id}/remove`, { password: req.password })
        : post<{ codes: string[] }>('/auth/2fa/recovery-codes', { password: req.password }),
    onSuccess: (result, req) => {
      setConfirm(null);
      setPassword('');
      void qc.invalidateQueries({ queryKey: qk.twoFactor });
      if (req.what === 'codes' && 'codes' in result) setNewCodes(result.codes);
      else toast.success('Sign-in method removed');
    },
    onError: (err) => toast.error('Couldn’t do that', { description: errorMessage(err) }),
  });

  if (isLoading || !data) {
    return (
      <SettingsGroup title="Two-factor authentication">
        <SettingsCard>
          <div className="flex flex-col gap-2 px-4 py-3.5">
            <Skeleton className="h-4 w-56" />
            <Skeleton className="h-4 w-72" />
          </div>
        </SettingsCard>
      </SettingsGroup>
    );
  }

  return (
    <SettingsGroup
      title="Two-factor authentication"
      description="A second way to prove it's you, so a stolen password isn't enough to read your mail."
    >
      <SettingsCard>
        <div className="flex flex-col gap-3 px-4 py-3.5">
          {data.factors.length === 0 ? (
            <p className="text-[0.8125rem] leading-relaxed text-fg-2">
              Nothing set up yet. Your password is the only thing protecting this mailbox.
            </p>
          ) : (
            <ul className="flex flex-col gap-1.5">
              {data.factors.map((f) => (
                <li key={f.id} className="flex items-center gap-3 rounded-[10px] bg-fill px-3 py-2">
                  {f.kind === 'passkey' ? <ShieldCheck className="size-4 shrink-0 text-accent-text" /> : <KeyRound className="size-4 shrink-0 text-accent-text" />}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[0.8125rem] font-medium text-fg">{f.label}</span>
                    <span className="block text-xs text-fg-3">
                      {f.kind === 'passkey' ? 'Passkey' : 'Authenticator app'} · added {new Date(f.createdAt).toLocaleDateString()}
                      {f.lastUsedAt ? ` · last used ${new Date(f.lastUsedAt).toLocaleDateString()}` : ''}
                    </span>
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${f.label}`}
                    className="shrink-0 rounded p-1 text-fg-3 hover:bg-fill-hover hover:text-danger"
                    onClick={() => setConfirm({ what: 'remove', id: f.id })}
                  >
                    <Trash2 className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant={data.factors.length ? 'secondary' : 'primary'} onClick={() => setAdding(true)}>
              Add a sign-in method
            </Button>
            {data.factors.length > 0 && (
              <Button size="sm" variant="ghost" onClick={() => setConfirm({ what: 'codes' })}>
                New recovery codes
              </Button>
            )}
            {data.recoveryCodes > 0 && <span className="text-xs text-fg-3">{data.recoveryCodes} recovery codes left</span>}
          </div>

          {data.required && data.factors.length === 0 && (
            <p className="rounded-[10px] bg-warning/10 px-3 py-2 text-[0.8125rem] text-fg-2">
              This account requires a second method. You'll be asked to set one up at your next sign-in.
            </p>
          )}
          {!data.passkeysAvailable && (
            <p className="text-xs text-fg-3">Passkeys need AuraMail to be served over HTTPS. An authenticator app works either way.</p>
          )}
        </div>
      </SettingsCard>

      <Modal open={adding} onClose={() => setAdding(false)} title="Add a sign-in method" description="A passkey is quickest; an authenticator app works on any device.">
        <div className="px-7 py-5">
          <TwoFactorEnrolment
            inSettings
            onDone={() => {
              setAdding(false);
              void qc.invalidateQueries({ queryKey: qk.twoFactor });
            }}
          />
        </div>
      </Modal>

      <Modal
        open={!!confirm}
        onClose={() => {
          setConfirm(null);
          setPassword('');
        }}
        title={confirm?.what === 'codes' ? 'New recovery codes' : 'Remove this sign-in method'}
        description={
          confirm?.what === 'codes'
            ? 'Your current codes stop working straight away.'
            : 'Your account will still require a second method — you’ll be asked to set a new one up.'
        }
      >
        <div className="flex flex-col gap-4 px-7 py-5">
          <Field label="Confirm your password" htmlFor="mfa-confirm-password">
            <Input
              id="mfa-confirm-password"
              type="password"
              autoComplete="current-password"
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && password && confirm) act.mutate({ ...confirm, password });
              }}
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => {
                setConfirm(null);
                setPassword('');
              }}
            >
              Cancel
            </Button>
            <Button
              variant={confirm?.what === 'remove' ? 'danger' : 'primary'}
              loading={act.isPending}
              disabled={!password}
              onClick={() => confirm && act.mutate({ ...confirm, password })}
            >
              {confirm?.what === 'codes' ? 'Generate' : 'Remove'}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={!!newCodes} onClose={() => setNewCodes(null)} title="Your new recovery codes" description="Shown once. Each one works a single time.">
        <div className="flex flex-col gap-4 px-7 py-5">
          <ul className="grid grid-cols-2 gap-1.5 rounded-[12px] bg-fill p-3 font-mono text-[0.8125rem] text-fg">
            {(newCodes ?? []).map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                void navigator.clipboard.writeText((newCodes ?? []).join('\n'));
                toast.success('Copied');
              }}
            >
              Copy
            </Button>
            <Button variant="primary" onClick={() => setNewCodes(null)}>
              Done
            </Button>
          </div>
        </div>
      </Modal>
    </SettingsGroup>
  );
}
