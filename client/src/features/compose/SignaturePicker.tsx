import { useRef, useState } from 'react';
import { Check, Settings2, Signature as SignatureIcon, X } from 'lucide-react';
import type { Signature } from '@shared/types';
import { MenuItem, MenuLabel, MenuSeparator } from '@/components/ui';
import { cn } from '@/lib/utils';
import { Floating } from './Floating';
import { signaturesForAccount } from './composeUtils';

export function SignaturePicker({
  signatures,
  accountId,
  getCurrentId,
  onPick,
  onManage,
  loading,
}: {
  signatures: Signature[];
  accountId: string | null;
  getCurrentId: () => string | null;
  onPick: (sig: Signature | null) => void;
  onManage: () => void;
  loading?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const anchor = useRef<HTMLButtonElement>(null);
  const available = signaturesForAccount(signatures, accountId);
  const accountSigs = available.filter((s) => s.accountId);
  const globalSigs = available.filter((s) => !s.accountId);

  const toggle = () => {
    if (!open) setCurrentId(getCurrentId());
    setOpen((o) => !o);
  };

  const pick = (sig: Signature | null) => {
    onPick(sig);
    setOpen(false);
  };

  const row = (s: Signature) => (
    <MenuItem key={s.id} icon={currentId === s.id ? <Check /> : <span className="block size-4" />} onClick={() => pick(s)} active={currentId === s.id}>
      <span className="flex items-center gap-2">
        <span className="truncate">{s.name}</span>
        {(s.isDefaultNew || s.isDefaultReply) && (
          <span className="shrink-0 text-[0.6875rem] font-medium text-fg-3">
            {s.isDefaultNew && s.isDefaultReply ? 'Default' : s.isDefaultNew ? 'Default · new' : 'Default · replies'}
          </span>
        )}
      </span>
    </MenuItem>
  );

  return (
    <>
      <button
        ref={anchor}
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Signature"
        className={cn(
          'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[10px] px-2 text-[0.8125rem] font-medium text-fg-2 transition-colors hover:bg-fill-hover hover:text-fg [&_svg]:size-4',
          open && 'bg-accent-soft text-accent-text hover:bg-accent-soft hover:text-accent-text',
        )}
      >
        <SignatureIcon strokeWidth={1.9} />
        <span className="hidden @xl:inline">Signature</span>
      </button>
      <Floating open={open} onClose={() => setOpen(false)} anchorRef={anchor} align="end" width={280}>
        {loading ? (
          <div className="px-3 py-3 text-sm text-fg-2">Loading signatures…</div>
        ) : available.length === 0 ? (
          <div className="flex flex-col gap-1 px-3 py-3">
            <p className="text-sm font-medium text-fg">No signatures yet</p>
            <p className="text-[0.8125rem] leading-snug text-fg-2">Create one — you can paste HTML and it renders directly in your messages.</p>
          </div>
        ) : (
          <>
            {accountSigs.length > 0 && <MenuLabel>This account</MenuLabel>}
            {accountSigs.map(row)}
            {globalSigs.length > 0 && <MenuLabel>All accounts</MenuLabel>}
            {globalSigs.map(row)}
            <MenuSeparator />
            <MenuItem icon={<X />} onClick={() => pick(null)} disabled={!currentId}>
              No signature
            </MenuItem>
          </>
        )}
        <MenuSeparator />
        <MenuItem
          icon={<Settings2 />}
          onClick={() => {
            setOpen(false);
            onManage();
          }}
        >
          Manage signatures…
        </MenuItem>
      </Floating>
    </>
  );
}
