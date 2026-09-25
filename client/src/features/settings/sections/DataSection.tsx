import { useEffect, useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Bell, BookUser, Bomb, Download, MailX, Sparkles, TriangleAlert, type LucideIcon } from 'lucide-react';
import { toast } from 'sonner';
import type { FlushRequest, FlushScope } from '@shared/types';
import { Button, buttonClasses, Field, Input, Modal } from '@/components/ui';
import { errorMessage, post } from '@/lib/api';
import { cn } from '@/lib/utils';
import type { SectionProps } from '../SettingsWindow';
import { Callout, ROW_SEPARATOR, SectionPage, SettingsCard, SettingsGroup } from '../components/kit';

interface ScopeMeta {
  scope: FlushScope;
  title: string;
  description: string;
  consequence: string;
  icon: LucideIcon;
  danger?: boolean;
}

const SCOPES: ScopeMeta[] = [
  {
    scope: 'mail',
    title: 'Mail cache',
    description: 'Deletes downloaded messages, attachments and the search index. Your linked accounts stay, and mail re-syncs from the servers.',
    consequence: 'All downloaded mail, attachments and the search index will be removed and re-downloaded from your mail servers. This can take a while for large mailboxes.',
    icon: MailX,
  },
  {
    scope: 'ai',
    title: 'AI data',
    description: 'Clears cached AI responses, learned writing style, reply suggestions and Ask AI conversations.',
    consequence: 'Cached responses, your learned writing style and all Ask AI conversations will be deleted. Suggestions will start learning again from scratch.',
    icon: Sparkles,
  },
  {
    scope: 'contacts',
    title: 'Contacts',
    description: 'Removes your contact book, including notes and favorites. Contacts are rebuilt automatically from new mail.',
    consequence: 'Every contact, note and favorite will be deleted.',
    icon: BookUser,
  },
  {
    scope: 'notifications',
    title: 'Notifications',
    description: 'Clears your notification history. Browser push settings stay as they are.',
    consequence: 'Your notification history will be cleared.',
    icon: Bell,
  },
  {
    scope: 'everything',
    title: 'Everything',
    description: 'Start fresh: removes linked accounts and all of their mail, signatures, filters, contacts, AI data and notifications, and resets your preferences. Your sign-in, OpenPGP keys and connected integrations stay.',
    consequence: 'Every linked account and all data that belongs to your user — mail, signatures, filters, contacts, AI data and notifications — will be permanently deleted, and your preferences reset from this server. Mail on your providers is not touched.',
    icon: Bomb,
    danger: true,
  },
];

export function DataSection(_: SectionProps) {
  const [pending, setPending] = useState<ScopeMeta | null>(null);

  return (
    <SectionPage id="data">
      <Callout tone="warning" title="These actions can’t be undone">
        Flushing only affects <span className="font-medium text-fg">your</span> data on this AuraMail server. Messages stored at Gmail, Outlook or your other providers are never deleted.
      </Callout>

      <SettingsGroup title="Your data">
        <SettingsCard>
          <ExportRow />
        </SettingsCard>
      </SettingsGroup>

      <SettingsGroup title="Clear data">
        <SettingsCard>
          {SCOPES.filter((s) => !s.danger).map((s) => (
            <ScopeRow key={s.scope} meta={s} onFlush={() => setPending(s)} />
          ))}
        </SettingsCard>
      </SettingsGroup>

      <SettingsGroup title="Danger zone">
        <SettingsCard className="border-danger/35">
          {SCOPES.filter((s) => s.danger).map((s) => (
            <ScopeRow key={s.scope} meta={s} onFlush={() => setPending(s)} />
          ))}
        </SettingsCard>
      </SettingsGroup>

      <FlushDialog meta={pending} onClose={() => setPending(null)} />
    </SectionPage>
  );
}

/**
 * Downloading everything we hold.
 *
 * It is a plain link rather than a fetch-then-blob, because the archive can be hundreds of megabytes and the
 * browser's own download manager handles that far better than we would — it streams to disk, shows progress in
 * the place people look for it, and survives this settings window being closed.
 */
function ExportRow() {
  const [started, setStarted] = useState(false);
  return (
    <div className={cn(ROW_SEPARATOR, 'flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 sm:flex-nowrap')}>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-fill-active text-fg-2">
        <Download className="size-[18px]" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-fg">Export everything</div>
        <p className="mt-0.5 text-[0.8125rem] leading-snug text-fg-2">
          A zip of your mail as <span className="font-medium text-fg">mbox</span>, contacts as vCard, your diary as
          iCalendar, and your settings, rules, signatures and AI writing profile as JSON — formats other mail apps
          already read. Attachments aren’t included; they stay with your provider.
        </p>
        {started && (
          <p className="mt-1.5 text-[0.8125rem] text-fg-2">
            Building your archive. A large mailbox takes a minute or two — the download will appear on its own.
          </p>
        )}
      </div>
      <a href="/api/data/export" download className={buttonClasses('secondary', 'md')} onClick={() => setStarted(true)}>
        <Download className="size-4" />
        Download
      </a>
    </div>
  );
}

function ScopeRow({ meta, onFlush }: { meta: ScopeMeta; onFlush: () => void }) {
  const Icon = meta.icon;
  return (
    <div className={cn(ROW_SEPARATOR, 'flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 sm:flex-nowrap')}>
      <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-[10px]', meta.danger ? 'bg-danger text-white' : 'bg-fill-active text-fg-2')}>
        <Icon className="size-[18px]" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-medium text-fg">{meta.title}</div>
        <p className="mt-0.5 text-[0.8125rem] leading-snug text-fg-2">{meta.description}</p>
      </div>
      <Button size="sm" variant={meta.danger ? 'danger' : 'secondary'} onClick={onFlush} className="shrink-0">
        {meta.danger ? 'Flush everything…' : 'Flush…'}
      </Button>
    </div>
  );
}

function FlushDialog({ meta, onClose }: { meta: ScopeMeta | null; onClose: () => void }) {
  const qc = useQueryClient();
  const inputId = useId();
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (meta) {
      setTyped('');
      setError(null);
    }
  }, [meta]);

  const ready = typed.trim() === 'FLUSH';

  const submit = async () => {
    if (!meta || !ready) return;
    setBusy(true);
    setError(null);
    try {
      const body: FlushRequest = { scope: meta.scope, confirm: 'FLUSH' };
      await post('/data/flush', body);
      await qc.invalidateQueries();
      toast.success(meta.scope === 'everything' ? 'All your data was flushed' : `${meta.title} flushed`, {
        description: meta.scope === 'mail' ? 'Mail is re-syncing from your servers.' : meta.scope === 'everything' ? 'Add an account to start fresh.' : undefined,
      });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={!!meta}
      onClose={() => !busy && onClose()}
      size="sm"
      title={meta ? `Flush ${meta.title.toLowerCase()}?` : 'Flush data?'}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" loading={busy} disabled={!ready} onClick={submit}>
            Flush permanently
          </Button>
        </>
      }
    >
      {meta && (
        <form
          className="flex flex-col gap-4 pt-1"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="flex gap-3 rounded-[12px] border border-separator bg-fill px-3.5 py-3">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-danger" />
            <p className="text-[0.8125rem] leading-relaxed text-fg-2">{meta.consequence}</p>
          </div>
          <Field label={<>Type <span className="font-mono font-semibold">FLUSH</span> to confirm</>} htmlFor={inputId} error={error ?? undefined}>
            <Input id={inputId} value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus autoComplete="off" spellCheck={false} className="font-mono tracking-wider" placeholder="FLUSH" />
          </Field>
        </form>
      )}
    </Modal>
  );
}
