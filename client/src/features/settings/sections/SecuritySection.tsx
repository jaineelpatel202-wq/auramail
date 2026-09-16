import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { Copy, Download, FileKey2, FingerprintPattern, HardDriveDownload, KeyRound, LockKeyhole, Plus, ShieldCheck, Trash2, Upload, UserRoundCheck } from 'lucide-react';
import { toast } from 'sonner';
import type { PgpKey } from '@shared/types';
import { Badge, Button, EmptyState, Field, IconButton, Input, Modal, Select, Textarea, useConfirm } from '@/components/ui';
import { api, del, errorMessage, post } from '@/lib/api';
import { useAccounts, useCurrentUser } from '@/lib/hooks';
import { qk } from '@/lib/queryKeys';
import { cn, formatFullDate, timeAgo } from '@/lib/utils';
import type { SectionProps } from '../SettingsWindow';
import { usePgpKeys } from '../data';
import { copyText, LoadError, PasswordInput, ROW_SEPARATOR, RowsSkeleton, SectionPage, SettingsCard, SettingsGroup, spring } from '../components/kit';

export function formatFingerprint(fp: string) {
  const clean = fp.replace(/[^0-9a-f]/gi, '').toUpperCase();
  const groups = clean.match(/.{1,4}/g) ?? [];
  return groups.length > 5 ? `${groups.slice(0, 5).join(' ')}  ${groups.slice(5).join(' ')}` : groups.join(' ');
}

async function fetchPublicKey(key: PgpKey) {
  return api<string>(`/security/keys/${key.id}/public`);
}

