import { memo, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Archive,
  BadgeCheck,
  ChevronLeft,
  CornerUpLeft,
  Filter,
  Flag,
  FolderInput,
  Forward,
  Lock,
  LockOpen,
  Mail,
  MailOpen,
  MoreHorizontal,
  Paperclip,
  PenLine,
  Reply,
  ReplyAll,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { Account, Address, MessageDetail } from '@shared/types';
import { Avatar, Badge, IconButton, MenuItem, MenuSeparator, Popover, Spinner } from '@/components/ui';
import { useQuery } from '@tanstack/react-query';
import { get } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { useAccounts } from '@/lib/hooks';
import { useComposer, useSettingsModal } from '@/lib/stores';
import { cn, displayName, formatAddress, formatFullDate, formatListDate } from '@/lib/utils';
import { AttachmentList, visibleAttachments, type AttachmentRef } from './AttachmentList';
import { EmailBody } from './EmailBody';
import { FolderPickerList } from './FolderPicker';
import { targetFromMessage, type MailCommands } from './mailApi';
import { springs } from './motion';
import { MessageExtraMenu, MessageExtras, readerLanguage } from '@/features/organize/MessageExtras';
import { SenderPhones } from '@/features/contacts/SenderPhones';

export interface MessageCardProps {
  message: MessageDetail;
  expanded: boolean;
  onToggle: () => void;
  account?: Account;
  /** Show more recipients / reply-all when the message had several */
  commands: MailCommands;
  blockRemoteImages: boolean;
  bodyTheme: 'paper' | 'adaptive';
  activeAttachmentId?: string | null;
  onOpenAttachment: (ref: AttachmentRef) => void;
  /** Rendered after the body and attachments (AI assist, briefing, calendar) */
  assist?: ReactNode;
  folderName?: string;
}

function names(list: Address[], max = 3) {
  const n = list.map((a) => displayName(a));
  return n.length > max ? `${n.slice(0, max).join(', ')} +${n.length - max}` : n.join(', ');
}

function MessageCardImpl({ message: m, expanded, onToggle, account, commands, blockRemoteImages, bodyTheme, activeAttachmentId, onOpenAttachment, assist, folderName }: MessageCardProps) {
  const openComposer = useComposer((s) => s.openComposer);
  const [details, setDetails] = useState(false);
  const [translateTo, setTranslateTo] = useState<string | null>(null);
  // Oversized messages, and history still arriving, are stored without a body so that opening a conversation never
  // waits on the mail server. The one you actually open is fetched here, and only once.
  const { data: fetched } = useQuery({
    queryKey: qk.message(m.id),
    queryFn: ({ signal }) => get<MessageDetail>(`/messages/${encodeURIComponent(m.id)}`, undefined, signal),
    enabled: expanded && !!m.bodyPending,
    staleTime: Infinity,
  });
  const body = m.bodyPending && fetched ? fetched : m;
  const pendingBody = !!m.bodyPending && !fetched;
  const outgoing = m.isOutgoing;
  const { data: allAccounts } = useAccounts();
  // For mail sent between two of the user's own accounts, name the account it was sent FROM, not the mailbox it sits in.
  const fromAccount = useMemo(
    () => allAccounts?.find((a) => a.email.toLowerCase() === m.from.address.toLowerCase()) ?? account,
    [allAccounts, m.from.address, account],
  );
  const attachments = useMemo(() => visibleAttachments(m), [m]);
  const recipientCount = m.to.length + m.cc.length;
  const sender = outgoing ? 'You' : displayName(m.from) || '(unknown sender)';

  const reply = (mode: 'reply' | 'replyAll' | 'forward') => openComposer({ mode, relatedMessageId: m.id, accountId: m.accountId });

  if (!expanded) {
    return (
      <motion.button
        layout="position"
        type="button"
        onClick={onToggle}
        className={cn(
          'group flex w-full items-center gap-3 rounded-[18px] px-4 py-3 text-left transition-colors',
          outgoing ? 'bg-accent-soft hover:shadow-[inset_0_0_0_1px_var(--accent-soft)]' : 'bg-fill hover:bg-fill-hover',
        )}
        aria-expanded={false}
      >
        <Avatar name={outgoing ? (fromAccount?.displayName ?? m.from.name) : m.from.name} email={m.from.address} size={32} />
        <span className="flex w-40 shrink-0 items-center gap-1.5 truncate">
          <span className={cn('truncate text-sm text-fg', m.seen ? 'font-medium' : 'font-semibold')}>{sender}</span>
          {!m.seen && <span className="size-1.5 shrink-0 rounded-full bg-accent" aria-label="Unread" />}
        </span>
        <span className="min-w-0 flex-1 truncate text-[0.8125rem] text-fg-2">{m.snippet || '(no preview)'}</span>
        {m.attachments.length > 0 && <Paperclip className="size-3.5 shrink-0 text-fg-3" />}
        {m.flagged && <Flag className="size-3.5 shrink-0 fill-current text-warning" />}
        <span className="shrink-0 text-xs text-fg-3 tabular-nums">{formatListDate(m.date)}</span>
      </motion.button>
    );
  }

  const target = targetFromMessage(m);

  return (
    <motion.article
      layout="position"
      transition={springs.snappy}
      className={cn('scroll-mt-20 rounded-[22px] p-2 sm:p-2.5', outgoing ? 'bg-accent-soft' : 'bg-fill')}
      data-message-id={m.id}
    >
      {/* header */}
      <header className="flex items-start gap-3 px-2.5 pt-2 pb-3">
        <button type="button" onClick={onToggle} className="mt-0.5 shrink-0 rounded-full" aria-label="Collapse message">
          <Avatar name={outgoing ? (fromAccount?.displayName ?? m.from.name) : m.from.name} email={m.from.address} size={40} />
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-[0.9375rem] font-semibold text-fg">{sender}</span>
            {!outgoing && <span className="truncate text-[0.8125rem] text-fg-3">{m.from.address}</span>}
            {outgoing && (
              <Badge tone="accent" icon={<CornerUpLeft />}>
                Sent{fromAccount ? ` from ${fromAccount.email}` : ''}
              </Badge>
            )}
          </div>
          <button type="button" onClick={() => setDetails((d) => !d)} className="mt-0.5 flex max-w-full items-center gap-1 text-left text-[0.8125rem] text-fg-2 hover:text-fg" aria-expanded={details}>
            <span className="truncate">
              to {m.to.length ? names(m.to) : 'undisclosed recipients'}
              {m.cc.length > 0 && ` · cc ${names(m.cc, 2)}`}
            </span>
            <ChevronLeft className={cn('size-3 shrink-0 text-fg-3 transition-transform', details ? 'rotate-90' : '-rotate-90')} />
          </button>
          <SecurityBadges message={m} />
          <SenderPhones message={m} bodyReady={!pendingBody} />
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <time className="text-xs whitespace-nowrap text-fg-3" dateTime={new Date(m.date).toISOString()} title={formatFullDate(m.date)}>
            {formatListDate(m.date)}
          </time>
          <div className="flex items-center">
            {m.isDraft ? (
              <IconButton
                label="Continue editing"
                size="sm"
                onClick={() =>
                  openComposer({
                    mode: 'new',
                    accountId: m.accountId,
                    to: m.to,
                    cc: m.cc,
                    bcc: m.bcc,
                    subject: m.subject,
                    html: m.html ?? (m.text ? `<p>${m.text.replace(/</g, '&lt;').replace(/\n/g, '<br>')}</p>` : ''),
                    replacesMessageId: m.id,
                    // Keep the draft's files: real attachments plus inline images its body still references.
                    attachments: m.attachments
                      .filter((a) => !a.inline || (a.contentId && (m.html ?? '').includes(a.contentId.replace(/^<|>$/g, ''))))
                      .map((a) => ({ messageId: m.id, attachmentId: a.id, filename: a.filename, size: a.size, contentType: a.contentType })),
                  })
                }
              >
                <PenLine />
              </IconButton>
            ) : (
              <>
                <IconButton label="Reply (R)" size="sm" onClick={() => reply('reply')}>
                  <Reply />
                </IconButton>
                {recipientCount > 1 && (
                  <IconButton label="Reply all (A)" size="sm" onClick={() => reply('replyAll')}>
                    <ReplyAll />
                  </IconButton>
                )}
                <IconButton label="Forward (F)" size="sm" onClick={() => reply('forward')}>
                  <Forward />
                </IconButton>
              </>
            )}
            <Popover
              align="end"
              width={250}
              trigger={({ toggle, ref, open }) => (
                <IconButton ref={ref} label="More actions" size="sm" onClick={toggle} active={open}>
                  <MoreHorizontal />
                </IconButton>
              )}
            >
              {(close) => (
                <>
                  <MessageMenu message={m} commands={commands} close={close} onReply={reply} target={target} />
                  <MessageExtraMenu message={m} close={close} onTranslate={() => setTranslateTo(readerLanguage())} />
                </>
              )}
            </Popover>
          </div>
        </div>
      </header>

      <AnimatePresence initial={false}>
        {details && (
          <motion.dl
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={springs.panel}
            className="mx-2.5 mb-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 overflow-hidden rounded-xl bg-glass-strong px-3.5 py-2.5 text-[0.8125rem]"
          >
            <DetailRow label="From" value={formatAddress(m.from)} />
            {m.replyTo.length > 0 && <DetailRow label="Reply-to" value={m.replyTo.map(formatAddress).join(', ')} />}
            <DetailRow label="To" value={m.to.map(formatAddress).join(', ') || '—'} />
            {m.cc.length > 0 && <DetailRow label="Cc" value={m.cc.map(formatAddress).join(', ')} />}
            {m.bcc.length > 0 && <DetailRow label="Bcc" value={m.bcc.map(formatAddress).join(', ')} />}
            <DetailRow label="Date" value={formatFullDate(m.date)} />
            {account && <DetailRow label="Account" value={`${account.displayName ? `${account.displayName} · ` : ''}${account.email}${folderName ? ` · ${folderName}` : ''}`} />}
          </motion.dl>
        )}
      </AnimatePresence>

      {m.isSpam && !outgoing && (
        <div className="mx-0.5 mb-2.5 flex flex-wrap items-center gap-3 rounded-[14px] border border-danger/25 bg-danger/8 px-3.5 py-2.5">
          <ShieldAlert className="size-4.5 shrink-0 text-danger" />
          <div className="min-w-0 flex-1">
            <div className="text-[0.8125rem] font-semibold text-fg">This looks like spam</div>
            <div className="text-xs text-fg-2">
              Be careful with links, attachments and requests for personal information.
            </div>
          </div>
          <button type="button" onClick={() => void commands.remove([target], 'not_spam')} className="h-8 rounded-lg bg-glass-strong px-3 text-[0.8125rem] font-semibold text-fg shadow-[0_0_0_1px_var(--input-border)] hover:bg-fill-hover">
            Not spam
          </button>
        </div>
      )}

      {!m.isDraft && <MessageExtras message={m} translateTo={translateTo} onCloseTranslation={() => setTranslateTo(null)} />}

      <div className="mx-0.5">
        {pendingBody ? (
          <div className="flex items-center gap-2 py-6 text-[0.8125rem] text-fg-3">
            <Spinner size={14} /> Downloading this message…
          </div>
        ) : (
          <EmailBody message={body} blockRemoteImages={blockRemoteImages} bodyTheme={bodyTheme} />
        )}
      </div>

      {attachments.length > 0 && (
        <div className="mx-0.5 mt-3 mb-1">
          <AttachmentList message={m} attachments={attachments} activeId={activeAttachmentId} onOpen={onOpenAttachment} />
        </div>
      )}

      {/* AI help, the briefing card and invite/event suggestions come after the email, so the email is read first. */}
      {assist && <div className="mx-0.5 mt-3 flex flex-col gap-2">{assist}</div>}
    </motion.article>
  );
}

export const MessageCard = memo(MessageCardImpl);

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-fg-3">{label}</dt>
      <dd className="min-w-0 break-words text-fg">{value}</dd>
    </>
  );
}

