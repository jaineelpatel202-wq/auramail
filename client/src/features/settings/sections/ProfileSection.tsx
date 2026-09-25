import { useId, useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { KeyRound, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import type { AuthState, ChangePasswordRequest, User } from '@shared/types';
import { Avatar, Badge, Button, Field } from '@/components/ui';
import { errorMessage, patch, post } from '@/lib/api';
import { useCurrentUser } from '@/lib/hooks';
import { qk } from '@/lib/queryKeys';
import { cn, formatFullDate, timeAgo } from '@/lib/utils';
import type { SectionProps } from '../SettingsWindow';
import { AutosaveInput, PasswordInput, SectionPage, SettingRow, SettingsCard, SettingsGroup } from '../components/kit';
import { TwoFactorSettings } from '../components/TwoFactorSettings';
import { trackSave } from '../components/saveStatus';

export function passwordStrength(pw: string): { score: 0 | 1 | 2 | 3 | 4; label: string; problem: string | null } {
  if (!pw) return { score: 0, label: '', problem: null };
  const problem = pw.length < 8 ? 'Use at least 8 characters' : !/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw) ? 'Mix letters and numbers' : null;
  let score = 0;
  if (pw.length >= 8) score++;
  if (/[A-Za-z]/.test(pw) && /[0-9]/.test(pw)) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (pw.length >= 12 || /[^A-Za-z0-9]/.test(pw)) score++;
  if (problem) score = Math.min(score, 1);
  const label = ['Too weak', 'Weak', 'Fair', 'Good', 'Strong'][score];
  return { score: score as 0 | 1 | 2 | 3 | 4, label, problem };
}

export function StrengthMeter({ password }: { password: string }) {
  const s = passwordStrength(password);
  if (!password) return <p className="text-xs text-fg-3">At least 8 characters with letters and numbers.</p>;
  const color = s.score <= 1 ? 'bg-danger' : s.score === 2 ? 'bg-warning' : 'bg-success';
  return (
    <div className="flex items-center gap-3" aria-live="polite">
      <div className="flex flex-1 gap-1">
        {[1, 2, 3, 4].map((i) => (
          <span key={i} className={cn('h-1 flex-1 rounded-full transition-colors duration-300', i <= Math.max(1, s.score) ? color : 'bg-fill-active')} />
        ))}
      </div>
      <span className={cn('text-xs font-medium', s.score <= 1 ? 'text-danger' : s.score === 2 ? 'text-warning' : 'text-success')}>{s.problem ?? s.label}</span>
    </div>
  );
}

export function ProfileSection(_: SectionProps) {
  const user = useCurrentUser();
  const qc = useQueryClient();
  const nameId = useId();

  const saveName = (name: string) => {
    if (!name.trim()) return;
    trackSave(patch<{ user: User }>('/auth/profile', { name: name.trim() }))
      .then(({ user: next }) => qc.setQueryData<AuthState>(qk.auth, (prev) => (prev ? { ...prev, user: next } : prev)))
      .catch((err) => toast.error('Couldn’t update your name', { description: errorMessage(err) }));
  };

  if (!user) return <SectionPage id="profile">{null}</SectionPage>;

  return (
    <SectionPage id="profile">
      <SettingsCard className="flex flex-col items-center gap-3 px-6 py-7 text-center sm:flex-row sm:text-left">
        <Avatar name={user.name} email={user.email} size={72} className="shadow-[0_10px_24px_-10px_rgba(0,0,0,0.35)]" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-center gap-2 sm:justify-start">
            <h3 className="truncate text-xl font-semibold tracking-[-0.015em] text-fg">{user.name}</h3>
            <Badge tone={user.role === 'admin' ? 'accent' : 'neutral'} icon={user.role === 'admin' ? <ShieldCheck /> : undefined}>
              {user.role === 'admin' ? 'Administrator' : 'User'}
            </Badge>
          </div>
          <p className="truncate text-sm text-fg-2">{user.email}</p>
          <p className="mt-1 text-xs text-fg-3">
            Member since {formatFullDate(user.createdAt).replace(/ at .*/, '')}
            {user.lastLoginAt ? ` · Last sign-in ${timeAgo(user.lastLoginAt)}` : ''}
          </p>
        </div>
      </SettingsCard>

      <SettingsGroup title="Personal information">
        <SettingsCard>
          <SettingRow
            label="Name"
            htmlFor={nameId}
            description="Shown in the app and to other users on this server."
            control={<AutosaveInput id={nameId} className="w-64" value={user.name} onSave={saveName} autoComplete="name" validate={(v) => (v.trim() ? null : 'Name can’t be empty')} />}
          />
          <SettingRow
            label="Sign-in email"
            description={user.role === 'admin' ? 'To change it, edit your user under Users.' : 'Ask an administrator if this needs to change.'}
            control={<span className="text-sm font-medium text-fg select-all">{user.email}</span>}
          />
          <SettingRow
            label="Role"
            description={user.role === 'admin' ? 'You can create users and configure server-wide integrations.' : 'Standard access to your own mail and settings.'}
            control={<Badge tone={user.role === 'admin' ? 'accent' : 'neutral'}>{user.role === 'admin' ? 'Administrator' : 'User'}</Badge>}
          />
        </SettingsCard>
      </SettingsGroup>

      <ChangePasswordCard email={user.email} />

      <TwoFactorSettings />
    </SectionPage>
  );
}

function ChangePasswordCard({ email }: { email: string }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = { current: useId(), next: useId(), confirm: useId() };
  const strength = passwordStrength(next);
  const mismatch = confirm.length > 0 && confirm !== next;
  const canSubmit = current.length > 0 && next.length > 0 && !strength.problem && confirm === next && !busy;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError(null);
    try {
      const body: ChangePasswordRequest = { currentPassword: current, newPassword: next };
      await post('/auth/change-password', body);
      setCurrent('');
      setNext('');
      setConfirm('');
      toast.success('Password changed', { description: 'Use your new password the next time you sign in.' });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsGroup title="Password" description="Choose a unique password you don’t use anywhere else.">
      <SettingsCard>
        <form onSubmit={submit} className="flex flex-col gap-5 px-5 py-5">
          <input type="email" name="username" autoComplete="username" className="hidden" readOnly value={email} aria-hidden tabIndex={-1} />
          <Field label="Current password" htmlFor={ids.current}>
            <PasswordInput id={ids.current} value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" className="sm:max-w-sm" />
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="New password" htmlFor={ids.next}>
              <PasswordInput id={ids.next} value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
              <StrengthMeter password={next} />
            </Field>
            <Field label="Confirm new password" htmlFor={ids.confirm} error={mismatch ? 'Passwords don’t match' : undefined}>
              <PasswordInput id={ids.confirm} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" aria-invalid={mismatch} />
            </Field>
          </div>
          {error && <p className="text-[0.8125rem] font-medium text-danger">{error}</p>}
          <div className="flex justify-end">
            <Button type="submit" variant="primary" icon={<KeyRound className="size-4" />} loading={busy} disabled={!canSubmit}>
              Change password
            </Button>
          </div>
        </form>
      </SettingsCard>
    </SettingsGroup>
  );
}
