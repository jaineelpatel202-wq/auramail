import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { CalendarPlus, ChevronDown, ExternalLink, LogOut, Unplug } from 'lucide-react';
import { toast } from 'sonner';
import type { IntegrationsState } from '@shared/types';
import { Badge, Button, Field, Input, useConfirm } from '@/components/ui';
import { del, errorMessage, get, put } from '@/lib/api';
import { useCurrentUser } from '@/lib/hooks';
import { qk } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import type { SectionProps } from '../SettingsWindow';
import { useIntegrations } from '../data';
import { Callout, CopyField, LoadError, PasswordInput, RowsSkeleton, SectionPage, spring } from '../components/kit';

type OAuthProvider = 'google' | 'microsoft';

interface OAuthConfig {
  configured: boolean;
  clientId?: string;
  redirectUri?: string;
  scopes?: string[];
  /** scopes used by "Continue with Google/Microsoft" when linking a mailbox */
  mailScopes?: string[];
  tenant?: string;
}

const OAUTH_META: Record<OAuthProvider, { name: string; tagline: string; console: string; consoleUrl: string; steps: string[] }> = {
  google: {
    name: 'Google',
    tagline: 'Mailbox sign-in, Google Calendar events and Google Drive files',
    console: 'Google Cloud Console',
    consoleUrl: 'https://console.cloud.google.com/apis/credentials',
    steps: [
      'Create a project in Google Cloud Console and enable the Gmail API (mailbox sign-in), Google Calendar API and Google Drive API.',
      'Configure the OAuth consent screen and add every scope listed below, including https://mail.google.com/ for mailbox sign-in.',
      'Create an OAuth client ID of type “Web application”.',
      'Add the redirect URI below as an authorized redirect URI, then paste the client ID and secret here.',
      'Publish the app (Testing mode makes Google drop mailbox access after 7 days, so mailboxes need reconnecting weekly).',
    ],
  },
  microsoft: {
    name: 'Microsoft',
    tagline: 'Mailbox sign-in (Microsoft 365, NHSmail), Outlook calendar and OneDrive files',
    console: 'Microsoft Entra admin center',
    consoleUrl: 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade',
    steps: [
      'In Microsoft Entra, open App registrations → New registration.',
      'Choose “Web” as the platform and add the redirect URI below.',
      'Under API permissions add Calendars.ReadWrite, Files.ReadWrite and offline_access (Microsoft Graph, delegated), plus IMAP.AccessAsUser.All and SMTP.Send (Office 365 Exchange Online, delegated) for mailbox sign-in.',
      'Work or NHSmail accounts: an administrator of that tenant has to approve the app before anyone can sign in.',
      'Create a client secret under Certificates & secrets, then paste the Application (client) ID and secret here.',
    ],
  },
};

export function IntegrationsSection(_: SectionProps) {
  const integrations = useIntegrations();
  const isAdmin = useCurrentUser()?.role === 'admin';

  return (
    <SectionPage id="integrations">
      <Callout icon={<CalendarPlus />} title="Works without connecting">
        “Add to Google Calendar” and .ics links on emails always work. Connect an account to create events directly and attach or save files to your cloud storage.
      </Callout>

      {integrations.isLoading ? (
        <RowsSkeleton rows={3} />
      ) : integrations.error || !integrations.data ? (
        <LoadError error={integrations.error} onRetry={() => integrations.refetch()} what="integrations" />
      ) : (
        <div className="flex flex-col gap-4">
          <OAuthCard provider="google" state={integrations.data.google} isAdmin={isAdmin} />
          <OAuthCard provider="microsoft" state={integrations.data.microsoft} isAdmin={isAdmin} />
          <DropboxCard state={integrations.data.dropbox} />
        </div>
      )}
    </SectionPage>
  );
}

/* ───────── Shared card chrome ───────── */

function IntegrationCard({ logo, title, tagline, status, children }: { logo: ReactNode; title: string; tagline: string; status: ReactNode; children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-[16px] border border-separator bg-fill">
      <div className="flex items-center gap-3.5 px-4 py-4">
        {logo}
        <div className="min-w-0 flex-1">
          <div className="text-[0.9375rem] font-semibold text-fg">{title}</div>
          <div className="text-[0.8125rem] text-fg-2">{tagline}</div>
        </div>
        {status}
      </div>
      <div className="border-t border-separator px-4 py-4">{children}</div>
    </div>
  );
}