function SecurityBadges({ message: m }: { message: MessageDetail }) {
  const { pgp, signatureValid, signedBy } = m.security;
  const badges: ReactNode[] = [];
  if (pgp === 'decrypted') badges.push(<Badge key="dec" tone="success" icon={<LockOpen />}>Decrypted</Badge>);
  if (pgp === 'encrypted') badges.push(<Badge key="enc" tone="warning" icon={<Lock />}>Encrypted · key needed</Badge>);
  if (pgp === 'failed') badges.push(<Badge key="fail" tone="danger" icon={<AlertTriangle />}>Couldn’t decrypt</Badge>);
  if (pgp === 'signed' || signatureValid !== undefined) {
    if (signatureValid === false) badges.push(<Badge key="sig" tone="danger" icon={<AlertTriangle />}>Invalid signature</Badge>);
    else if (signatureValid) badges.push(<Badge key="sig" tone="success" icon={<BadgeCheck />}>Signed{signedBy ? ` by ${signedBy}` : ''}</Badge>);
    else badges.push(<Badge key="sig" tone="neutral" icon={<ShieldCheck />}>Signed · unverified</Badge>);
  }
  if (!badges.length) return null;
  return <div className="mt-1.5 flex flex-wrap gap-1">{badges}</div>;
}

function MessageMenu({
  message: m,
  commands,
  close,
  onReply,
  target,
}: {
  message: MessageDetail;
  commands: MailCommands;
  close: () => void;
  onReply: (mode: 'reply' | 'replyAll' | 'forward') => void;
  target: ReturnType<typeof targetFromMessage>;
}) {
  const [view, setView] = useState<'main' | 'move'>('main');
  const openSettings = useSettingsModal((st) => st.openSettings);
  const run = (fn: () => unknown) => () => {
    close();
    void fn();
  };
  if (view === 'move') {
    return (
      <div className="flex flex-col">
        <button type="button" onClick={() => setView('main')} className="flex items-center gap-1 px-2 py-1.5 text-xs font-medium text-fg-2 hover:text-fg">
          <ChevronLeft className="size-3.5" /> Back
        </button>
        <FolderPickerList accountId={m.accountId} excludeFolderId={m.folderId} onPick={(f) => run(() => commands.moveTo([target], f))()} />
      </div>
    );
  }
  return (
    <>
      {!m.isOutgoing && (
        <>
          <MenuItem icon={<Reply />} onClick={run(() => onReply('reply'))} shortcut="R">Reply</MenuItem>
          <MenuItem icon={<ReplyAll />} onClick={run(() => onReply('replyAll'))} shortcut="A">Reply all</MenuItem>
        </>
      )}
      <MenuItem icon={<Forward />} onClick={run(() => onReply('forward'))} shortcut="F">Forward</MenuItem>
      <MenuSeparator />
      <MenuItem icon={m.seen ? <Mail /> : <MailOpen />} onClick={run(() => commands.markRead([target], !m.seen))}>
        Mark as {m.seen ? 'unread' : 'read'}
      </MenuItem>
      <MenuItem icon={<Flag />} onClick={run(() => commands.setFlag([target], !m.flagged))}>
        {m.flagged ? 'Remove flag' : 'Flag'}
      </MenuItem>
      <MenuItem icon={<FolderInput />} onClick={() => setView('move')}>
        Move to folder…
      </MenuItem>
      {!m.isOutgoing && m.from.address && (
        <MenuItem icon={<Filter />} onClick={run(() => openSettings('filters', { new: '1', sender: m.from.address, accountId: m.accountId }))}>
          Create filter from this sender…
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem icon={<Archive />} onClick={run(() => commands.remove([target], 'archive'))}>Archive</MenuItem>
      {m.isSpam ? (
        <MenuItem icon={<ShieldCheck />} onClick={run(() => commands.remove([target], 'not_spam'))}>Not spam</MenuItem>
      ) : (
        <MenuItem icon={<ShieldAlert />} onClick={run(() => commands.remove([target], 'spam'))}>Mark as spam</MenuItem>
      )}
      <MenuItem icon={<Trash2 />} danger onClick={run(() => commands.remove([target], 'trash'))}>Delete</MenuItem>
    </>
  );
}
