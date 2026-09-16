import { useEffect, useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Copy, Pencil, RefreshCw, ShieldCheck, Trash2, UserPlus, Users as UsersIcon } from 'lucide-react';
import { toast } from 'sonner';
import type { Role, User, UserInput, UserPatch } from '@shared/types';
import { Avatar, Badge, Button, EmptyState, Field, IconButton, Input, Modal, SegmentedControl, Switch, useConfirm } from '@/components/ui';
import { del, errorMessage, patch, post } from '@/lib/api';
import { useCurrentUser } from '@/lib/hooks';
import { qk } from '@/lib/queryKeys';
import { cn, isValidEmail, timeAgo } from '@/lib/utils';
import type { SectionProps } from '../SettingsWindow';
import { useUsers } from '../data';
import { Callout, copyText, LoadError, PasswordInput, ROW_SEPARATOR, RowsSkeleton, SectionPage, SettingsCard, spring } from '../components/kit';
import { passwordStrength, StrengthMeter } from './ProfileSection';

export function generatePassword(length = 14) {
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const digits = '23456789';
  const symbols = '-_.!@#';
  const all = lower + upper + digits + symbols;
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => all[b % all.length]);
  // Guarantee every class is present.
  const pick = (set: string, i: number) => set[bytes[i] % set.length];
  chars[0] = pick(lower, 0);
  chars[1] = pick(upper, 1);
  chars[2] = pick(digits, 2);
  chars[3] = pick(symbols, 3);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = bytes[i] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export function UsersSection(_: SectionProps) {
  const me = useCurrentUser();
  const isAdmin = me?.role === 'admin';
  const users = useUsers(isAdmin);
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<User | null>(null);

  if (!isAdmin) {
    return (
      <SectionPage id="users">
        <SettingsCard>
          <EmptyState icon={<ShieldCheck />} title="Administrators only" description="Ask an administrator if you need an account for someone else." className="py-12" />
        </SettingsCard>
      </SectionPage>
    );
  }

  const list = [...(users.data ?? [])].sort((a, b) => (a.id === me?.id ? -1 : b.id === me?.id ? 1 : a.name.localeCompare(b.name)));

  return (
    <SectionPage
      id="users"
      actions={
        <Button variant="primary" icon={<UserPlus className="size-4" />} onClick={() => setCreateOpen(true)}>
          Create user
        </Button>
      }
    >
      <Callout icon={<ShieldCheck />} tone="success" title="Every user is fully separate">
        Each person gets their own linked accounts, mail, contacts, filters, AI data and settings — encrypted with a key unique to them. Administrators can’t read other users’ mail.
      </Callout>

      {users.isLoading ? (
        <RowsSkeleton rows={3} />
      ) : users.error ? (
        <LoadError error={users.error} onRetry={() => users.refetch()} what="users" />
      ) : list.length === 0 ? (
        <SettingsCard>
          <EmptyState icon={<UsersIcon />} title="No users" className="py-12" />
        </SettingsCard>
      ) : (
        <SettingsCard>
          <div className="hidden grid-cols-[minmax(0,1fr)_110px_100px_130px_76px] gap-4 px-4 pt-3 pb-2 text-[0.6875rem] font-semibold tracking-[0.02em] text-fg-3 md:grid" aria-hidden>
            <span>User</span>
            <span>Role</span>
            <span>Status</span>
            <span>Last sign-in</span>
            <span />
          </div>
          <ul aria-label="Users">
            <AnimatePresence initial={false}>
              {list.map((u) => (
                <UserRow key={u.id} user={u} isMe={u.id === me?.id} onEdit={() => setEditing(u)} />
              ))}
            </AnimatePresence>
          </ul>
        </SettingsCard>
      )}

      <CreateUserModal open={createOpen} onClose={() => setCreateOpen(false)} />
      <EditUserModal user={editing} isMe={editing?.id === me?.id} onClose={() => setEditing(null)} />
    </SectionPage>
  );
}

