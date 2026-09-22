import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowLeft, Check, ChevronDown, Info, Loader2, Plus } from 'lucide-react';
import type { Account, AccountInput, ConnectionTestResult, ProviderPreset } from '@shared/types';
import { Button, Checkbox, Field, Input, Modal, Select, Skeleton } from '@/components/ui';
import { errorMessage, post } from '@/lib/api';
import { useAccounts } from '@/lib/hooks';
import { qk } from '@/lib/queryKeys';
import { cn, isValidEmail } from '@/lib/utils';
import { usePresets, useStatuses } from '../data';
import { ACCOUNT_COLORS, ColorPicker, ConnectionChecks, EndpointFields, ProviderLogo, SYNC_WINDOWS, describeStatus, type EndpointDraft } from './accountUi';
import { LoadError, PasswordInput } from './kit';
import { MailboxSignInButtons } from './MailboxSignIn';

type Step = 'provider' | 'details' | 'test' | 'done';

const STEPS: { id: Step; label: string }[] = [
  { id: 'provider', label: 'Provider' },
  { id: 'details', label: 'Sign in' },
  { id: 'test', label: 'Verify' },
];

const emptyEndpoint = (port: number, secure: boolean): EndpointDraft => ({ host: '', port, secure, user: '', password: '' });

export function AccountWizard({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [step, setStep] = useState<Step>('provider');
  const [preset, setPreset] = useState<ProviderPreset | null>(null);
  const [created, setCreated] = useState<Account | null>(null);
  const [form, setForm] = useState(() => initialForm());
  const [advanced, setAdvanced] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<ConnectionTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const { data: accounts = [] } = useAccounts();
  const qc = useQueryClient();

  useEffect(() => {
    if (!open) return;
    setStep('provider');
    setPreset(null);
    setCreated(null);
    setForm(initialForm(ACCOUNT_COLORS[accounts.length % ACCOUNT_COLORS.length]));
    setAdvanced(false);
    setResult(null);
    setTestError(null);
    setSaveError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const choosePreset = (p: ProviderPreset) => {
    setPreset(p);
    setForm((f) => ({
      ...f,
      imap: { ...f.imap, host: p.imap.host, port: p.imap.port, secure: p.imap.secure },
      smtp: { ...f.smtp, host: p.smtp.host, port: p.smtp.port, secure: p.smtp.secure },
      hostsTouched: false,
    }));
    setAdvanced(p.id === 'custom' || !p.imap.host);
    setStep('details');
  };

  const payload = (): AccountInput => {
    const user = form.email.trim();
    return {
      email: form.email.trim(),
      displayName: form.displayName.trim() || form.email.trim(),
      color: form.color,
      provider: preset?.id ?? 'custom',
      syncDays: form.syncDays,
      imap: { host: form.imap.host.trim(), port: form.imap.port, secure: form.imap.secure, user: form.imap.user.trim() || user, password: form.password },
      smtp: {
        host: form.smtp.host.trim(),
        port: form.smtp.port,
        secure: form.smtp.secure,
        user: form.smtp.user.trim() || user,
        password: form.separateSmtpPassword && form.smtp.password ? form.smtp.password : form.password,
      },
    };
  };

  const runTest = async () => {
    setStep('test');
    setTesting(true);
    setResult(null);
    setTestError(null);
    setSaveError(null);
    try {
      const p = payload();
      setResult(await post<ConnectionTestResult>('/accounts/test', { imap: p.imap, smtp: p.smtp }));
    } catch (err) {
      setTestError(errorMessage(err));
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const account = await post<Account>('/accounts', payload());
      setCreated(account);
      setStep('done');
      qc.invalidateQueries({ queryKey: qk.accounts });
      qc.invalidateQueries({ queryKey: qk.folders });
      qc.invalidateQueries({ queryKey: qk.status });
    } catch (err) {
      setSaveError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const bothOk = !!result?.imap.ok && !!result?.smtp.ok;
  const stepIndex = STEPS.findIndex((s) => s.id === step);

  return (
    <Modal open={open} onClose={onClose} size="lg" bare className="max-h-[calc(100vh-3rem)]">
      <div className="flex max-h-[calc(100vh-3rem)] min-h-[520px] flex-col">
        <div className="flex items-center justify-between gap-4 px-7 pt-6 pb-4">
          <div className="flex items-center gap-3">
            {(step === 'details' || (step === 'test' && !testing)) && (
              <button
                type="button"
                onClick={() => setStep(step === 'test' ? 'details' : 'provider')}
                className="flex size-8 items-center justify-center rounded-full text-fg-2 transition-colors hover:bg-fill-hover hover:text-fg"
                aria-label="Back"
              >
                <ArrowLeft className="size-[18px]" />
              </button>
            )}
            <div>
              <h2 className="text-lg font-semibold tracking-[-0.015em] text-fg">{step === 'done' ? 'Account added' : 'Add an email account'}</h2>
              <p className="text-[0.8125rem] text-fg-2">
                {step === 'provider' && 'Choose your email provider.'}
                {step === 'details' && (preset ? `Sign in to ${preset.name}.` : 'Sign in.')}
                {step === 'test' && 'Checking that AuraMail can receive and send mail.'}
                {step === 'done' && 'Your mail is on its way.'}
              </p>
            </div>
          </div>
          {step !== 'done' && (
            <ol className="hidden items-center gap-2 sm:flex" aria-label="Progress">
              {STEPS.map((s, i) => (
                <li key={s.id} className="flex items-center gap-2" aria-current={i === stepIndex ? 'step' : undefined}>
                  <span
                    className={cn(
                      'flex size-6 items-center justify-center rounded-full text-[0.6875rem] font-semibold transition-colors',
                      i < stepIndex ? 'bg-accent text-on-accent' : i === stepIndex ? 'bg-accent-soft text-accent-text ring-1 ring-accent' : 'bg-fill-active text-fg-2',
                    )}
                  >
                    {i < stepIndex ? <Check className="size-3.5" strokeWidth={3} /> : i + 1}
                  </span>
                  <span className={cn('text-xs font-medium', i === stepIndex ? 'text-fg' : 'text-fg-3')}>{s.label}</span>
                  {i < STEPS.length - 1 && <span className="h-px w-5 bg-separator" />}
                </li>
              ))}
            </ol>
          )}
        </div>

        <div className="scroll-area min-h-0 flex-1 px-7 pb-2">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={step}
              initial={{ opacity: 0, x: 14 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              transition={{ type: 'spring', bounce: 0, duration: 0.3 }}
              className="pb-4"
            >
              {step === 'provider' && (
                <ProviderStep
                  onChoose={choosePreset}
                  onSignedIn={async (email) => {
                    const fresh = await qc.fetchQuery<Account[]>({ queryKey: qk.accounts });
                    const linked = fresh.find((a) => a.email.toLowerCase() === email.toLowerCase());
                    if (linked) {
                      setCreated(linked);
                      setStep('done');
                    }
                  }}
                />
              )}
              {step === 'details' && preset && <DetailsStep preset={preset} form={form} setForm={setForm} advanced={advanced} setAdvanced={setAdvanced} onSubmit={runTest} />}
              {step === 'test' && (
                <div className="flex flex-col gap-4 pt-2">
                  <ConnectionChecks running={testing} result={result} error={testError} hosts={{ imap: form.imap.host, smtp: form.smtp.host }} />
                  {!testing && (result || testError) && !bothOk && (
                    <div className="rounded-[12px] border border-separator bg-fill px-4 py-3 text-[0.8125rem] leading-relaxed text-fg-2">
                      <p className="font-semibold text-fg">Things to check</p>
                      <ul className="mt-1 list-disc pl-5">
                        <li>Many providers need an <span className="font-medium text-fg">app password</span> instead of your normal password.</li>
                        <li>Make sure IMAP access is enabled in your mailbox settings.</li>
                        <li>Double-check the server names, ports and security under Advanced settings.</li>
                      </ul>
                    </div>
                  )}
                  {saveError && <p className="text-[0.8125rem] font-medium text-danger">{saveError}</p>}
                </div>
              )}
              {step === 'done' && created && <DoneStep account={created} />}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="flex items-center justify-between gap-3 px-7 py-4 hairline-t">
          {step === 'done' ? (
            <>
              <Button
                variant="ghost"
                icon={<Plus className="size-4" />}
                onClick={() => {
                  setStep('provider');
                  setPreset(null);
                  setCreated(null);
                  setForm(initialForm(ACCOUNT_COLORS[(accounts.length + 1) % ACCOUNT_COLORS.length]));
                  setResult(null);
                }}
              >
                Add another
              </Button>
              <Button variant="primary" onClick={onClose}>
                Done
              </Button>
            </>
          ) : (
            <>
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <div className="flex items-center gap-2">
                {step === 'details' && (
                  <Button variant="primary" onClick={runTest} disabled={!detailsValid(form)}>
                    Continue
                  </Button>
                )}
                {step === 'test' && !testing && (
                  <>
                    {!bothOk && (
                      <>
                        <Button variant="ghost" onClick={save} loading={saving} disabled={saving}>
                          Add anyway
                        </Button>
                        <Button onClick={runTest}>Test again</Button>
                      </>
                    )}
                    {bothOk && (
                      <Button variant="primary" onClick={save} loading={saving}>
                        Add account
                      </Button>
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}

/* ───────── Form state ───────── */

interface WizardForm {
  email: string;
  displayName: string;
  password: string;
  color: string;
  syncDays: number;
  imap: EndpointDraft;
  smtp: EndpointDraft;
  separateSmtpPassword: boolean;
  hostsTouched: boolean;
}

function initialForm(color = ACCOUNT_COLORS[0]): WizardForm {
  return {
    email: '',
    displayName: '',
    password: '',
    color,
    syncDays: 90,
    imap: emptyEndpoint(993, true),
    smtp: emptyEndpoint(465, true),
    separateSmtpPassword: false,
    hostsTouched: false,
  };
}

function detailsValid(f: WizardForm) {
  return isValidEmail(f.email) && f.password.length > 0 && !!f.imap.host.trim() && !!f.smtp.host.trim() && f.imap.port > 0 && f.smtp.port > 0;
}

/* ───────── Step 1: providers ───────── */

function ProviderStep({ onChoose, onSignedIn }: { onChoose: (p: ProviderPreset) => void; onSignedIn: (email: string) => void | Promise<void> }) {
  const { data, isLoading, error, refetch } = usePresets();
  if (error) return <LoadError error={error} onRetry={refetch} what="email providers" />;
  return (
    <div className="flex flex-col gap-5 pt-2">
      <div className="flex flex-col gap-2.5">
        <MailboxSignInButtons onSignedIn={onSignedIn} />
        <p className="text-[0.8125rem] text-fg-2">
          Gmail, Microsoft 365 and NHSmail no longer accept passwords for mail apps — sign in and AuraMail is granted access without ever seeing your password.
        </p>
      </div>
      <div className="flex items-center gap-3">
        <span className="h-px flex-1 bg-separator" />
        <span className="text-[0.75rem] font-medium text-fg-2">or set up with a password</span>
        <span className="h-px flex-1 bg-separator" />
      </div>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {isLoading
        ? Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-[112px] rounded-[16px]" />)
        : data?.map((p, i) => (
            <motion.button
              key={p.id}
              type="button"
              onClick={() => onChoose(p)}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ type: 'spring', bounce: 0, duration: 0.35, delay: i * 0.025 }}
              whileHover={{ y: -2 }}
              whileTap={{ scale: 0.97 }}
              className="flex h-[112px] flex-col items-center justify-center gap-2.5 rounded-[16px] border border-separator bg-fill px-3 text-center transition-[background,box-shadow] hover:bg-fill-hover hover:shadow-[0_10px_24px_-14px_rgba(15,23,42,0.35)]"
            >
              <ProviderLogo provider={p.id} name={p.name} size={40} />
              <span className="line-clamp-2 text-[0.8125rem] leading-tight font-medium text-fg">{p.name}</span>
            </motion.button>
          ))}
    </div>
    </div>
  );
}

/* ───────── Step 2: details ───────── */

function DetailsStep({
  preset,
  form,
  setForm,
  advanced,
  setAdvanced,
  onSubmit,
}: {
  preset: ProviderPreset;
  form: WizardForm;
  setForm: React.Dispatch<React.SetStateAction<WizardForm>>;
  advanced: boolean;
  setAdvanced: (v: boolean) => void;
  onSubmit: () => void;
}) {
  const ids = { email: useId(), name: useId(), pw: useId(), days: useId() };
  const isCustom = preset.id === 'custom' || !preset.imap.host;
  const userTouched = useRef({ imap: false, smtp: false });

  const setEmail = (email: string) =>
    setForm((f) => {
      const next = { ...f, email };
      const domain = email.split('@')[1]?.trim().toLowerCase();
      if (!userTouched.current.imap) next.imap = { ...next.imap, user: email.trim() };
      if (!userTouched.current.smtp) next.smtp = { ...next.smtp, user: email.trim() };
      if (isCustom && !f.hostsTouched && domain && domain.includes('.')) {
        next.imap = { ...next.imap, host: `imap.${domain}` };
        next.smtp = { ...next.smtp, host: `smtp.${domain}` };
      }
      return next;
    });

  const emailInvalid = form.email.length > 3 && form.email.includes('@') && !isValidEmail(form.email);

  return (
    <form
      className="flex flex-col gap-5 pt-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (detailsValid(form)) onSubmit();
      }}
    >
      {preset.note && (
        <div className="flex gap-3 rounded-[12px] border border-separator bg-fill px-4 py-3">
          <Info className="mt-0.5 size-4 shrink-0 text-info" />
          <p className="text-[0.8125rem] leading-relaxed text-fg-2">{preset.note}</p>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Email address" htmlFor={ids.email} error={emailInvalid ? 'That doesn’t look like an email address' : undefined}>
          <Input id={ids.email} type="email" autoFocus value={form.email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="Display name" htmlFor={ids.name} hint="Shown to people you email.">
          <Input id={ids.name} value={form.displayName} onChange={(e) => setForm((f) => ({ ...f, displayName: e.target.value }))} placeholder="Alex Morgan" />
        </Field>
        <Field label={preset.note?.toLowerCase().includes('app') ? 'App password' : 'Password'} htmlFor={ids.pw} className="sm:col-span-2" hint="Stored encrypted on this server and never shown again.">
          <PasswordInput id={ids.pw} value={form.password} onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))} autoComplete="new-password" />
        </Field>
      </div>

      <div className="flex flex-col gap-4 rounded-[14px] border border-separator bg-fill px-4 py-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex flex-col gap-2">
          <span className="text-[0.8125rem] font-medium text-fg">Color</span>
          <ColorPicker value={form.color} onChange={(color) => setForm((f) => ({ ...f, color }))} />
        </div>
        <Field label="Download mail from" htmlFor={ids.days} className="sm:w-48">
          <Select id={ids.days} value={form.syncDays} onChange={(e) => setForm((f) => ({ ...f, syncDays: Number(e.target.value) }))}>
            {SYNC_WINDOWS.map((w) => (
              <option key={w.value} value={w.value}>
                {w.label}
              </option>
            ))}
          </Select>
        </Field>
      </div>

      <div className="rounded-[14px] border border-separator">
        <button type="button" onClick={() => setAdvanced(!advanced)} aria-expanded={advanced} className="flex w-full items-center justify-between gap-3 rounded-[14px] px-4 py-3 text-left hover:bg-fill-hover">
          <span>
            <span className="block text-sm font-medium text-fg">Advanced settings</span>
            <span className="block text-xs text-fg-2">
              {form.imap.host ? `${form.imap.host}:${form.imap.port} · ${form.smtp.host || '—'}:${form.smtp.port}` : 'Server names, ports and security'}
            </span>
          </span>
          <ChevronDown className={cn('size-4 text-fg-2 transition-transform duration-200', advanced && 'rotate-180')} />
        </button>
        <AnimatePresence initial={false}>
          {advanced && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ type: 'spring', bounce: 0, duration: 0.32 }} className="overflow-hidden">
              <div className="grid gap-6 border-t border-separator px-4 py-4 sm:grid-cols-2">
                <EndpointFields
                  kind="imap"
                  value={form.imap}
                  hidePassword
                  usernamePlaceholder={form.email || 'you@example.com'}
                  onChange={(imap) => {
                    if (imap.user !== form.imap.user) userTouched.current.imap = true;
                    setForm((f) => ({ ...f, imap, hostsTouched: f.hostsTouched || imap.host !== f.imap.host }));
                  }}
                />
                <div className="flex flex-col gap-3.5">
                  <EndpointFields
                    kind="smtp"
                    value={form.smtp}
                    hidePassword
                    usernamePlaceholder={form.email || 'you@example.com'}
                    onChange={(smtp) => {
                      if (smtp.user !== form.smtp.user) userTouched.current.smtp = true;
                      setForm((f) => ({ ...f, smtp, hostsTouched: f.hostsTouched || smtp.host !== f.smtp.host }));
                    }}
                  />
                  <Checkbox checked={form.separateSmtpPassword} onChange={(v) => setForm((f) => ({ ...f, separateSmtpPassword: v }))} label="Use a different password for sending" />
                  {form.separateSmtpPassword && (
                    <PasswordInput value={form.smtp.password} onChange={(e) => setForm((f) => ({ ...f, smtp: { ...f.smtp, password: e.target.value } }))} placeholder="SMTP password" autoComplete="new-password" aria-label="SMTP password" />
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      <button type="submit" className="hidden" aria-hidden tabIndex={-1} />
    </form>
  );
}

/* ───────── Step 4: success ───────── */

function DoneStep({ account }: { account: Account }) {
  const { data: statuses } = useStatuses();
  const status = useMemo(() => statuses?.find((s) => s.accountId === account.id), [statuses, account.id]);
  const view = describeStatus(status, true);
  const progress = status?.sync.progress;
  const pct = progress && progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : null;
  const finished = !!status && !status.sync.inProgress && !!status.sync.lastSyncAt;

  return (
    <div className="flex flex-col items-center gap-5 py-10 text-center">
      <motion.div
        initial={{ scale: 0.4, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', bounce: 0.4, duration: 0.6 }}
        className="flex size-20 items-center justify-center rounded-full text-white shadow-[0_16px_40px_-12px_var(--accent)]"
        style={{ background: `linear-gradient(135deg, ${account.color}, var(--accent))` }}
      >
        <motion.span initial={{ scale: 0.5, rotate: -12, opacity: 0 }} animate={{ scale: 1, rotate: 0, opacity: 1 }} transition={{ type: 'spring', bounce: 0.5, duration: 0.5, delay: 0.12 }}>
          <Check className="size-10" strokeWidth={2.6} />
        </motion.span>
      </motion.div>
      <div>
        <h3 className="text-xl font-semibold tracking-[-0.015em] text-fg">{account.displayName || account.email}</h3>
        <p className="text-sm text-fg-2">{account.email}</p>
      </div>
      <div className="flex w-full max-w-sm flex-col gap-2">
        <div className="flex items-center justify-center gap-2 text-sm font-medium text-fg">
          {finished ? <Check className="size-4 text-success" /> : <Loader2 className="size-4 animate-spin text-accent-text" />}
          {finished ? 'Your mail is ready' : 'Syncing your mail…'}
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-fill-active">
          {pct !== null || finished ? (
            <motion.div className="h-full rounded-full bg-accent" animate={{ width: `${finished ? 100 : pct}%` }} transition={{ type: 'spring', bounce: 0, duration: 0.5 }} />
          ) : (
            <motion.div className="h-full w-1/3 rounded-full bg-accent" animate={{ x: ['-100%', '300%'] }} transition={{ repeat: Infinity, duration: 1.4, ease: 'easeInOut' }} />
          )}
        </div>
        <p className="text-xs text-fg-3">{finished ? 'You can close this window.' : progress?.folder ? `${view.label} · ${progress.folder}` : 'This can take a few minutes for large mailboxes. You can close this window.'}</p>
      </div>
    </div>
  );
}
