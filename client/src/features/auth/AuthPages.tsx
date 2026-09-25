import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { ArrowRight, AtSign, KeyRound, User as UserIcon } from 'lucide-react';
import type { AuthState, User } from '@shared/types';
import { Button, Field, Input } from '@/components/ui';
import { errorMessage, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { useSettingsModal } from '@/lib/stores';
import { AuthLayout } from './AuthLayout';
import { TwoFactorChallenge, type MfaChallenge } from './TwoFactor';
import { TwoFactorEnrolment } from './TwoFactorEnrolment';

export function LoginPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [challenge, setChallenge] = useState<MfaChallenge | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      // The password alone may not be enough: the server answers with a challenge instead of a user.
      const result = await post<{ user?: User; mfa?: MfaChallenge }>('/auth/login', { email, password });
      if (result.mfa) {
        setChallenge(result.mfa);
        setPassword('');
        return;
      }
      qc.setQueryData<AuthState>(qk.auth, { setupRequired: false, user: result.user! });
      navigate('/mail', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  if (challenge) {
    return challenge.enrol ? (
      <TwoFactorEnrolment onDone={(user) => {
        qc.setQueryData<AuthState>(qk.auth, { setupRequired: false, user });
        navigate('/mail', { replace: true });
      }} />
    ) : (
      <TwoFactorChallenge challenge={challenge} onCancel={() => setChallenge(null)} />
    );
  }

  return (
    <AuthLayout title="Welcome back" subtitle="Sign in to your unified, encrypted inbox.">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Email" htmlFor="login-email">
          <Input id="login-email" type="email" autoComplete="username" required autoFocus leftIcon={<AtSign />} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" />
        </Field>
        <Field label="Password" htmlFor="login-password" error={error}>
          <Input id="login-password" type="password" autoComplete="current-password" required leftIcon={<KeyRound />} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={loading} iconRight={<ArrowRight className="size-4" />} className="mt-2">
          Sign in
        </Button>
        <p className="text-center text-xs text-fg-3">Accounts are created by your AuraMail administrator.</p>
      </form>
    </AuthLayout>
  );
}

export function SetupPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const openSettings = useSettingsModal((s) => s.openSettings);
  const [form, setForm] = useState({ name: '', email: '', password: '', confirm: '' });
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (form.password !== form.confirm) return setError('Passwords do not match');
    setLoading(true);
    try {
      const { user } = await post<{ user: User }>('/auth/setup', { name: form.name, email: form.email, password: form.password });
      qc.setQueryData<AuthState>(qk.auth, { setupRequired: false, user });
      navigate('/mail', { replace: true });
      setTimeout(() => openSettings('accounts', { add: '1' }), 400);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthLayout title="Create your admin account" subtitle="First run — this account can add other users and manage everything.">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <Field label="Your name" htmlFor="setup-name">
          <Input id="setup-name" required autoFocus leftIcon={<UserIcon />} value={form.name} onChange={set('name')} placeholder="Jane Appleseed" />
        </Field>
        <Field label="Login email" htmlFor="setup-email" hint="Used only to sign in to AuraMail. You'll link mailboxes next.">
          <Input id="setup-email" type="email" autoComplete="username" required leftIcon={<AtSign />} value={form.email} onChange={set('email')} placeholder="you@company.com" />
        </Field>
        <Field label="Password" htmlFor="setup-password" hint="At least 8 characters with letters and numbers.">
          <Input id="setup-password" type="password" autoComplete="new-password" required leftIcon={<KeyRound />} value={form.password} onChange={set('password')} />
        </Field>
        <Field label="Confirm password" htmlFor="setup-confirm" error={error}>
          <Input id="setup-confirm" type="password" autoComplete="new-password" required leftIcon={<KeyRound />} value={form.confirm} onChange={set('confirm')} />
        </Field>
        <Button type="submit" variant="primary" size="lg" loading={loading} iconRight={<ArrowRight className="size-4" />} className="mt-2">
          Create account
        </Button>
      </form>
    </AuthLayout>
  );
}
