import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Archive,
  ArrowDownNarrowWide,
  ArrowUpNarrowWide,
  ChevronLeft,
  CornerDownRight,
  Flag,
  FolderInput,
  Forward,
  Mail,
  MailOpen,
  MessagesSquare,
  PanelRightClose,
  PanelRightOpen,
  Reply,
  ReplyAll,
  ShieldAlert,
  ShieldCheck,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import type { Account, Folder, MessageDetail } from '@shared/types';
import { ApiError, errorMessage } from '@/lib/api';
import { Avatar, Badge, Button, Divider, EmptyState, IconButton, Popover, Skeleton, type BadgeTone } from '@/components/ui';
import { useAccounts, useFolders, useLocalStorage, useSettings, useUpdateSettings } from '@/lib/hooks';
import { useComposer } from '@/lib/stores';
import { CATEGORY_META, cn, displayName, formatListDate } from '@/lib/utils';
import { AiAssist } from './AiAssist';
import { visibleAttachments, type AttachmentRef } from './AttachmentList';
import { AttachmentPreview } from './AttachmentPreview';
import { EventSuggestion } from './EventSuggestion';
import { InviteCard } from './InviteCard';
import { BriefingCard } from './BriefingCard';
import { FolderPickerList } from './FolderPicker';
import { LabelChips, LabelPicker, useLabelMap } from './labels';
import { MessageCard } from './MessageCard';
import { previewThread, replyTarget, useMailCommands, useThread, type ActionTarget, type ListItem } from './mailApi';
import { folderDisplayName, type MailboxKind } from './mailRoutes';
import { springs } from './motion';
import { useElementSize } from './useMailUi';

export interface ThreadViewProps {
  threadId: string;
  /** Message to expand + scroll to (?message=) */
  focusMessageId?: string | null;
  /** Non-conversation mode: show only this message, with a way to reveal the whole thread */
  onlyMessageId?: string | null;
  /** Folder the conversation is viewed from (scopes archive/delete/move) */
  scopeFolderId?: string | null;
  scopeKind?: MailboxKind;
  listItem?: ListItem;
  onClose?: () => void;
  /** Narrow layouts: back to the list */
  onBack?: () => void;
  /** Called right before the conversation leaves the current view */
  onBeforeRemove?: () => void;
  /** Full-screen reading: offers the conversation side panel */
  fullscreen?: boolean;
}

/** Side-by-side preview needs room for both the email and the file; otherwise stack them, or overlay on tiny panes. */
function previewLayout(width: number, height: number): 'side' | 'bottom' | 'overlay' {
  if (width >= 900) return 'side';
  if (height >= 620) return 'bottom';
  return 'overlay';
}