export function SecuritySection(_: SectionProps) {
  const keys = usePgpKeys();
  const [generateOpen, setGenerateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const own = (keys.data ?? []).filter((k) => k.kind === 'own');
  const contacts = (keys.data ?? []).filter((k) => k.kind === 'contact');

  return (
    <SectionPage id="security">
      <div className="grid gap-3 md:grid-cols-2">
        <ExplainerCard icon={<HardDriveDownload />} title="Encrypted at rest" tint="success">
          Every message, attachment, contact and setting is stored encrypted with <span className="font-medium text-fg">AES-256-GCM</span> using a key unique to your user. Search uses a private blind index.
        </ExplainerCard>
        <ExplainerCard icon={<LockKeyhole />} title="End-to-end with OpenPGP" tint="accent">
          Encrypt mail so only recipients holding the private key can read it, sign outgoing messages, and automatically decrypt and verify mail sent to you.
        </ExplainerCard>
      </div>

      {keys.isLoading ? (
        <RowsSkeleton rows={2} />
      ) : keys.error ? (
        <LoadError error={keys.error} onRetry={() => keys.refetch()} what="your encryption keys" />
      ) : (
        <>
          <SettingsGroup
            title="Your keys"
            description="Your private key decrypts mail sent to you. Share the public key so people can encrypt to you."
            actions={
              <Button size="sm" variant={own.length ? 'secondary' : 'primary'} icon={<Plus className="size-3.5" />} onClick={() => setGenerateOpen(true)}>
                Generate key pair
              </Button>
            }
          >
            <SettingsCard>
              {own.length === 0 ? (
                <EmptyState icon={<KeyRound />} title="No key pair yet" description="Generate one for each address you want to receive encrypted mail on." className="py-10" />
              ) : (
                <AnimatePresence initial={false}>
                  {own.map((k) => (
                    <KeyRow key={k.id} pgpKey={k} />
                  ))}
                </AnimatePresence>
              )}
            </SettingsCard>
          </SettingsGroup>

          <SettingsGroup
            title="Contacts’ public keys"
            description="Mail to these people can be encrypted end-to-end."
            actions={
              <Button size="sm" icon={<Upload className="size-3.5" />} onClick={() => setImportOpen(true)}>
                Import public key
              </Button>
            }
          >
            <SettingsCard>
              {contacts.length === 0 ? (
                <p className="px-4 py-4 text-[0.8125rem] text-fg-3">No contact keys yet. Import a key someone shared with you — keys attached to incoming signed mail can also appear here.</p>
              ) : (
                <AnimatePresence initial={false}>
                  {contacts.map((k) => (
                    <KeyRow key={k.id} pgpKey={k} />
                  ))}
                </AnimatePresence>
              )}
            </SettingsCard>
          </SettingsGroup>
        </>
      )}

      <GenerateKeyModal open={generateOpen} onClose={() => setGenerateOpen(false)} />
      <ImportKeyModal open={importOpen} onClose={() => setImportOpen(false)} />
    </SectionPage>
  );
}

function ExplainerCard({ icon, title, children, tint }: { icon: React.ReactNode; title: string; children: React.ReactNode; tint: 'success' | 'accent' }) {
  return (
    <SettingsCard className="flex gap-3.5 px-4 py-4">
      <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-[11px] [&_svg]:size-5', tint === 'success' ? 'bg-fill-active text-success' : 'bg-accent-soft text-accent-text')}>{icon}</span>
      <div className="min-w-0">
        <div className="text-sm font-semibold text-fg">{title}</div>
        <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-fg-2">{children}</p>
      </div>
    </SettingsCard>
  );
}

function KeyRow({ pgpKey: k }: { pgpKey: PgpKey }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<'copy' | 'download' | null>(null);
  const expired = k.expiresAt !== null && k.expiresAt < Date.now();

  const download = async () => {
    setBusy('download');
    try {
      const armored = await fetchPublicKey(k);
      const blob = new Blob([armored], { type: 'application/pgp-keys' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${k.email.replace(/[^a-z0-9@._-]/gi, '_')}-public.asc`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      toast.error('Couldn’t export the public key', { description: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const copy = async () => {
    setBusy('copy');
    try {
      await copyText(await fetchPublicKey(k), 'Public key copied');
    } catch (err) {
      toast.error('Couldn’t copy the public key', { description: errorMessage(err) });
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: `Delete the key for ${k.email}?`,
      description:
        k.kind === 'own' && k.hasPrivate
          ? 'Without this private key you won’t be able to read mail that was encrypted to it — including messages you already received. Export a backup first if unsure.'
          : 'You won’t be able to encrypt mail to this contact until you import their key again.',
      confirmLabel: 'Delete key',
      danger: true,
    });
    if (!ok) return;
    try {
      await del(`/security/keys/${k.id}`);
      qc.setQueryData<PgpKey[]>(qk.pgpKeys, (prev) => prev?.filter((x) => x.id !== k.id));
      toast.success('Key deleted');
    } catch (err) {
      toast.error('Couldn’t delete the key', { description: errorMessage(err) });
    }
  };

  return (
    <motion.div layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, height: 0 }} transition={spring} className={ROW_SEPARATOR}>
      <div className="flex flex-wrap items-start gap-3.5 px-4 py-3.5 sm:flex-nowrap">
        <span className={cn('mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full', k.kind === 'own' ? 'bg-accent-soft text-accent-text' : 'bg-fill-active text-fg-2')}>
          {k.kind === 'own' ? <FileKey2 className="size-[18px]" /> : <UserRoundCheck className="size-[18px]" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-semibold text-fg">{k.name || k.email}</span>
            {k.name && <span className="truncate text-[0.8125rem] text-fg-2">{k.email}</span>}
            {k.hasPrivate && <Badge tone="accent">Private key</Badge>}
            {expired && <Badge tone="danger">Expired</Badge>}
          </div>
          <div className="mt-1 flex items-center gap-1.5 font-mono text-xs tracking-wide text-fg-2" title={k.fingerprint}>
            <FingerprintPattern className="size-3.5 shrink-0 text-fg-3" />
            <span className="break-all">{formatFingerprint(k.fingerprint)}</span>
          </div>
          <div className="mt-1 text-xs text-fg-3">
            {k.algorithm} · Created {formatFullDate(k.createdAt).replace(/ at .*/, '')} · {k.expiresAt ? (expired ? `Expired ${timeAgo(k.expiresAt)}` : `Expires ${timeAgo(k.expiresAt)}`) : 'Never expires'}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <IconButton label="Copy public key" size="sm" onClick={copy} disabled={busy !== null}>
            <Copy />
          </IconButton>
          <IconButton label="Download public key (.asc)" size="sm" onClick={download} disabled={busy !== null}>
            <Download />
          </IconButton>
          <IconButton label="Delete key" size="sm" onClick={remove} className="hover:text-danger!">
            <Trash2 />
          </IconButton>
        </div>
      </div>
    </motion.div>
  );
}

function GenerateKeyModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const user = useCurrentUser();
  const { data: accounts = [] } = useAccounts();
  const qc = useQueryClient();
  const ids = { name: useId(), email: useId(), pass: useId(), confirm: useId() };
  const options = useMemo(() => {
    const list = accounts.map((a) => ({ email: a.email, accountId: a.id as string | null, label: a.displayName ? `${a.email} (${a.displayName})` : a.email }));
    if (user && !list.some((o) => o.email.toLowerCase() === user.email.toLowerCase())) list.push({ email: user.email, accountId: null, label: `${user.email} (sign-in email)` });
    return list;
  }, [accounts, user]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [confirmPass, setConfirmPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setName(user?.name ?? '');
    setEmail(options[0]?.email ?? '');
    setPassphrase('');
    setConfirmPass('');
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const submit = async () => {
    if (!name.trim() || !email) return setError('Enter a name and choose an address');
    if (passphrase !== confirmPass) return setError('Passphrases don’t match');
    setBusy(true);
    setError(null);
    try {
      const option = options.find((o) => o.email === email);
      const key = await post<PgpKey>('/security/keys/generate', { name: name.trim(), email, accountId: option?.accountId ?? undefined, passphrase: passphrase || undefined });
      qc.setQueryData<PgpKey[]>(qk.pgpKeys, (prev) => (prev ? [...prev, key] : [key]));
      qc.invalidateQueries({ queryKey: qk.pgpKeys });
      toast.success('Key pair generated', { description: `${key.email} · ${formatFingerprint(key.fingerprint).slice(0, 24)}…` });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      size="md"
      title="Generate a key pair"
      description="Creates a modern OpenPGP key (Curve25519) stored encrypted on this server."
      footer={
        <>
          {error && <span className="mr-auto text-[0.8125rem] font-medium text-danger">{error}</span>}
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={submit} icon={<KeyRound className="size-4" />}>
            {busy ? 'Generating…' : 'Generate'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 pt-1">
        <Field label="Name on the key" htmlFor={ids.name}>
          <Input id={ids.name} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </Field>
        <Field label="Email address" htmlFor={ids.email} hint="Pick one of your linked accounts.">
          <Select id={ids.email} value={email} onChange={(e) => setEmail(e.target.value)}>
            {options.map((o) => (
              <option key={o.email} value={o.email}>
                {o.label}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Passphrase (optional)" htmlFor={ids.pass} hint="Adds a second lock on the private key.">
            <PasswordInput id={ids.pass} value={passphrase} onChange={(e) => setPassphrase(e.target.value)} autoComplete="new-password" />
          </Field>
          <Field label="Confirm passphrase" htmlFor={ids.confirm} error={confirmPass && passphrase !== confirmPass ? 'Doesn’t match' : undefined}>
            <PasswordInput id={ids.confirm} value={confirmPass} onChange={(e) => setConfirmPass(e.target.value)} autoComplete="new-password" disabled={!passphrase} />
          </Field>
        </div>
        <div className="flex gap-2.5 rounded-[12px] border border-separator bg-fill px-3.5 py-3 text-[0.8125rem] text-fg-2">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" />
          If you set a passphrase, you’ll need it to decrypt mail. It can’t be recovered if you forget it.
        </div>
      </div>
    </Modal>
  );
}

function ImportKeyModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [armored, setArmored] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setArmored('');
      setError(null);
    }
  }, [open]);

  const looksValid = /-----BEGIN PGP PUBLIC KEY BLOCK-----/.test(armored);

  const submit = async () => {
    if (!armored.trim()) return setError('Paste a public key first');
    if (/PRIVATE KEY BLOCK/.test(armored)) return setError('That’s a private key. Only import public keys from your contacts.');
    setBusy(true);
    setError(null);
    try {
      const key = await post<PgpKey>('/security/keys/import', { armored: armored.trim() });
      qc.invalidateQueries({ queryKey: qk.pgpKeys });
      toast.success('Public key imported', { description: key.email });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      size="md"
      title="Import a public key"
      description="Paste the armored key or choose an .asc file someone shared with you."
      footer={
        <>
          {error && <span className="mr-auto text-[0.8125rem] font-medium text-danger">{error}</span>}
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="primary" loading={busy} onClick={submit} disabled={!armored.trim()}>
            Import key
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3 pt-1">
        <Textarea
          value={armored}
          onChange={(e) => setArmored(e.target.value)}
          placeholder={'-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n…\n-----END PGP PUBLIC KEY BLOCK-----'}
          spellCheck={false}
          aria-label="Armored public key"
          className="min-h-[220px] font-mono text-xs leading-relaxed"
        />
        <div className="flex items-center justify-between gap-3">
          <span className={cn('text-xs', armored && !looksValid ? 'text-warning' : 'text-fg-3')}>{armored ? (looksValid ? 'Looks like a public key block.' : 'Doesn’t look like an armored public key.') : 'Nothing pasted yet.'}</span>
          <input
            ref={fileRef}
            type="file"
            accept=".asc,.gpg,.pub,.txt,application/pgp-keys,text/plain"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (file) setArmored(await file.text());
              e.target.value = '';
            }}
          />
          <Button size="sm" icon={<Upload className="size-3.5" />} onClick={() => fileRef.current?.click()}>
            Choose file…
          </Button>
        </div>
      </div>
    </Modal>
  );
}