function UserRow({ user, isMe, onEdit }: { user: User; isMe: boolean; onEdit: () => void }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const remove = async () => {
    const ok = await confirm({
      title: `Delete ${user.name}?`,
      description: `This permanently deletes ${user.email}’s sign-in and all of their data on this server — linked accounts, downloaded mail, contacts and settings. Mail on their providers isn’t touched.`,
      confirmLabel: 'Delete user',
      danger: true,
    });
    if (!ok) return;
    try {
      await del(`/users/${user.id}`);
      qc.setQueryData<User[]>(qk.users, (prev) => prev?.filter((u) => u.id !== user.id));
      toast.success('User deleted', { description: user.email });
    } catch (err) {
      toast.error('Couldn’t delete the user', { description: errorMessage(err) });
    }
  };

  return (
    <motion.li layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, height: 0 }} transition={spring} className={ROW_SEPARATOR}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 md:grid-cols-[minmax(0,1fr)_110px_100px_130px_76px]">
        <div className="flex min-w-0 items-center gap-3">
          <Avatar name={user.name} email={user.email} size={36} />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-semibold text-fg">{user.name}</span>
              {isMe && <Badge tone="accent">You</Badge>}
            </div>
            <div className="truncate text-[0.8125rem] text-fg-2">{user.email}</div>
          </div>
        </div>
        <div className="hidden md:block">
          <Badge tone={user.role === 'admin' ? 'accent' : 'neutral'}>{user.role === 'admin' ? 'Admin' : 'User'}</Badge>
        </div>
        <div className="hidden md:block">
          <span className={cn('inline-flex items-center gap-1.5 text-[0.8125rem] font-medium', user.disabled ? 'text-danger' : 'text-fg-2')}>
            <span className={cn('size-2 rounded-full', user.disabled ? 'bg-danger' : 'bg-success')} />
            {user.disabled ? 'Disabled' : 'Active'}
          </span>
        </div>
        <div className="hidden text-[0.8125rem] text-fg-2 md:block">{user.lastLoginAt ? timeAgo(user.lastLoginAt) : <span className="text-fg-3">Never</span>}</div>
        <div className="flex items-center justify-end gap-0.5">
          <IconButton label={`Edit ${user.name}`} size="sm" onClick={onEdit}>
            <Pencil />
          </IconButton>
          <IconButton label={isMe ? 'You can’t delete yourself' : `Delete ${user.name}`} size="sm" onClick={remove} disabled={isMe} className="hover:text-danger!">
            <Trash2 />
          </IconButton>
        </div>
        <div className="col-span-2 flex flex-wrap items-center gap-2 text-xs text-fg-3 md:hidden">
          <Badge tone={user.role === 'admin' ? 'accent' : 'neutral'}>{user.role === 'admin' ? 'Admin' : 'User'}</Badge>
          <span>{user.disabled ? 'Disabled' : 'Active'}</span>·<span>{user.lastLoginAt ? `Signed in ${timeAgo(user.lastLoginAt)}` : 'Never signed in'}</span>
        </div>
      </div>
    </motion.li>
  );
}

function RolePicker({ value, onChange, disabled }: { value: Role; onChange: (r: Role) => void; disabled?: boolean }) {
  if (disabled) {
    return (
      <div>
        <Badge tone={value === 'admin' ? 'accent' : 'neutral'}>{value === 'admin' ? 'Administrator' : 'User'}</Badge>
      </div>
    );
  }
  return (
    <SegmentedControl
      value={value}
      onChange={onChange}
      options={[
        { value: 'user', label: 'User' },
        { value: 'admin', label: 'Administrator' },
      ]}
    />
  );
}

function CreateUserModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const ids = { name: useId(), email: useId(), pw: useId() };
  const [form, setForm] = useState<UserInput>({ name: '', email: '', password: '', role: 'user' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ user: User; password: string } | null>(null);

  useEffect(() => {
    if (!open) return;
    setForm({ name: '', email: '', password: generatePassword(), role: 'user' });
    setError(null);
    setCreated(null);
  }, [open]);

  const strength = passwordStrength(form.password);
  const valid = form.name.trim() && isValidEmail(form.email) && !strength.problem;

  const submit = async () => {
    if (!valid) return setError(!form.name.trim() ? 'Enter a name' : !isValidEmail(form.email) ? 'Enter a valid email address' : strength.problem);
    setBusy(true);
    setError(null);
    try {
      const user = await post<User>('/users', { ...form, name: form.name.trim(), email: form.email.trim() });
      qc.setQueryData<User[]>(qk.users, (prev) => (prev ? [...prev, user] : [user]));
      qc.invalidateQueries({ queryKey: qk.users });
      setCreated({ user, password: form.password });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const credentials = created ? `AuraMail sign-in\nURL: ${window.location.origin}\nEmail: ${created.user.email}\nTemporary password: ${created.password}` : '';

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      size="md"
      title={created ? 'User created' : 'Create a user'}
      description={created ? 'Share these sign-in details privately. Ask them to change the password after signing in.' : 'They’ll sign in with this email and temporary password.'}
      footer={
        created ? (
          <>
            <Button icon={<Copy className="size-4" />} onClick={() => copyText(credentials, 'Sign-in details copied')}>
              Copy sign-in details
            </Button>
            <Button variant="primary" onClick={onClose}>
              Done
            </Button>
          </>
        ) : (
          <>
            {error && <span className="mr-auto text-[0.8125rem] font-medium text-danger">{error}</span>}
            <Button variant="ghost" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} onClick={submit} icon={<UserPlus className="size-4" />}>
              Create user
            </Button>
          </>
        )
      }
    >
      <AnimatePresence mode="wait" initial={false}>
        {created ? (
          <motion.div key="done" initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} transition={spring} className="flex flex-col gap-4 pt-1">
            <div className="flex items-center gap-3 rounded-[14px] border border-separator bg-fill px-4 py-3.5">
              <Avatar name={created.user.name} email={created.user.email} size={40} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-fg">{created.user.name}</div>
                <div className="truncate text-[0.8125rem] text-fg-2">{created.user.email}</div>
              </div>
              <span className="flex size-7 items-center justify-center rounded-full bg-success text-white">
                <Check className="size-4" strokeWidth={3} />
              </span>
            </div>
            <Field label="Temporary password">
              <div className="flex items-center gap-2 rounded-[10px] border border-input-border bg-input py-1 pr-1 pl-3">
                <code className="min-w-0 flex-1 truncate font-mono text-sm text-fg select-all">{created.password}</code>
                <Button size="xs" variant="ghost" icon={<Copy className="size-3.5" />} onClick={() => copyText(created.password, 'Password copied')}>
                  Copy
                </Button>
              </div>
            </Field>
          </motion.div>
        ) : (
          <motion.div key="form" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="flex flex-col gap-4 pt-1">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Full name" htmlFor={ids.name}>
                <Input id={ids.name} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus autoComplete="off" />
              </Field>
              <Field label="Sign-in email" htmlFor={ids.email} error={form.email && !isValidEmail(form.email) ? 'Not a valid email address' : undefined}>
                <Input id={ids.email} type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} autoComplete="off" spellCheck={false} />
              </Field>
            </div>
            <Field label="Temporary password" htmlFor={ids.pw}>
              <div className="flex gap-2">
                <PasswordInput id={ids.pw} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className="flex-1 font-mono" autoComplete="new-password" />
                <IconButton label="Generate a new password" variant="glass" onClick={() => setForm({ ...form, password: generatePassword() })}>
                  <RefreshCw />
                </IconButton>
                <IconButton label="Copy password" variant="glass" onClick={() => copyText(form.password, 'Password copied')}>
                  <Copy />
                </IconButton>
              </div>
              <StrengthMeter password={form.password} />
            </Field>
            <Field label="Role" hint={form.role === 'admin' ? 'Can manage users and server-wide integrations.' : 'Manages only their own mail and settings.'}>
              <RolePicker value={form.role} onChange={(role) => setForm({ ...form, role })} />
            </Field>
          </motion.div>
        )}
      </AnimatePresence>
    </Modal>
  );
}

