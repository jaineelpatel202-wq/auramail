import { forwardRef, useEffect, useId, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown, FolderTree as FolderTreeIcon, PlugZap, RefreshCw, Server, SlidersHorizontal, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { Account, AccountPatch, AccountStatus, ConnectionTestResult, Folder } from '@shared/types';
import { Badge, Button, SegmentedControl, Select, Switch, useConfirm } from '@/components/ui';
import { del, errorMessage, patch, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { cn } from '@/lib/utils';
import { AutosaveInput, ROW_SEPARATOR, SettingRow, spring } from './kit';
import { trackSave } from './saveStatus';
import { ColorPicker, ConnectionChecks, EndpointFields, PROVIDER_NAMES, SAVE_TO_SENT, StatusPill, SYNC_WINDOWS, describeStatus, lastSyncText, useDebouncedCallback, type EndpointDraft } from './accountUi';
import { FolderTree } from './FolderTree';
import { ReconnectButton } from './MailboxSignIn';

type Tab = 'general' | 'servers' | 'folders';

interface AccountCardProps {
  account: Account;
  status: AccountStatus | undefined;
  folders: Folder[];
  foldersLoading: boolean;
  expanded: boolean;
  onToggle: () => void;
}

export const AccountCard = forwardRef<HTMLDivElement, AccountCardProps>(function AccountCard({ account, status, folders, foldersLoading, expanded, onToggle }, ref) {
  const [tab, setTab] = useState<Tab>('general');
  const qc = useQueryClient();
  const switchId = useId();
  const statusView = describeStatus(status, account.syncEnabled);

  const update = (body: AccountPatch, what = 'account') =>
    trackSave(patch<Account>(`/accounts/${account.id}`, body))
      .then((next) => {
        qc.setQueryData<Account[]>(qk.accounts, (prev) => prev?.map((a) => (a.id === next.id ? next : a)));
        qc.invalidateQueries({ queryKey: qk.status });
        return next;
      })
      .catch((err) => {
        toast.error(`Couldn’t update ${what}`, { description: errorMessage(err) });
        qc.invalidateQueries({ queryKey: qk.accounts });
        throw err;
      });

  const toggleSync = (v: boolean) => {
    qc.setQueryData<Account[]>(qk.accounts, (prev) => prev?.map((a) => (a.id === account.id ? { ...a, syncEnabled: v } : a)));
    update({ syncEnabled: v }, 'sync').catch(() => undefined);
  };

  return (
    <motion.div ref={ref} className={cn('overflow-hidden rounded-[16px] border bg-fill transition-[border-color,box-shadow] duration-200', expanded ? 'border-input-border shadow-[0_14px_40px_-24px_rgba(15,23,42,0.45)]' : 'border-separator')}>
      <div className="flex items-center gap-3 pr-4">
        <button type="button" onClick={onToggle} aria-expanded={expanded} className="flex min-w-0 flex-1 items-center gap-3.5 py-3.5 pl-4 text-left">
          <span
            className="relative flex size-10 shrink-0 items-center justify-center rounded-full text-[0.9375rem] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.3)]"
            style={{ background: `linear-gradient(135deg, ${account.color}, color-mix(in srgb, ${account.color} 70%, #000))` }}
            aria-hidden
          >
            {(account.displayName || account.email).slice(0, 1).toUpperCase()}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex min-w-0 items-center gap-2">
              <span className="truncate text-sm font-semibold text-fg">{account.displayName || account.email}</span>
              <Badge tone="neutral" className="hidden sm:inline-flex">
                {PROVIDER_NAMES[account.provider] ?? account.provider}
              </Badge>
              {account.needsReconnect && <Badge tone="warning">Needs reconnect</Badge>}
            </span>
            <span className="block truncate text-[0.8125rem] text-fg-2">
              {account.email}
              <span className="text-fg-3"> · {lastSyncText(status?.sync.lastSyncAt ?? account.lastSyncAt)}</span>
            </span>
          </span>
          <span className="hidden md:inline-flex">
            <StatusPill status={status} syncEnabled={account.syncEnabled} />
          </span>
          <ChevronDown className={cn('size-4 shrink-0 text-fg-3 transition-transform duration-200', expanded && 'rotate-180')} />
        </button>
        {account.needsReconnect && (
          <span className="hidden sm:inline-flex">
            <ReconnectButton account={account} />
          </span>
        )}
        <div className="flex items-center gap-2 border-l border-separator pl-3">
          <label htmlFor={switchId} className="sr-only">
            Sync {account.email}
          </label>
          <Switch id={switchId} checked={account.syncEnabled} onChange={toggleSync} />
        </div>
      </div>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={spring} className="overflow-hidden">
            <div className="border-t border-separator">
              {statusView.detail && (statusView.tone === 'danger' || statusView.tone === 'warning') && (
                <div className="mx-4 mt-4 rounded-[12px] border border-separator bg-fill-active px-3.5 py-2.5 text-[0.8125rem] text-danger">{statusView.detail}</div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 pt-4">
                <SegmentedControl
                  value={tab}
                  onChange={setTab}
                  options={[
                    { value: 'general', label: 'General', icon: <SlidersHorizontal /> },
                    { value: 'servers', label: 'Servers', icon: <Server /> },
                    { value: 'folders', label: `Folders${folders.length ? ` (${folders.length})` : ''}`, icon: <FolderTreeIcon /> },
                  ]}
                />
                <span className="md:hidden">
                  <StatusPill status={status} syncEnabled={account.syncEnabled} />
                </span>
              </div>
              <AnimatePresence mode="wait" initial={false}>
                <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ type: 'spring', bounce: 0, duration: 0.26 }}>
                  {tab === 'general' && <GeneralTab account={account} update={update} />}
                  {tab === 'servers' && <ServersTab account={account} update={update} />}
                  {tab === 'folders' && (
                    <div className="px-2.5 pt-3 pb-3">
                      <FolderTree accountId={account.id} folders={folders} loading={foldersLoading} />
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
});

/* ───────── General ───────── */

function GeneralTab({ account, update }: { account: Account; update: (body: AccountPatch, what?: string) => Promise<Account> }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const ids = { name: useId(), days: useId(), sent: useId() };
  const [color, setColor] = useState(account.color);
  const [syncing, setSyncing] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);
  const saveColor = useDebouncedCallback((c: string) => update({ color: c }, 'color').catch(() => undefined), 450);
  useEffect(() => setColor(account.color), [account.color]);
  const sentMode = SAVE_TO_SENT.find((m) => m.value === account.saveCopyToSent) ?? SAVE_TO_SENT[0];

  const syncNow = async () => {
    setSyncing(true);
    try {
      await post(`/accounts/${account.id}/sync`);
      toast.success('Sync started', { description: account.email });
      qc.invalidateQueries({ queryKey: qk.status });
    } catch (err) {
      toast.error('Couldn’t start sync', { description: errorMessage(err) });
    } finally {
      setSyncing(false);
    }
  };

  const runTest = async () => {
    setTesting(true);
    setTestResult(null);
    setTestError(null);
    try {
      setTestResult(await post<ConnectionTestResult>('/accounts/test', { accountId: account.id }));
    } catch (err) {
      setTestError(errorMessage(err));
    } finally {
      setTesting(false);
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: `Remove ${account.email}?`,
      description: 'AuraMail disconnects this account and deletes its downloaded mail, folders and account-specific signatures and filters from this app. Mail on the server is not touched — you can add the account again later.',
      confirmLabel: 'Remove account',
      danger: true,
    });
    if (!ok) return;
    setRemoving(true);
    try {
      await del(`/accounts/${account.id}`);
      qc.setQueryData<Account[]>(qk.accounts, (prev) => prev?.filter((a) => a.id !== account.id));
      for (const key of [qk.accounts, qk.folders, qk.status, qk.messagesAll, qk.signatures, qk.filters, qk.dashboardAll]) qc.invalidateQueries({ queryKey: key });
      toast.success('Account removed', { description: account.email });
    } catch (err) {
      toast.error('Couldn’t remove the account', { description: errorMessage(err) });
      setRemoving(false);
    }
  };

  return (
    <div className="pt-2">
      <SettingRow label="Display name" htmlFor={ids.name} description="The sender name people see." control={<AutosaveInput id={ids.name} className="w-60" value={account.displayName} onSave={(v) => update({ displayName: v.trim() }, 'display name').catch(() => undefined)} />} />
      <SettingRow
        label="Color"
        description="Marks this account’s mail in unified views."
        control={
          <ColorPicker
            value={color}
            onChange={(c) => {
              setColor(c);
              qc.setQueryData<Account[]>(qk.accounts, (prev) => prev?.map((a) => (a.id === account.id ? { ...a, color: c } : a)));
              saveColor(c);
            }}
          />
        }
      />
      <SettingRow
        label="Download mail from"
        htmlFor={ids.days}
        description={
          account.syncDays === 0
            ? 'Every message still on the server. Older mail keeps downloading in the background.'
            : 'How far back AuraMail keeps a synced copy. Choose “All mail” to download the whole mailbox.'
        }
        control={
          <Select id={ids.days} className="w-44" value={account.syncDays} onChange={(e) => update({ syncDays: Number(e.target.value) }, 'sync window').catch(() => undefined)}>
            {!SYNC_WINDOWS.some((w) => w.value === account.syncDays) && <option value={account.syncDays}>Last {account.syncDays} days</option>}
            {SYNC_WINDOWS.map((w) => (
              <option key={w.value} value={w.value}>
                {w.label}
              </option>
            ))}
          </Select>
        }
      />
      <SettingRow
        label="Save a copy to Sent"
        htmlFor={ids.sent}
        description={sentMode.description}
        control={
          <Select id={ids.sent} className="w-44" value={account.saveCopyToSent} onChange={(e) => update({ saveCopyToSent: e.target.value as Account['saveCopyToSent'] }, 'Sent copies').catch(() => undefined)}>
            {SAVE_TO_SENT.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </Select>
        }
      />
      <div className={cn(ROW_SEPARATOR, 'flex flex-wrap items-center justify-between gap-3 px-4 py-3.5')}>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" icon={<RefreshCw className={cn('size-3.5', syncing && 'animate-spin')} />} onClick={syncNow} disabled={syncing || !account.syncEnabled} title={account.syncEnabled ? undefined : 'Turn sync on first'}>
            Sync now
          </Button>
          <Button size="sm" icon={<PlugZap className="size-3.5" />} loading={testing} onClick={runTest}>
            Test connection
          </Button>
        </div>
        <Button size="sm" variant="ghost" className="text-danger!" icon={<Trash2 className="size-3.5" />} loading={removing} onClick={remove}>
          Remove account
        </Button>
      </div>
      <AnimatePresence initial={false}>
        {(testing || testResult || testError) && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={spring} className="overflow-hidden">
            <div className="px-4 pb-4">
              <ConnectionChecks running={testing} result={testResult} error={testError} hosts={{ imap: account.imap.host, smtp: account.smtp.host }} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

/* ───────── Servers ───────── */

const toDraft = (e: Account['imap']): EndpointDraft => ({ host: e.host, port: e.port, secure: e.secure, user: e.user, password: '' });

function ServersTab({ account, update }: { account: Account; update: (body: AccountPatch, what?: string) => Promise<Account> }) {
  const [imap, setImap] = useState(() => toDraft(account.imap));
  const [smtp, setSmtp] = useState(() => toDraft(account.smtp));
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<ConnectionTestResult | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  const dirty = useMemo(() => {
    const diff = (d: EndpointDraft, e: Account['imap']) => d.host !== e.host || d.port !== e.port || d.secure !== e.secure || d.user !== e.user || d.password.length > 0;
    return diff(imap, account.imap) || diff(smtp, account.smtp);
  }, [imap, smtp, account.imap, account.smtp]);

  // Moving saved credentials to another server/port/TLS mode/username needs the password again (server rule).
  const redirected = (d: EndpointDraft, e: Account['imap']) => d.host.trim().toLowerCase() !== e.host.toLowerCase() || d.port !== e.port || d.secure !== e.secure || d.user.trim() !== e.user;
  const passwordHint = (d: EndpointDraft, e: Account['imap']) => (redirected(d, e) ? 'Required to change these settings' : 'Unchanged — type to replace');

  const endpoint = (d: EndpointDraft) => ({ host: d.host.trim(), port: d.port, secure: d.secure, user: d.user.trim(), ...(d.password ? { password: d.password } : {}) });

  const test = async () => {
    setTesting(true);
    setResult(null);
    setTestError(null);
    try {
      setResult(await post<ConnectionTestResult>('/accounts/test', { accountId: account.id, imap: endpoint(imap), smtp: endpoint(smtp) }));
    } catch (err) {
      setTestError(errorMessage(err));
    } finally {
      setTesting(false);
    }
  };

  const save = async () => {
    if (!imap.host.trim() || !smtp.host.trim()) return toast.error('Server names can’t be empty');
    setSaving(true);
    try {
      const next = await update({ imap: endpoint(imap), smtp: endpoint(smtp) }, 'server settings');
      setImap(toDraft(next.imap));
      setSmtp(toDraft(next.smtp));
      toast.success('Server settings saved', { description: 'Reconnecting with the new settings…' });
    } catch {
      /* toast shown by update() */
    } finally {
      setSaving(false);
    }
  };

  const discard = () => {
    setImap(toDraft(account.imap));
    setSmtp(toDraft(account.smtp));
    setResult(null);
    setTestError(null);
  };

  if (account.oauthProvider) {
    const label = account.oauthProvider === 'google' ? 'Google' : 'Microsoft';
    return (
      <div className="flex flex-col gap-4 px-4 pt-4 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-separator bg-fill px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-fg">Signed in with {label}</p>
            <p className="mt-0.5 text-[0.8125rem] text-fg-2">
              {account.needsReconnect
                ? `${label} ended this session. Sign in again to resume syncing and sending.`
                : `AuraMail holds an access token for ${account.email} — there is no password to manage.`}
            </p>
            <p className="mt-1 text-xs text-fg-3">
              IMAP {account.imap.host}:{account.imap.port} · SMTP {account.smtp.host}:{account.smtp.port}
            </p>
          </div>
          <ReconnectButton account={account} size="md" />
        </div>
        {(testing || result || testError) && <ConnectionChecks running={testing} result={result} error={testError} hosts={{ imap: imap.host, smtp: smtp.host }} />}
        <div>
          <Button size="sm" icon={<PlugZap className="size-3.5" />} loading={testing} onClick={test}>
            Test connection
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5 px-4 pt-4 pb-4">
      <div className="grid gap-6 md:grid-cols-2">
        <EndpointFields kind="imap" value={imap} onChange={setImap} passwordPlaceholder={passwordHint(imap, account.imap)} />
        <EndpointFields kind="smtp" value={smtp} onChange={setSmtp} passwordPlaceholder={passwordHint(smtp, account.smtp)} />
      </div>
      <p className="text-xs text-fg-3">Passwords are write-only: leave them blank to keep the stored ones. Changing a server, port, security or username needs that password again.</p>
      {(testing || result || testError) && <ConnectionChecks running={testing} result={result} error={testError} hosts={{ imap: imap.host, smtp: smtp.host }} />}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button size="sm" icon={<PlugZap className="size-3.5" />} loading={testing} onClick={test}>
          {dirty ? 'Test these settings' : 'Test connection'}
        </Button>
        <AnimatePresence>
          {dirty && (
            <motion.div className="flex items-center gap-2" initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 8 }} transition={spring}>
              <Button size="sm" variant="ghost" onClick={discard} disabled={saving}>
                Discard
              </Button>
              <Button size="sm" variant="primary" loading={saving} onClick={save}>
                Save & reconnect
              </Button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