function Logo({ provider }: { provider: OAuthProvider | 'dropbox' }) {
  if (provider === 'microsoft') {
    return (
      <span className="grid size-11 shrink-0 grid-cols-2 gap-[3px] rounded-[12px] bg-white p-[9px] shadow-[0_0_0_1px_rgba(15,23,42,0.08),0_2px_6px_-2px_rgba(0,0,0,0.2)]" aria-hidden>
        <span className="bg-[#f25022]" />
        <span className="bg-[#7fba00]" />
        <span className="bg-[#00a4ef]" />
        <span className="bg-[#ffb900]" />
      </span>
    );
  }
  if (provider === 'google') {
    return (
      <span className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-white shadow-[0_0_0_1px_rgba(15,23,42,0.08),0_2px_6px_-2px_rgba(0,0,0,0.2)]" aria-hidden>
        <svg viewBox="0 0 48 48" className="size-6">
          <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.6 13.2l7.9 6.2C12.4 13.6 17.7 9.5 24 9.5z" />
          <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.5 5.8c4.4-4 6.8-10 6.8-17.2z" />
          <path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.2C1 16.5 0 20.1 0 24s1 7.5 2.6 10.8l7.9-6.2z" />
          <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.2C6.6 42.6 14.6 48 24 48z" />
        </svg>
      </span>
    );
  }
  return (
    <span className="flex size-11 shrink-0 items-center justify-center rounded-[12px] bg-[#0061fe] shadow-[0_2px_6px_-2px_rgba(0,0,0,0.3)]" aria-hidden>
      <svg viewBox="0 0 24 24" className="size-6" fill="#fff">
        <path d="M6 2 0 5.9l6 3.9 6-3.9L6 2zm12 0-6 3.9 6 3.9 6-3.9L18 2zM0 13.7l6 3.9 6-3.9-6-3.9-6 3.9zm18-3.9-6 3.9 6 3.9 6-3.9-6-3.9zM6 18.9l6 3.9 6-3.9-6-3.9-6 3.9z" />
      </svg>
    </span>
  );
}

function StatusBadge({ connected, configured = true }: { connected: boolean; configured?: boolean }) {
  if (connected) return <Badge tone="success">Connected</Badge>;
  if (!configured) return <Badge tone="warning">Needs setup</Badge>;
  return <Badge tone="neutral">Not connected</Badge>;
}

/* ───────── Google / Microsoft ───────── */