export function ThreadView({ threadId, focusMessageId, onlyMessageId, scopeFolderId, scopeKind, listItem, onClose, onBack, onBeforeRemove, fullscreen }: ThreadViewProps) {
  const { data: thread, isLoading, isError, error, refetch } = useThread(threadId);
  const { data: settings } = useSettings();
  const updateSettings = useUpdateSettings();
  const { data: accounts } = useAccounts();
  const { data: folders } = useFolders();
  const commands = useMailCommands();
  const openComposer = useComposer((s) => s.openComposer);
  const labelMap = useLabelMap();
  const [panelPref, setPanelPref] = useLocalStorage('am.mail.threadPanel', true);
  const [panelActiveId, setPanelActiveId] = useState<string | null>(focusMessageId ?? null);

  const [rootEl, setRootEl] = useState<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const size = useElementSize(rootEl);
  const layout = previewLayout(size.width, size.height);

  const [preview, setPreview] = useState<AttachmentRef | null>(null);
  const [showFull, setShowFull] = useState(!onlyMessageId);
  const [showAll, setShowAll] = useState(false);
  // Expansion: defaults (frozen at first load: latest + unread + focused) overridden by explicit toggles.
  const [explicitOpen, setExplicitOpen] = useState<Set<string>>(() => new Set());
  const [explicitClosed, setExplicitClosed] = useState<Set<string>>(() => new Set());
  const initialOpenRef = useRef<Set<string> | null>(null);

  const accountsById = useMemo(() => new Map<string, Account>((accounts ?? []).map((a) => [a.id, a])), [accounts]);
  const foldersById = useMemo(() => new Map<string, Folder>((folders ?? []).map((f) => [f.id, f])), [folders]);

  /*
   * Between the click and the server's answer, draw the conversation from the row that was clicked.
   *
   * The list row carries an outline — the same messages GET /threads/:id will return, in the same order, under
   * the same de-duplication — so the header, the toolbar and every message row are real from the first frame
   * and nothing moves when the fetch lands. What is missing is the text of the emails, which arrives with it.
   *
   * `thread` stays the only thing anything with an effect is allowed to read (see the mark-as-read effect and
   * the expansion defaults below). This is for drawing, not for deciding.
   */
  const previewDetail = useMemo(() => (listItem && !onlyMessageId ? previewThread(listItem) : null), [listItem, onlyMessageId]);
  const source = thread ?? previewDetail;
  const provisional = !thread && !!previewDetail;
  const allMessages = source?.messages ?? [];
  const messages = useMemo(() => {
    if (showFull || !onlyMessageId) return allMessages;
    const one = allMessages.filter((m) => m.id === onlyMessageId);
    return one.length ? one : allMessages;
  }, [allMessages, showFull, onlyMessageId]);

  if (thread && !initialOpenRef.current) {
    const ids = new Set<string>();
    thread.messages.forEach((m) => !m.seen && ids.add(m.id));
    if (focusMessageId) ids.add(focusMessageId);
    if (onlyMessageId) ids.add(onlyMessageId);
    initialOpenRef.current = ids;
  }
  const lastId = allMessages[allMessages.length - 1]?.id;
  const isExpanded = (id: string) => explicitOpen.has(id) || (!explicitClosed.has(id) && (id === lastId || !!initialOpenRef.current?.has(id)));

  // Scroll the focused message into view once.
  const scrolledRef = useRef(false);
  useEffect(() => {
    if (!thread || scrolledRef.current || !focusMessageId) return;
    scrolledRef.current = true;
    requestAnimationFrame(() => {
      const el = scrollRef.current?.querySelector(`[data-message-id="${CSS.escape(focusMessageId)}"]`);
      el?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    });
  }, [thread, focusMessageId]);

  // Mark as read on open — only when the user opted in (default OFF), after the configured delay.
  const newestFirst = (settings?.reading.threadOrder ?? 'newest') === 'newest';
  const markOnOpen = settings?.reading.markAsReadOnOpen ?? false;
  const delaySeconds = settings?.reading.markAsReadDelaySeconds ?? 0;
  const markedRef = useRef(false);
  const unseenIds = useMemo(() => messages.filter((m) => !m.seen).map((m) => m.id), [messages]);
  const latestIncoming = useMemo(() => replyTarget(thread), [thread]);
  const primary = latestIncoming ?? allMessages[allMessages.length - 1];

  const target: ActionTarget | null = primary
    ? {
        threadId,
        messageId: primary.id,
        folderId: scopeFolderId ?? listItem?.latest.folderId ?? primary.folderId,
        accountId: listItem?.latest.accountId ?? primary.accountId,
        threaded: true,
      }
    : null;

  useEffect(() => {
    // `thread` deliberately, not `source`: marking mail read is an effect, and it waits for the real answer.
    if (!thread || !markOnOpen || markedRef.current || !unseenIds.length || !target) return;
    const t = setTimeout(() => {
      markedRef.current = true;
      void commands.markRead([{ ...target, messageIds: unseenIds }], true, { silent: true });
    }, Math.max(0, delaySeconds) * 1000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [thread, markOnOpen, delaySeconds, unseenIds.join(','), threadId]);

  const toggle = (id: string) => {
    const open = isExpanded(id);
    setExplicitOpen((prev) => {
      const next = new Set(prev);
      if (open) next.delete(id);
      else next.add(id);
      return next;
    });
    setExplicitClosed((prev) => {
      const next = new Set(prev);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const jumpTo = (id: string) => {
    setPanelActiveId(id);
    setShowFull(true);
    setShowAll(true);
    setExplicitOpen((prev) => new Set(prev).add(id));
    setExplicitClosed((prev) => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
    requestAnimationFrame(() => scrollRef.current?.querySelector(`[data-message-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  };

  const openAttachment = useCallback((ref: AttachmentRef) => {
    setPreview((cur) => (cur && cur.message.id === ref.message.id && cur.attachment.id === ref.attachment.id ? null : ref));
  }, []);

  const allAttachments = useMemo<AttachmentRef[]>(() => messages.flatMap((m) => visibleAttachments(m).map((a) => ({ message: m, attachment: a }))), [messages]);

  // Esc closes the attachment preview first.
  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => {
      // Leave Esc alone inside composer windows, dialogs and popovers — they handle it themselves.
      const target = e.target as Element | null;
      if (target?.closest?.('[data-aura-composer], [aria-modal="true"], [data-popover]')) return;
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        setPreview(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [preview]);

  if (isLoading && !previewDetail) return <ThreadSkeleton onClose={onClose} onBack={onBack} />;

  if (isError || (!thread && !previewDetail)) {
    const gone = error instanceof ApiError && error.status === 404;
    return (
      <div className="flex h-full flex-col">
        <div className="flex h-14 shrink-0 items-center gap-1 px-3 hairline-b">
          {onBack && (
            <IconButton label="Back" onClick={onBack}>
              <ChevronLeft />
            </IconButton>
          )}
          <div className="ml-auto">{onClose && <IconButton label="Close" onClick={onClose}><X /></IconButton>}</div>
        </div>
        <EmptyState
          className="flex-1"
          icon={gone ? <MessagesSquare /> : <AlertTriangle />}
          title={gone ? 'This conversation is no longer available' : "Couldn't open this conversation"}
          description={gone ? 'It may have been moved or deleted on another device.' : errorMessage(error)}
          action={!gone ? <Button onClick={() => void refetch()}>Try again</Button> : undefined}
        />
      </div>
    );
  }

  const last = messages[messages.length - 1];
  const anyUnread = messages.some((m) => !m.seen);
  const anyFlagged = messages.some((m) => m.flagged);
  const isTrash = scopeKind === 'trash' || (!!target && foldersById.get(target.folderId)?.specialUse === 'trash');
  const isJunk = scopeKind === 'junk' || (!!target && foldersById.get(target.folderId)?.specialUse === 'junk') || !!primary?.isSpam;
  const category = primary?.category;
  const catMeta = category ? CATEGORY_META[category] : undefined;
  const isFollowUp = listItem?.isFollowUp ?? allMessages.some((m) => m.isFollowUp && !m.isOutgoing);
  const hasOutgoing = allMessages.some((m) => m.isOutgoing);
  const threadAccounts = [...new Set(allMessages.map((m) => m.accountId))].map((id) => accountsById.get(id)).filter((a): a is Account => !!a);
  const participants = uniqueParticipants(allMessages, accountsById);
  const canReplyAll = !!latestIncoming && latestIncoming.to.length + latestIncoming.cc.length > 1;
  const labelCounts = new Map<string, number>();
  for (const m of allMessages) for (const id of m.labelIds ?? []) labelCounts.set(id, (labelCounts.get(id) ?? 0) + 1);
  const threadLabelIds = [...labelCounts.keys()];
  const appliedLabels = new Set([...labelCounts].filter(([, n]) => n === allMessages.length).map(([id]) => id));
  const partialLabels = new Set([...labelCounts].filter(([, n]) => n < allMessages.length).map(([id]) => id));
  const canShowPanel = !!fullscreen && allMessages.length > 1;
  const showPanel = canShowPanel && panelPref && !preview;

  const removeThread = async (action: 'archive' | 'trash' | 'delete' | 'spam' | 'not_spam') => {
    if (!target) return;
    if (action === 'delete' && !(await commands.confirmDelete([target]))) return;
    onBeforeRemove?.();
    await commands.remove([target], action, { confirmed: true });
  };

  // Reading order. The messages themselves stay in date order everywhere else — this is only how they are laid out.
  const ordered = newestFirst ? [...messages].reverse() : messages;

  // Collapse long middles ("5 earlier messages"). Always keep the two latest and the one that started it, whichever
  // end of the conversation they are rendered at.
  const hidden = new Set<number>();
  if (!showAll && ordered.length >= 5) {
    const keep = new Set([messages[0]?.id, messages[messages.length - 1]?.id, messages[messages.length - 2]?.id]);
    ordered.forEach((m, i) => {
      if (!keep.has(m.id) && !isExpanded(m.id)) hidden.add(i);
    });
    if (hidden.size < 2) hidden.clear();
  }

  const reply = (mode: 'reply' | 'replyAll' | 'forward') => latestIncoming && openComposer({ mode, relatedMessageId: latestIncoming.id, accountId: latestIncoming.accountId });

  const threadColumn = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/* toolbar */}
      <div className="flex h-14 shrink-0 items-center gap-0.5 px-2.5 hairline-b">
        {onBack && (
          <IconButton label="Back to list" onClick={onBack}>
            <ChevronLeft />
          </IconButton>
        )}
        <IconButton label="Archive (E)" onClick={() => void removeThread('archive')}>
          <Archive />
        </IconButton>
        <IconButton label={isTrash ? 'Delete permanently (#)' : 'Delete (#)'} onClick={() => void removeThread(isTrash ? 'delete' : 'trash')}>
          <Trash2 />
        </IconButton>
        {isJunk ? (
          <IconButton label="Not spam" onClick={() => void removeThread('not_spam')}>
            <ShieldCheck />
          </IconButton>
        ) : (
          <IconButton label="Mark as spam" onClick={() => void removeThread('spam')}>
            <ShieldAlert />
          </IconButton>
        )}
        <Popover
          width={280}
          trigger={({ toggle, ref, open }) => (
            <IconButton ref={ref} label="Move to folder" onClick={toggle} active={open}>
              <FolderInput />
            </IconButton>
          )}
        >
          {(close) => (
            <FolderPickerList
              accountId={target?.accountId ?? null}
              excludeFolderId={target?.folderId}
              onPick={(folder) => {
                close();
                if (!target) return;
                onBeforeRemove?.();
                void commands.moveTo([target], folder);
              }}
            />
          )}
        </Popover>
        <Divider vertical className="mx-1.5 h-5 self-center" />
        <Button
          variant="ghost"
          size="sm"
          icon={anyUnread ? <MailOpen className="size-4" /> : <Mail className="size-4" />}
          onClick={() => {
            if (!target) return;
            if (anyUnread) void commands.markRead([{ ...target, messageIds: unseenIds }], true);
            else void commands.markRead([{ ...target, messageIds: [primary!.id] }], false);
          }}
          title="Toggle read (U)"
        >
          {anyUnread ? 'Mark as read' : 'Mark as unread'}
        </Button>
        <IconButton
          label={anyFlagged ? 'Remove flag (S)' : 'Flag (S)'}
          active={anyFlagged}
          className={anyFlagged ? 'text-warning hover:text-warning' : undefined}
          onClick={() => target && void commands.setFlag([anyFlagged ? target : { ...target, messageIds: [primary!.id] }], !anyFlagged)}
        >
          <Flag className={anyFlagged ? 'fill-current' : undefined} />
        </IconButton>
        <Popover
          width={260}
          trigger={({ toggle, ref, open }) => (
            <IconButton ref={ref} label="Label (L)" onClick={toggle} active={open} data-label-button>
              <Tag />
            </IconButton>
          )}
        >
          <LabelPicker applied={appliedLabels} partial={partialLabels} onToggle={(label, add) => target && void commands.setLabel([target], label.id, add)} />
        </Popover>
        <div className="ml-auto flex items-center gap-0.5">
          {allMessages.length > 1 && (
            <IconButton
              label={newestFirst ? 'Newest message first — switch to oldest first' : 'Oldest message first — switch to newest first'}
              onClick={() => updateSettings.mutate({ reading: { threadOrder: newestFirst ? 'oldest' : 'newest' } })}
            >
              {newestFirst ? <ArrowDownNarrowWide /> : <ArrowUpNarrowWide />}
            </IconButton>
          )}
          {canShowPanel && (
            <IconButton label={panelPref ? 'Hide conversation panel' : 'Show conversation panel'} active={panelPref} onClick={() => setPanelPref(!panelPref)}>
              {panelPref ? <PanelRightClose /> : <PanelRightOpen />}
            </IconButton>
          )}
          {onClose && (
            <IconButton label="Close (Esc)" onClick={onClose}>
              <X />
            </IconButton>
          )}
        </div>
      </div>

      {/* conversation */}
      <div ref={scrollRef} tabIndex={-1} className="scroll-area min-h-0 flex-1 outline-none">
        <div className="mx-auto w-full max-w-[800px] px-5 pt-7 pb-16 sm:px-8">
          <header className="mb-6 px-1">
            <h1 className="text-[1.5rem] leading-[1.2] font-semibold tracking-[-0.02em] text-balance text-fg">{source?.subject || '(no subject)'}</h1>
            <div className="mt-3 flex flex-wrap items-center gap-1.5">
              {catMeta && <Badge tone={catMeta.tone as BadgeTone}>{catMeta.label}</Badge>}
              {settings?.reading.showFollowUpTags !== false && isFollowUp && (
                <Badge tone="accent" icon={<CornerDownRight />}>
                  Follow-up
                </Badge>
              )}
              {allMessages.length > 1 && (
                <Badge tone="neutral" icon={<MessagesSquare />}>
                  {allMessages.length} messages
                </Badge>
              )}
              {hasOutgoing && (
                <Badge tone="success" icon={<Reply />}>
                  You replied
                </Badge>
              )}
              <LabelChips ids={threadLabelIds} labels={labelMap} max={8} />
              {threadAccounts.map((a) => (
                <span key={a.id} className="inline-flex items-center gap-1.5 rounded-md px-1.5 text-xs text-fg-2" title={a.email}>
                  <span className="size-2 rounded-full" style={{ background: a.color }} />
                  {a.email}
                </span>
              ))}
            </div>
            {participants.length > 1 && <p className="mt-2 truncate text-[0.8125rem] text-fg-3">Between {participants.join(', ')}</p>}
          </header>

          {onlyMessageId && !showFull && allMessages.length > 1 && (
            <button
              type="button"
              onClick={() => setShowFull(true)}
              className="mb-4 flex w-full items-center gap-2 rounded-[14px] bg-fill px-4 py-2.5 text-left text-[0.8125rem] font-medium text-fg-2 transition-colors hover:bg-fill-hover hover:text-fg"
            >
              <MessagesSquare className="size-4 text-fg-3" />
              Part of a conversation with {allMessages.length} messages
              <span className="ml-auto text-accent-text">Show all</span>
            </button>
          )}

          <div className="flex flex-col gap-2.5">
            {ordered.map((m, i) => {
              if (hidden.has(i)) {
                if (hidden.has(i - 1)) return null;
                let run = 0;
                while (hidden.has(i + run)) run++;
                return (
                  <button
                    key={`more-${m.id}`}
                    type="button"
                    onClick={() => setShowAll(true)}
                    className="group relative flex items-center justify-center py-1.5"
                    aria-label={`Show ${run} earlier messages`}
                  >
                    <span className="absolute inset-x-6 top-1/2 h-px bg-separator" aria-hidden />
                    <span className="relative inline-flex items-center gap-1.5 rounded-full border border-separator bg-glass-strong px-3 py-1 text-xs font-semibold text-fg-2 shadow-[0_2px_8px_-4px_rgba(15,23,42,0.2)] transition-colors group-hover:text-fg">
                      {run} earlier messages
                    </span>
                  </button>
                );
              }
              const isLast = m.id === last?.id;
              return (
                <MessageCard
                  key={m.id}
                  message={m}
                  expanded={isExpanded(m.id)}
                  onToggle={() => toggle(m.id)}
                  account={accountsById.get(m.accountId)}
                  folderName={foldersById.get(m.folderId) ? folderDisplayName(foldersById.get(m.folderId)!) : undefined}
                  commands={commands}
                  blockRemoteImages={settings?.reading.blockRemoteImages ?? false}
                  bodyTheme={settings?.appearance.emailBodyTheme ?? 'paper'}
                  activeAttachmentId={preview?.message.id === m.id ? preview.attachment.id : null}
                  onOpenAttachment={openAttachment}
                  assist={
                    isLast && !m.isDraft ? (
                      <>
                        <AiAssist message={m} threadId={threadId} messageCount={allMessages.length} />
                        {!m.isOutgoing && <BriefingCard message={m} />}
                        {!m.isOutgoing && <InviteCard message={m} />}
                        {!m.isOutgoing && <EventSuggestion message={m} />}
                      </>
                    ) : undefined
                  }
                />
              );
            })}
          </div>

          {latestIncoming && !latestIncoming.isDraft && (
            <div className="mt-6 flex flex-wrap items-center gap-2 px-1">
              <Button variant="secondary" icon={<Reply className="size-4" />} onClick={() => reply('reply')}>
                Reply
              </Button>
              {canReplyAll && (
                <Button variant="secondary" icon={<ReplyAll className="size-4" />} onClick={() => reply('replyAll')}>
                  Reply all
                </Button>
              )}
              <Button variant="secondary" icon={<Forward className="size-4" />} onClick={() => reply('forward')}>
                Forward
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <motion.div
      ref={setRootEl}
      className={cn('relative flex h-full min-h-0', preview && layout === 'bottom' && 'flex-col')}
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: [0.2, 0.8, 0.2, 1] }}
    >
      {threadColumn}
      <AnimatePresence initial={false}>
        {showPanel && (
          <motion.aside
            key="conversation-panel"
            aria-label="Emails in this conversation"
            className="flex min-h-0 w-[300px] shrink-0 flex-col border-l border-separator"
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 24 }}
            transition={springs.panel}
          >
            <div className="flex h-14 shrink-0 items-center px-4 hairline-b">
              <span className="text-sm font-semibold text-fg">In this conversation</span>
              <span className="ml-2 rounded-md bg-fill-active px-1.5 text-[0.6875rem] leading-[1.1rem] font-semibold text-fg-2 tabular-nums">{allMessages.length}</span>
            </div>
            <ol className="scroll-area min-h-0 flex-1 p-2">
              {allMessages.map((m) => {
                const current = m.id === panelActiveId;
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => jumpTo(m.id)}
                      aria-current={current ? 'true' : undefined}
                      className={cn('flex w-full gap-2.5 rounded-[12px] px-2.5 py-2 text-left transition-colors', current ? 'bg-accent-soft' : 'hover:bg-fill-hover')}
                    >
                      <span className="relative mt-0.5 shrink-0">
                        <Avatar name={m.from.name} email={m.from.address} size={28} />
                        {!m.seen && <span className="absolute -top-0.5 -left-0.5 size-2.5 rounded-full bg-accent shadow-[0_0_0_2px_var(--glass-strong)]" aria-label="Unread" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline gap-2">
                          <span className={cn('min-w-0 flex-1 truncate text-[0.8125rem] leading-5', m.seen ? 'font-medium text-fg-2' : 'font-semibold text-fg')}>
                            {m.isOutgoing ? 'You' : displayName(m.from) || m.from.address}
                          </span>
                          <time className="shrink-0 text-[0.6875rem] text-fg-3 tabular-nums" dateTime={new Date(m.date).toISOString()}>
                            {formatListDate(m.date)}
                          </time>
                        </span>
                        <span className="line-clamp-2 text-xs leading-[1.05rem] text-fg-2 break-words">{m.snippet || m.subject || 'No preview'}</span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </motion.aside>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {preview &&
          (layout === 'side' ? (
            <motion.aside
              key="preview-side"
              className="flex min-h-0 shrink-0 flex-col border-l border-separator"
              style={{ width: 'min(760px, max(380px, 48%))' }}
              initial={{ opacity: 0, x: 28 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: 28 }}
              transition={springs.panel}
            >
              <AttachmentPreview target={preview} siblings={allAttachments} onNavigate={setPreview} onClose={() => setPreview(null)} />
            </motion.aside>
          ) : layout === 'bottom' ? (
            <motion.aside
              key="preview-bottom"
              className="flex min-h-0 shrink-0 flex-col border-t border-separator"
              style={{ height: '56%' }}
              initial={{ opacity: 0, y: 28 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 28 }}
              transition={springs.panel}
            >
              <AttachmentPreview target={preview} siblings={allAttachments} onNavigate={setPreview} onClose={() => setPreview(null)} />
            </motion.aside>
          ) : (
            <motion.div
              key="preview-overlay"
              className="glass-strong absolute inset-0 z-20 flex flex-col overflow-hidden rounded-[var(--radius-xl)]"
              initial={{ opacity: 0, y: 24, scale: 0.985 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 24, scale: 0.985 }}
              transition={springs.panel}
            >
              <AttachmentPreview target={preview} siblings={allAttachments} onNavigate={setPreview} onClose={() => setPreview(null)} />
            </motion.div>
          ))}
      </AnimatePresence>
    </motion.div>
  );
}

function uniqueParticipants(messages: MessageDetail[], accounts: Map<string, Account>): string[] {
  const own = new Set([...accounts.values()].map((a) => a.email.toLowerCase()));
  const seen = new Map<string, string>();
  let you = false;
  for (const m of messages) {
    for (const a of [m.from, ...m.to, ...m.cc]) {
      const key = a.address.toLowerCase();
      if (own.has(key)) {
        you = true;
        continue;
      }
      if (!seen.has(key)) seen.set(key, displayName(a).split(' ')[0] || a.address);
    }
  }
  const list = [...seen.values()];
  if (you) list.push('you');
  return list.length > 6 ? [...list.slice(0, 5), `${list.length - 5} others`] : list;
}

function ThreadSkeleton({ onClose, onBack }: { onClose?: () => void; onBack?: () => void }) {
  return (
    <div className="flex h-full flex-col" aria-busy>
      <div className="flex h-14 shrink-0 items-center gap-2 px-3 hairline-b">
        {onBack && (
          <IconButton label="Back" onClick={onBack}>
            <ChevronLeft />
          </IconButton>
        )}
        <Skeleton className="h-7 w-7 rounded-lg" />
        <Skeleton className="h-7 w-7 rounded-lg" />
        <Skeleton className="h-7 w-7 rounded-lg" />
        <div className="ml-auto">{onClose && <IconButton label="Close" onClick={onClose}><X /></IconButton>}</div>
      </div>
      <div className="mx-auto w-full max-w-[800px] px-8 pt-8">
        <Skeleton className="h-7 w-2/3" />
        <div className="mt-3 flex gap-2">
          <Skeleton className="h-5 w-16" />
          <Skeleton className="h-5 w-24" />
        </div>
        <div className={cn('mt-7 rounded-[22px] bg-fill p-4')}>
          <div className="flex items-center gap-3">
            <Skeleton className="size-10 rounded-full" />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-3.5 w-40" />
              <Skeleton className="h-3 w-56" />
            </div>
          </div>
          <div className="mt-4 flex flex-col gap-2.5 rounded-[18px] bg-paper p-6">
            <Skeleton className="h-3.5 w-full bg-[rgba(17,19,24,0.08)]" />
            <Skeleton className="h-3.5 w-5/6 bg-[rgba(17,19,24,0.08)]" />
            <Skeleton className="h-3.5 w-4/6 bg-[rgba(17,19,24,0.08)]" />
          </div>
        </div>
      </div>
    </div>
  );
}
