import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, LogOut, Search, ShieldAlert, ShieldCheck, Trash2, UserX } from 'lucide-react';
import { toast } from 'sonner';
import type { AdminUser } from '@shared/types';
import { Badge, Button, Field, Input, Modal, Skeleton, useConfirm } from '@/components/ui';
import { del, errorMessage, get, patch, post } from '@/lib/api';
import { useCurrentUser } from '@/lib/hooks';
import { qk } from '@/lib/queryKeys';
import { cn, formatFullDate, timeAgo } from '@/lib/utils';

interface AdminPayload {
  users: AdminUser[];
  summary: { users: number; admins: number; disabled: number; withTwoFactor: number; messages: number; storageBytes: number };
}

interface AuthLogEntry {
  event: string;
  detail: string | null;
  ip: string | null;
  actorId: string | null;
  at: number;
}

const bytes = (n: number) => {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
};

/** Plain English for an audit row, because "admin.mfa-reset" is not a sentence. */
const EVENTS: Record<string, string> = {
  'login.success': 'Signed in',
  'login.password': 'Entered their password',
  'mfa.totp': 'Confirmed with an authenticator code',
  'mfa.passkey': 'Confirmed with a passkey',
  'mfa.recovery-code': 'Used a recovery code',
  'mfa.failed': 'Failed a second-factor attempt',
  'mfa.enrolled': 'Set up a new sign-in method',
  'mfa.removed': 'Removed a sign-in method',
  'mfa.recovery-regenerated': 'Generated new recovery codes',
  'admin.mfa-reset': 'An administrator cleared their sign-in methods',
  'admin.password-set': 'An administrator set their password',
  'admin.disabled': 'An administrator suspended the account',
  'admin.enabled': 'An administrator restored the account',
  'admin.signed-out': 'An administrator signed them out everywhere',
};

/**
 * Managing the people on this instance.
 *
 * It shows how many messages someone holds and never what is in them — every figure is a count over columns that
 * are already in the clear. An operator running a mail service for other people should be able to do their job
 * without being able to read anyone's post.
 */