function EditUserModal({ user, isMe, onClose }: { user: User | null; isMe: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const ids = { name: useId(), email: useId(), pw: useId(), disabled: useId() };
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('user');
  const [disabled, setDisabled] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    setName(user.name);
    setEmail(user.email);
    setRole(user.role);
    setDisabled(user.disabled);
    setResetting(false);
    setPassword('');
    setError(null);
  }, [user]);

  const submit = async () => {
    if (!user) return;
    const body: UserPatch = {};
    if (name.trim() !== user.name) body.name = name.trim();
    if (email.trim() !== user.email) body.email = email.trim();
    if (role !== user.role) body.role = role;
    if (disabled !== user.disabled) body.disabled = disabled;
    if (resetting && password) {
      const problem = passwordStrength(password).problem;
      if (problem) return setError(problem);
      body.password = password;
    }
    if (!name.trim()) return setError('Name can’t be empty');
    if (!isValidEmail(email)) return setError('Enter a valid email address');
    if (!Object.keys(body).length) return onClose();
    setBusy(true);
    setError(null);
    try {
      const next = await patch<User>(`/users/${user.id}`, body);
      qc.setQueryData<User[]>(qk.users, (prev) => prev?.map((u) => (u.id === next.id ? next : u)));
      if (isMe) qc.invalidateQueries({ queryKey: qk.auth });
      toast.success('User updated', { description: body.password ? 'The new password is active immediately.' : next.email });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={!!user}
      onClose={() => !busy && onClose()}
      size="md"
      title={user ? `Edit ${user.name}` : 'Edit user'}
      footer={
        <>
          {error && <span className="mr-auto text-[0.8125rem] font-medium text-danger">{error}</span>}
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={submit}>
            Save changes
          </Button>
        </>
      }
    >
      {user && (
        <div className="flex flex-col gap-4 pt-1">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Full name" htmlFor={ids.name}>
              <Input id={ids.name} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Sign-in email" htmlFor={ids.email}>
              <Input id={ids.email} type="email" value={email} onChange={(e) => setEmail(e.target.value)} spellCheck={false} />
            </Field>
          </div>
          <Field label="Role" hint={isMe ? 'You can’t change your own role.' : undefined}>
            <RolePicker value={role} onChange={setRole} disabled={isMe} />
          </Field>
          <div className="flex items-start justify-between gap-6 rounded-[14px] border border-separator bg-fill px-4 py-3">
            <label htmlFor={ids.disabled} className="flex flex-col gap-0.5">
              <span className={cn('text-sm font-medium', isMe ? 'text-fg-2' : 'text-fg')}>Disable sign-in</span>
              <span className={cn('text-[0.8125rem]', isMe ? 'text-fg-3' : 'text-fg-2')}>{isMe ? 'You can’t disable yourself.' : 'Blocks sign-in and pauses their mail sync. Their data is kept.'}</span>
            </label>
            <Switch id={ids.disabled} checked={disabled} onChange={setDisabled} disabled={isMe} />
          </div>
          <div className="rounded-[14px] border border-separator bg-fill px-4 py-3">
            {!resetting ? (
              <div className="flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium text-fg">Password</div>
                  <div className="text-[0.8125rem] text-fg-2">Set a new temporary password if they’re locked out.</div>
                </div>
                <Button
                  size="sm"
                  onClick={() => {
                    setResetting(true);
                    setPassword(generatePassword());
                  }}
                >
                  Reset password
                </Button>
              </div>
            ) : (
              <Field label="New temporary password" htmlFor={ids.pw}>
                <div className="flex gap-2">
                  <PasswordInput id={ids.pw} value={password} onChange={(e) => setPassword(e.target.value)} className="flex-1 font-mono" autoComplete="new-password" />
                  <IconButton label="Generate a new password" variant="glass" onClick={() => setPassword(generatePassword())}>
                    <RefreshCw />
                  </IconButton>
                  <IconButton label="Copy password" variant="glass" onClick={() => copyText(password, 'Password copied')}>
                    <Copy />
                  </IconButton>
                </div>
                <StrengthMeter password={password} />
              </Field>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
