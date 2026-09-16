import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import { Globe, Pencil, Plus, Signature as SignatureIcon, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import type { Account, Signature } from '@shared/types';
import { Badge, Button, EmptyState, IconButton, useConfirm } from '@/components/ui';
import { del, errorMessage } from '@/lib/api';
import { useAccounts } from '@/lib/hooks';
import { qk } from '@/lib/queryKeys';
import { useSettingsModal } from '@/lib/stores';
import type { SectionProps } from '../SettingsWindow';
import { useSignatures } from '../data';
import { LoadError, ROW_SEPARATOR, RowsSkeleton, SectionPage, SettingsCard, SettingsGroup, spring } from '../components/kit';
import { htmlToPlainText } from '../components/HtmlPreview';
import { SignatureEditor, type SignatureDraftSeed } from '../components/SignatureEditor';

export function SignaturesSection({ params }: SectionProps) {
  const signatures = useSignatures();
  const { data: accounts = [] } = useAccounts();
  const [seed, setSeed] = useState<SignatureDraftSeed | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);

  const openEditor = (s: SignatureDraftSeed) => {
    setSeed(s);
    setEditorOpen(true);
  };

  // Deep links: { signatureId } edits, { new: '1', accountId? } creates.
  useEffect(() => {
    if (params.new === '1') openEditor({ accountId: params.accountId ?? null });
    if (params.signatureId && signatures.data) {
      const sig = signatures.data.find((s) => s.id === params.signatureId);
      if (sig) openEditor({ signature: sig });
    }
    if (params.new || (params.signatureId && signatures.data)) useSettingsModal.setState({ params: {} });
  }, [params.new, params.accountId, params.signatureId, signatures.data]);

  const groups = useMemo(() => {
    const list = signatures.data ?? [];
    const out: { account: Account | null; items: Signature[] }[] = [{ account: null, items: list.filter((s) => !s.accountId) }];
    for (const a of accounts) out.push({ account: a, items: list.filter((s) => s.accountId === a.id) });
    // Signatures pointing at an account that no longer exists
    const orphans = list.filter((s) => s.accountId && !accounts.some((a) => a.id === s.accountId));
    if (orphans.length && accounts.length) out[0].items.push(...orphans);
    return out;
  }, [signatures.data, accounts]);

  const total = signatures.data?.length ?? 0;

  return (
    <SectionPage
      id="signatures"
      actions={
        total > 0 && (
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => openEditor({ accountId: null })}>
            New signature
          </Button>
        )
      }
    >
      {signatures.isLoading ? (
        <RowsSkeleton rows={3} />
      ) : signatures.error ? (
        <LoadError error={signatures.error} onRetry={() => signatures.refetch()} what="signatures" />
      ) : total === 0 ? (
        <SettingsCard>
          <EmptyState
            icon={<SignatureIcon />}
            title="No signatures yet"
            description="Create one for all accounts, or a different signature for each account. You can paste HTML from any signature generator."
            action={
              <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => openEditor({ accountId: null })}>
                Create signature
              </Button>
            }
            className="py-14"
          />
        </SettingsCard>
      ) : (
        groups.map((g) => (
          <SettingsGroup
            key={g.account?.id ?? 'all'}
            title={
              <span className="flex items-center gap-2">
                {g.account ? <span className="size-2.5 rounded-full" style={{ background: g.account.color }} /> : <Globe className="size-3.5 text-fg-2" />}
                {g.account ? g.account.displayName || g.account.email : 'All accounts'}
                {g.account && g.account.displayName && <span className="font-normal text-fg-3">{g.account.email}</span>}
              </span>
            }
            actions={
              <Button size="xs" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => openEditor({ accountId: g.account?.id ?? null })}>
                Add
              </Button>
            }
          >
            <SettingsCard>
              {g.items.length === 0 ? (
                <p className="px-4 py-4 text-[0.8125rem] text-fg-3">{g.account ? 'Uses the “All accounts” signatures.' : 'No shared signatures — each account uses its own.'}</p>
              ) : (
                <AnimatePresence initial={false}>
                  {g.items.map((s) => (
                    <SignatureRow key={s.id} signature={s} onEdit={() => openEditor({ signature: s })} />
                  ))}
                </AnimatePresence>
              )}
            </SettingsCard>
          </SettingsGroup>
        ))
      )}

      <SignatureEditor open={editorOpen} seed={seed} accounts={accounts} onClose={() => setEditorOpen(false)} />
    </SectionPage>
  );
}

function SignatureRow({ signature, onEdit }: { signature: Signature; onEdit: () => void }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const text = useMemo(() => htmlToPlainText(signature.html), [signature.html]);

  const remove = async () => {
    if (!(await confirm({ title: `Delete “${signature.name}”?`, description: 'Messages you already sent keep their signature.', confirmLabel: 'Delete', danger: true }))) return;
    try {
      await del(`/signatures/${signature.id}`);
      qc.setQueryData<Signature[]>(qk.signatures, (prev) => prev?.filter((s) => s.id !== signature.id));
      toast.success('Signature deleted');
    } catch (err) {
      toast.error('Couldn’t delete the signature', { description: errorMessage(err) });
    }
  };

  return (
    <motion.div layout="position" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, height: 0 }} transition={spring} className={`${ROW_SEPARATOR} group`}>
      <div className="flex items-center gap-3 px-4 py-3">
        <button type="button" onClick={onEdit} className="flex min-w-0 flex-1 flex-col items-start gap-0.5 text-left">
          <span className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-fg">{signature.name}</span>
            {signature.isDefaultNew && <Badge tone="accent">Default · new</Badge>}
            {signature.isDefaultReply && <Badge tone="accent">Default · replies</Badge>}
          </span>
          <span className="line-clamp-1 max-w-full text-[0.8125rem] text-fg-2">{text || 'Image or empty signature'}</span>
        </button>
        <div className="flex items-center gap-0.5">
          <IconButton label={`Edit ${signature.name}`} size="sm" onClick={onEdit}>
            <Pencil />
          </IconButton>
          <IconButton label={`Delete ${signature.name}`} size="sm" onClick={remove} className="hover:text-danger!">
            <Trash2 />
          </IconButton>
        </div>
      </div>
    </motion.div>
  );
}