export function AdminUsers({ onEdit }: { onEdit?: (u: AdminUser) => void }) {
  const qc = useQueryClient();
  const me = useCurrentUser();
  const confirm = useConfirm();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'all' | 'admins' | 'suspended' | 'unprotected'>('all');
  // The id, not the row: holding the object would freeze the modal on the values it had when it was opened,
  // so an action would report success while the panel behind it went on showing the old counts.
  const [openId, setOpenId] = useState<string | null>(null);
  const [suspending, setSuspending] = useState<AdminUser | null>(null);
  const [reason, setReason] = useState('');

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: qk.adminUsers,
    queryFn: () => get<AdminPayload>('/users/admin'),
    staleTime: 15_000,
  });

  const refresh = () => void qc.invalidateQueries({ queryKey: qk.adminUsers });

  /** Every way out of the suspend dialog, so a reason typed for one person can never be applied to the next. */
  const closeSuspend = () => {
    setSuspending(null);
    setReason('');
  };

  const suspend = useMutation({
    mutationFn: (v: { id: string; disabled: boolean; reason?: string }) => patch(`/users/${v.id}`, { disabled: v.disabled, ...(v.reason ? { reason: v.reason } : {}) }),
    onSuccess: (_r, v) => {
      closeSuspend();
      refresh();
      toast.success(v.disabled ? 'Account suspended' : 'Account restored');
    },
    onError: (err) => toast.error('Couldn’t change that account', { description: errorMessage(err) }),
  });

  const act = useMutation({
    mutationFn: (v: { id: string; what: 'sign-out' | 'mfa-reset' }) => post<{ ended?: number; cleared?: number }>(`/users/${v.id}/${v.what === 'sign-out' ? 'sign-out' : 'mfa/reset'}`, {}),
    onSuccess: (r, v) => {
      refresh();
      void qc.invalidateQueries({ queryKey: qk.adminAuthLog(v.id) });
      toast.success(
        v.what === 'sign-out' ? `Signed out of ${r.ended ?? 0} device${r.ended === 1 ? '' : 's'}` : 'Sign-in methods cleared — they must set up a new one',
        v.what === 'mfa-reset' ? { description: 'Their password cannot be changed by an administrator for 24 hours.' } : undefined,
      );
    },
    onError: (err) => toast.error('Couldn’t do that', { description: errorMessage(err) }),
  });

  const remove = useMutation({
    mutationFn: (u: AdminUser) => del(`/users/${u.id}`),
    onSuccess: (_r, u) => {
      setOpenId(null);
      refresh();
      // The plain user list feeds the rest of settings; it would otherwise still show the person.
      void qc.invalidateQueries({ queryKey: qk.users });
      toast.success('User deleted', { description: u.email });
    },
    onError: (err) => toast.error('Couldn’t delete the user', { description: errorMessage(err) }),
  });

  /** Deleting is the only action here that destroys anything, so it asks in full first. */
  const confirmDelete = async (u: AdminUser) => {
    const ok = await confirm({
      title: `Delete ${u.name}?`,
      description: `This permanently deletes ${u.email}’s sign-in and all of their data on this server — linked accounts, ${u.usage.messages.toLocaleString()} downloaded messages, contacts and settings. Mail on their own providers isn’t touched.`,
      confirmLabel: 'Delete user',
      danger: true,
    });
    if (ok) remove.mutate(u);
  };

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.users ?? []).filter((u) => {
      if (q && !u.name.toLowerCase().includes(q) && !u.email.toLowerCase().includes(q)) return false;
      if (filter === 'admins') return u.role === 'admin';
      if (filter === 'suspended') return u.disabled;
      if (filter === 'unprotected') return u.mfa.factors === 0;
      return true;
    });
  }, [data, query, filter]);

  if (error) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-[12px] border border-separator px-4 py-5">
        <div>
          <p className="text-[0.9375rem] font-semibold text-fg">Couldn’t load the user list</p>
          <p className="text-[0.8125rem] text-fg-2">{errorMessage(error)}</p>
        </div>
        <Button size="sm" variant="secondary" onClick={() => void refetch()}>
          Try again
        </Button>
      </div>
    );
  }

  if (isLoading || !data) {
    return (
      <div className="flex flex-col gap-2 px-4 py-4">
        <Skeleton className="h-5 w-64" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }

  // Read back from the freshly-fetched list, so every refetch reaches the open modal.
  const open = data.users.find((u) => u.id === openId) ?? null;

  const s = data.summary;

  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          { label: 'People', value: s.users.toLocaleString(), hint: `${s.admins} admin${s.admins === 1 ? '' : 's'}` },
          { label: 'With 2FA', value: `${s.withTwoFactor}/${s.users}`, hint: s.withTwoFactor < s.users ? `${s.users - s.withTwoFactor} unprotected` : 'all protected' },
          { label: 'Suspended', value: String(s.disabled), hint: s.disabled ? 'data retained' : 'none' },
          { label: 'Mail stored', value: bytes(s.storageBytes), hint: `${s.messages.toLocaleString()} messages` },
        ].map((c) => (
          <div key={c.label} className="rounded-[12px] bg-fill px-3 py-2.5">
            <div className="text-[0.6875rem] font-semibold tracking-wide text-fg-3 uppercase">{c.label}</div>
            <div className="text-lg leading-tight font-semibold text-fg">{c.value}</div>
            <div className="text-xs text-fg-3">{c.hint}</div>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input className="min-w-[14rem] flex-1" leftIcon={<Search />} placeholder="Search by name or email" value={query} onChange={(e) => setQuery(e.target.value)} />
        <div className="flex items-center gap-0.5 rounded-full bg-fill p-0.5">
          {(['all', 'admins', 'suspended', 'unprotected'] as const).map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              className={cn('rounded-full px-3 py-1 text-[0.8125rem] font-medium capitalize transition-colors', filter === f ? 'bg-glass-strong text-fg' : 'text-fg-2 hover:text-fg')}
            >
              {f}
            </button>
          ))}
        </div>
      </div>

      <ul className="flex flex-col gap-1.5">
        {shown.map((u) => (
          <li key={u.id}>
            <button
              type="button"
              onClick={() => setOpenId(u.id)}
              className="flex w-full items-center gap-3 rounded-[12px] border border-separator px-3.5 py-3 text-left transition-colors hover:bg-fill-hover"
            >
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-[0.9375rem] font-semibold text-fg">{u.name}</span>
                  {u.role === 'admin' && <Badge tone="accent">Admin</Badge>}
                  {u.disabled && <Badge tone="danger">Suspended</Badge>}
                  {u.id === me?.id && <Badge>You</Badge>}
                  {u.mfa.factors === 0 ? (
                    <Badge tone="warning">No 2FA</Badge>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs text-success" title={`${u.mfa.factors} sign-in method${u.mfa.factors === 1 ? '' : 's'}`}>
                      <ShieldCheck className="size-3.5" /> 2FA{u.mfa.factors > 1 ? ` ×${u.mfa.factors}` : ''}
                    </span>
                  )}
                </span>
                <span className="block truncate text-[0.8125rem] text-fg-2">{u.email}</span>
                <span className="block text-xs text-fg-3">
                  {u.usage.accounts} mailbox{u.usage.accounts === 1 ? '' : 'es'} · {u.usage.messages.toLocaleString()} messages · {bytes(u.usage.storageBytes)}
                  {u.sessions > 0 ? ` · ${u.sessions} signed-in device${u.sessions === 1 ? '' : 's'}` : ''}
                </span>
              </span>
              <span className="shrink-0 text-right text-xs text-fg-3">
                {u.lastLoginAt ? timeAgo(u.lastLoginAt) : 'never signed in'}
              </span>
            </button>
          </li>
        ))}
        {shown.length === 0 && <li className="px-1 py-6 text-center text-[0.8125rem] text-fg-2">Nobody matches that.</li>}
      </ul>

      <UserDetail
        user={open}
        onClose={() => setOpenId(null)}
        onSuspend={(u) => {
          setOpenId(null);
          if (u.disabled) suspend.mutate({ id: u.id, disabled: false });
          else setSuspending(u);
        }}
        onAct={(u, what) => act.mutate({ id: u.id, what })}
        onDelete={confirmDelete}
        isSelf={open?.id === me?.id}
        busy={act.isPending}
        {...(onEdit ? { onEdit: (u: AdminUser) => { setOpenId(null); onEdit(u); } } : {})}
      />

      <Modal
        open={!!suspending}
        onClose={closeSuspend}
        title={`Suspend ${suspending?.name ?? ''}`}
        description="They can't sign in and their mail stops syncing. Nothing is deleted, and you can undo this at any time."
      >
        <div className="flex flex-col gap-4 px-7 py-5">
          <Field label="Reason" htmlFor="suspend-reason" hint="Recorded against the account, so the decision has an author and a date.">
            <Input id="suspend-reason" autoFocus value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. left the organisation" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={closeSuspend}>
              Cancel
            </Button>
            <Button variant="danger" loading={suspend.isPending} onClick={() => suspending && suspend.mutate({ id: suspending.id, disabled: true, reason })}>
              Suspend
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function UserDetail({
  user,
  onClose,
  onSuspend,
  onAct,
  onDelete,
  onEdit,
  isSelf,
  busy,
}: {
  user: AdminUser | null;
  onClose: () => void;
  onSuspend: (u: AdminUser) => void;
  onAct: (u: AdminUser, what: 'sign-out' | 'mfa-reset') => void;
  onDelete: (u: AdminUser) => void;
  onEdit?: (u: AdminUser) => void;
  isSelf: boolean;
  busy: boolean;
}) {
  const { data: log } = useQuery({
    queryKey: qk.adminAuthLog(user?.id ?? ''),
    queryFn: () => get<AuthLogEntry[]>(`/users/${user!.id}/auth-log`),
    enabled: !!user,
    staleTime: 10_000,
  });

  if (!user) return null;

  return (
    <Modal open onClose={onClose} title={user.name} description={user.email}>
      <div className="flex max-h-[70vh] flex-col gap-4 overflow-auto px-7 py-5">
        {user.disabled && user.suspension && (
          <div className="rounded-[10px] bg-danger/10 px-3 py-2 text-[0.8125rem] text-fg-2">
            Suspended {timeAgo(user.suspension.at)}
            {user.suspension.reason ? ` — ${user.suspension.reason}` : ''}
          </div>
        )}

        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[0.8125rem]">
          <dt className="text-fg-3">Role</dt>
          <dd className="text-fg capitalize">{user.role}</dd>
          <dt className="text-fg-3">Member since</dt>
          <dd className="text-fg">{formatFullDate(user.createdAt).replace(/ at .*/, '')}</dd>
          <dt className="text-fg-3">Last sign-in</dt>
          <dd className="text-fg">{user.lastLoginAt ? timeAgo(user.lastLoginAt) : 'Never'}</dd>
          <dt className="text-fg-3">Two-factor</dt>
          <dd className="text-fg">
            {user.mfa.factors === 0 ? (user.mfa.required ? 'Required, none set up' : 'Not set up') : `${user.mfa.factors} method${user.mfa.factors === 1 ? '' : 's'}, ${user.mfa.recoveryCodes} recovery codes`}
          </dd>
          <dt className="text-fg-3">Mailboxes</dt>
          <dd className="text-fg">{user.usage.accounts}</dd>
          <dt className="text-fg-3">Mail stored</dt>
          <dd className="text-fg">
            {user.usage.messages.toLocaleString()} messages · {bytes(user.usage.storageBytes)}
          </dd>
        </dl>

        <div className="flex flex-wrap gap-2">
          {onEdit && (
            <Button size="sm" variant="secondary" onClick={() => onEdit(user)}>
              Edit details
            </Button>
          )}
          <Button size="sm" variant="secondary" icon={<LogOut className="size-4" />} disabled={busy || user.sessions === 0} onClick={() => onAct(user, 'sign-out')}>
            Sign out {user.sessions > 0 ? `(${user.sessions})` : 'everywhere'}
          </Button>
          <Button size="sm" variant="secondary" icon={<KeyRound className="size-4" />} disabled={busy || user.mfa.factors === 0} onClick={() => onAct(user, 'mfa-reset')}>
            Clear sign-in methods
          </Button>
          {/* The server refuses both of these on yourself; not offering them is clearer than a rejection. */}
          {!isSelf && (
            <Button size="sm" variant={user.disabled ? 'secondary' : 'danger'} icon={<UserX className="size-4" />} onClick={() => onSuspend(user)}>
              {user.disabled ? 'Restore account' : 'Suspend'}
            </Button>
          )}
          {!isSelf && (
            <Button size="sm" variant="danger" icon={<Trash2 className="size-4" />} disabled={busy} onClick={() => onDelete(user)}>
              Delete
            </Button>
          )}
        </div>

        <p className="flex items-start gap-1.5 text-xs leading-relaxed text-fg-3">
          <ShieldAlert className="mt-px size-3.5 shrink-0" />
          You can see how much mail this account holds, never what it says. Clearing someone's sign-in methods is
          recorded and blocks an administrator from setting their password for 24 hours.
        </p>

        <div>
          <h4 className="mb-1.5 text-[0.6875rem] font-semibold tracking-wide text-fg-3 uppercase">Sign-in activity</h4>
          {!log?.length ? (
            <p className="text-[0.8125rem] text-fg-3">Nothing recorded yet.</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {log.slice(0, 25).map((e, i) => (
                <li key={`${e.at}-${i}`} className="flex items-baseline justify-between gap-3 text-[0.8125rem]">
                  <span className="min-w-0 text-fg-2">
                    {EVENTS[e.event] ?? e.event}
                    {e.detail ? <span className="text-fg-3"> — {e.detail}</span> : null}
                  </span>
                  <span className="shrink-0 text-xs whitespace-nowrap text-fg-3" title={formatFullDate(e.at)}>
                    {timeAgo(e.at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}