function OAuthCard({ provider, state, isAdmin }: { provider: OAuthProvider; state: IntegrationsState['google'] | IntegrationsState['microsoft']; isAdmin: boolean }) {
  const meta = OAUTH_META[provider];
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const scopes = 'scopes' in state ? state.scopes : [];

  const connect = () => {
    window.location.href = `/api/integrations/${provider}/connect`;
  };

  const disconnect = async () => {
    const ok = await confirm({ title: `Disconnect ${meta.name}?`, description: 'AuraMail forgets the access tokens. Events and files you already created stay in your account.', confirmLabel: 'Disconnect', danger: true });
    if (!ok) return;
    setBusy(true);
    try {
      await del(`/integrations/${provider}`);
      await qc.invalidateQueries({ queryKey: qk.integrations });
      toast.success(`${meta.name} disconnected`);
    } catch (err) {
      toast.error(`Couldn’t disconnect ${meta.name}`, { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <IntegrationCard logo={<Logo provider={provider} />} title={meta.name} tagline={meta.tagline} status={<StatusBadge connected={state.connected} configured={state.configured} />}>
      {state.connected ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm text-fg">
              Connected as <span className="font-semibold">{state.email ?? 'your account'}</span>
            </p>
            {scopes.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {scopes.map((s) => (
                  <Badge key={s} tone="neutral">
                    {friendlyScope(s)}
                  </Badge>
                ))}
              </div>
            )}
          </div>
          <Button size="sm" icon={<LogOut className="size-3.5" />} loading={busy} onClick={disconnect}>
            Disconnect
          </Button>
        </div>
      ) : state.configured ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-md text-[0.8125rem] text-fg-2">You’ll be sent to {meta.name} to approve access, then brought straight back here.</p>
          <Button variant="primary" icon={<ExternalLink className="size-3.5" />} onClick={connect}>
            Connect {meta.name}
          </Button>
        </div>
      ) : isAdmin ? (
        <OAuthConfigForm provider={provider} onSaved={() => undefined} />
      ) : (
        <p className="text-[0.8125rem] text-fg-2">
          {meta.name} sign-in hasn’t been set up on this server yet. <span className="font-medium text-fg">Ask your administrator</span> to add an OAuth app under Calendar & cloud.
        </p>
      )}

      {isAdmin && state.configured && (
        <div className="mt-4 border-t border-separator pt-3">
          <button type="button" onClick={() => setShowConfig((v) => !v)} aria-expanded={showConfig} className="flex items-center gap-1.5 text-xs font-medium text-fg-2 hover:text-fg">
            <ChevronDown className={cn('size-3.5 transition-transform duration-200', showConfig && 'rotate-180')} />
            OAuth app settings (administrator)
          </button>
          <AnimatePresence initial={false}>
            {showConfig && (
              <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={spring} className="overflow-hidden">
                <div className="pt-4">
                  <OAuthConfigForm provider={provider} existing onSaved={() => setShowConfig(false)} />
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </IntegrationCard>
  );
}

function friendlyScope(scope: string) {
  if (scope.includes('calendar')) return 'Calendar';
  if (scope.includes('drive')) return 'Drive files';
  if (scope === 'https://mail.google.com/' || scope.includes('IMAP') || scope.includes('SMTP')) return 'Mailbox (IMAP/SMTP)';
  if (scope.includes('email') || scope === 'openid') return 'Email address';
  return scope.replace(/^https?:\/\/[^/]+\/(auth\/)?/, '');
}

function OAuthConfigForm({ provider, existing, onSaved }: { provider: OAuthProvider; existing?: boolean; onSaved: () => void }) {
  const meta = OAUTH_META[provider];
  const qc = useQueryClient();
  const confirm = useConfirm();
  const ids = { id: useId(), secret: useId(), tenant: useId() };
  const config = useQuery({ queryKey: [...qk.integrations, provider, 'config'], queryFn: () => get<OAuthConfig>(`/integrations/${provider}/config`), retry: false });
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [tenant, setTenant] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const redirectUri = config.data?.redirectUri ?? `${window.location.origin}/api/integrations/${provider}/callback`;
  // The server builds this from PUBLIC_URL. When that isn't this site's address (unset, it falls back to localhost),
  // Google/Microsoft would send people back to the wrong place, so say what to fix instead of showing it as fine.
  const wrongOrigin = (() => {
    try {
      return new URL(redirectUri).origin !== window.location.origin;
    } catch {
      return true;
    }
  })();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const id = clientId.trim() || (existing ? (config.data?.clientId ?? '') : '');
    if (!id || !clientSecret.trim()) return setError('Enter both the client ID and the client secret');
    setSaving(true);
    setError(null);
    try {
      await put(`/integrations/${provider}/config`, { clientId: id, clientSecret: clientSecret.trim(), ...(provider === 'microsoft' && tenant.trim() ? { tenant: tenant.trim() } : {}) });
      await qc.invalidateQueries({ queryKey: qk.integrations });
      setClientSecret('');
      toast.success(`${meta.name} sign-in is ready`, { description: 'Everyone on this server can now connect their account.' });
      onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const removeConfig = async () => {
    const ok = await confirm({ title: `Remove the ${meta.name} OAuth app?`, description: 'Users won’t be able to connect new accounts until it’s configured again.', confirmLabel: 'Remove', danger: true });
    if (!ok) return;
    try {
      await del(`/integrations/${provider}/config`);
      await qc.invalidateQueries({ queryKey: qk.integrations });
      toast.success(`${meta.name} OAuth app removed`);
    } catch (err) {
      toast.error('Couldn’t remove the configuration', { description: errorMessage(err) });
    }
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {!existing && (
        <div className="rounded-[12px] border border-separator bg-fill-active px-4 py-3">
          <p className="text-[0.8125rem] font-semibold text-fg">Set up {meta.name} sign-in for this server</p>
          <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-[0.8125rem] leading-relaxed text-fg-2">
            {meta.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          <a href={meta.consoleUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-[0.8125rem] font-medium text-accent-text hover:underline">
            Open {meta.console} <ExternalLink className="size-3" />
          </a>
        </div>
      )}
      <Field label="Authorized redirect URI" hint="Register this exact address with your OAuth app.">
        <CopyField value={redirectUri} />
        {wrongOrigin && (
          <p role="alert" className="mt-1.5 text-[0.8125rem] leading-relaxed text-danger">
            This address doesn’t match this site ({window.location.origin}). Set the server’s PUBLIC_URL environment variable to{' '}
            <strong>{window.location.origin}</strong> and restart or redeploy, then register the address shown here.
          </p>
        )}
      </Field>
      {!!config.data?.mailScopes?.length && (
        <Field label="Scopes for mailbox sign-in" hint="Needed so people can add a mailbox with “Continue with Google/Microsoft”.">
          <CopyField value={config.data.mailScopes.join(' ')} />
        </Field>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={provider === 'microsoft' ? 'Application (client) ID' : 'Client ID'} htmlFor={ids.id}>
          <Input id={ids.id} value={clientId} onChange={(e) => setClientId(e.target.value)} placeholder={config.data?.clientId ?? (provider === 'google' ? '1234-abc.apps.googleusercontent.com' : '00000000-0000-0000-0000-000000000000')} spellCheck={false} autoComplete="off" />
        </Field>
        <Field label="Client secret" htmlFor={ids.secret} hint={existing ? 'Stored encrypted. Enter it again to update.' : 'Stored encrypted — never shown again.'}>
          <PasswordInput id={ids.secret} value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} autoComplete="off" />
        </Field>
        {provider === 'microsoft' && (
          <Field label="Tenant" htmlFor={ids.tenant} hint="Optional — “common” allows any Microsoft account." className="sm:col-span-2">
            <Input id={ids.tenant} value={tenant} onChange={(e) => setTenant(e.target.value)} placeholder={config.data?.tenant ?? 'common'} spellCheck={false} />
          </Field>
        )}
      </div>
      {error && <p className="text-[0.8125rem] font-medium text-danger">{error}</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {existing ? (
          <Button size="sm" variant="ghost" className="text-danger!" icon={<Unplug className="size-3.5" />} onClick={removeConfig}>
            Remove OAuth app
          </Button>
        ) : (
          <span />
        )}
        <Button type="submit" size="sm" variant="primary" loading={saving}>
          {existing ? 'Update credentials' : 'Save credentials'}
        </Button>
      </div>
    </form>
  );
}

/* ───────── Dropbox ───────── */

function DropboxCard({ state }: { state: IntegrationsState['dropbox'] }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const tokenId = useId();
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!token.trim()) return setError('Paste your Dropbox access token');
    setBusy(true);
    setError(null);
    try {
      await put('/integrations/dropbox', { accessToken: token.trim() });
      await qc.invalidateQueries({ queryKey: qk.integrations });
      setToken('');
      toast.success('Dropbox connected');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const disconnect = async () => {
    if (!(await confirm({ title: 'Disconnect Dropbox?', description: 'AuraMail forgets the access token.', confirmLabel: 'Disconnect', danger: true }))) return;
    setBusy(true);
    try {
      await del('/integrations/dropbox');
      await qc.invalidateQueries({ queryKey: qk.integrations });
      toast.success('Dropbox disconnected');
    } catch (err) {
      toast.error('Couldn’t disconnect Dropbox', { description: errorMessage(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <IntegrationCard logo={<Logo provider="dropbox" />} title="Dropbox" tagline="Attach files from Dropbox and save attachments to it" status={<StatusBadge connected={state.connected} />}>
      {state.connected ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-fg">
            Connected{state.email ? (
              <>
                {' '}
                as <span className="font-semibold">{state.email}</span>
              </>
            ) : null}
          </p>
          <Button size="sm" icon={<LogOut className="size-3.5" />} loading={busy} onClick={disconnect}>
            Disconnect
          </Button>
        </div>
      ) : (
        <form onSubmit={save} className="flex flex-col gap-3">
          <p className="text-[0.8125rem] leading-relaxed text-fg-2">
            Create an app at{' '}
            <a href="https://www.dropbox.com/developers/apps" target="_blank" rel="noreferrer" className="font-medium text-accent-text hover:underline">
              dropbox.com/developers
            </a>{' '}
            with <span className="font-medium text-fg">files.content.read</span> and <span className="font-medium text-fg">files.content.write</span> permissions, then generate an access token and paste it below.
          </p>
          <Field label="Access token" htmlFor={tokenId} error={error ?? undefined}>
            <div className="flex gap-2">
              <PasswordInput id={tokenId} value={token} onChange={(e) => setToken(e.target.value)} placeholder="sl.B…" autoComplete="off" className="flex-1" />
              <Button type="submit" variant="primary" loading={busy}>
                Connect
              </Button>
            </div>
          </Field>
        </form>
      )}
    </IntegrationCard>
  );
}
