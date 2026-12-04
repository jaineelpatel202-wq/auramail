import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { AnimatePresence, animate, motion } from 'motion/react';
import { toast } from 'sonner';
import {
  BadgeCheck,
  Check,
  ChevronDown,
  ChevronUp,
  Forward,
  ImageOff,
  LoaderCircle,
  Lock,
  LockOpen,
  Maximize2,
  Minimize2,
  Minus,
  Paperclip,
  Reply,
  ReplyAll,
  SendHorizontal,
  ShieldAlert,
  Sparkles,
  SquarePen,
  Trash2,
  TriangleAlert,
  UploadCloud,
  X,
} from 'lucide-react';
import type { Address, AttachmentMeta, ComposeAttachmentRef, ComposeMode, Draft, ReplySuggestion, SendRequest, SendResponse, Signature, UploadedFile } from '@shared/types';
import { Badge, Button, IconButton, Skeleton, useConfirm } from '@/components/ui';
import { ApiError, del, errorMessage, post, put, uploadFile } from '@/lib/api';
import { useAccounts, useSettings } from '@/lib/hooks';
import { useComposer, useSettingsModal, type ComposerWindow as ComposerWindowModel } from '@/lib/stores';
import { cn, formatFullDate, isValidEmail } from '@/lib/utils';
import { AiPanel, SuggestionChips, type AiAttachmentOption } from './AiPanel';
import { AttachmentBar, CloudAttachButton, RelatedAttachmentsStrip } from './AttachmentBar';
import { AttachmentSidePreview } from './AttachmentSidePreview';
import { EditorToolbar } from './EditorToolbar';
import { composerOverlayOpen } from './Floating';
import { InsertHtmlDialog } from './InsertHtmlDialog';
import { RecipientInput, type RecipientInputHandle } from './RecipientInput';
import { RichEditor, type RichEditorHandle } from './RichEditor';
import { WritingSuggestions } from './WritingSuggestions';
import { useDrafts, usePgpKeys, useRelatedMessage, useReplySuggestions, useSignatures } from './composeApi';
import { localUploadFiles, useComposeLocal } from './composeStore';
import { previewKey, type AttachmentItem, type PreviewTarget } from './composeTypes';
import {
  MAX_UPLOAD_BYTES,
  addressKey,
  buildQuoteHtml,
  buildReplyRecipients,
  composeTitle,
  createEmitter,
  hideRemoteImagesInQuote,
  looksLikeHtml,
  pickDefaultSignature,
  prefixSubject,
  reduceMotionEnabled,
  sanitizeHtml,
  signatureWrapperHtml,
  textToHtml,
  unwrapOutgoingHtml,
  wrapOutgoingHtml,
} from './composeUtils';
import { isBodyEmpty, serializeEditorHtml } from './editorDom';
import { showSendToast } from './undoSend';
import { MessageOptionsButton, ScheduleSendButton, TemplatesButton } from '@/features/organize/ComposeExtras';
import { formatWhen } from '@/features/organize/organizeApi';

const EMPTY_LINE = '<div><br></div>';
const NO_ACCOUNTS: never[] = [];
const NO_SIGNATURES: Signature[] = [];

let keySeq = 0;
const nextKey = () => `att-${Date.now().toString(36)}-${(keySeq++).toString(36)}`;

type SaveState = { status: 'idle' | 'saving' | 'saved' | 'error'; at?: number };

function ModeIcon({ mode, className }: { mode: ComposeMode; className?: string }) {
  const props = { className: cn('size-4', className), strokeWidth: 2 };
  if (mode === 'reply') return <Reply {...props} />;
  if (mode === 'replyAll') return <ReplyAll {...props} />;
  if (mode === 'forward') return <Forward {...props} />;
  return <SquarePen {...props} />;
}

function ToggleChip({ on, onClick, icon, label, title }: { on: boolean; onClick: () => void; icon: ReactNode; label: string; title: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      title={title}
      onClick={onClick}
      className={cn(
        'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] px-2 text-[0.8125rem] font-medium transition-colors [&_svg]:size-4',
        on ? 'bg-success/12 text-success' : 'text-fg-2 hover:bg-fill-hover hover:text-fg',
      )}
    >
      {icon}
      <span className="hidden @2xl:inline">{label}</span>
    </button>
  );
}

function SaveIndicator({ state, onRetry }: { state: SaveState; onRetry: () => void }) {
  if (state.status === 'idle') return null;
  if (state.status === 'saving')
    return (
      <span className="inline-flex shrink-0 items-center gap-1 px-1 text-xs text-fg-3">
        <LoaderCircle className="size-3.5 animate-spin" /> <span className="hidden @md:inline">Saving…</span>
      </span>
    );
  if (state.status === 'error')
    return (
      <button type="button" onClick={onRetry} className="inline-flex shrink-0 items-center gap-1 rounded-md px-1 text-xs font-medium text-danger hover:underline" title="Draft not saved — click to retry">
        <TriangleAlert className="size-3.5" /> <span className="hidden @md:inline">Not saved</span>
      </button>
    );
  return (
    <span className="inline-flex shrink-0 items-center gap-1 px-1 text-xs text-fg-3" title={state.at ? `Draft saved · ${formatFullDate(state.at)}` : 'Draft saved'}>
      <Check className="size-3.5 text-success" strokeWidth={2.4} /> <span className="hidden @md:inline">Saved</span>
    </span>
  );
}

function EditorSkeleton() {
  return (
    <div className="flex flex-col gap-2.5 px-3 py-4">
      <Skeleton className="h-4 w-3/5" />
      <Skeleton className="h-4 w-4/5" />
      <Skeleton className="h-4 w-2/5" />
    </div>
  );
}

export function ComposerWindow({ win }: { win: ComposerWindowModel }) {
  const { id, init, minimized, maximized } = win;
  const closeComposer = useComposer((s) => s.closeComposer);
  const toggleMinimize = useComposer((s) => s.toggleMinimize);
  const toggleMaximize = useComposer((s) => s.toggleMaximize);
  const openSettings = useSettingsModal((s) => s.openSettings);
  const confirm = useConfirm();
  const rememberUpload = useComposeLocal((s) => s.rememberUpload);
  const setUnsaved = useComposeLocal((s) => s.setUnsaved);

  const { data: settings, isLoading: settingsLoading } = useSettings();
  const accountsQ = useAccounts();
  const accounts = accountsQ.data ?? NO_ACCOUNTS;
  const sigQ = useSignatures();
  const signatures = sigQ.data ?? NO_SIGNATURES;

  const restore = init.restore;
  const mode: ComposeMode = restore?.mode ?? init.mode;
  const relatedId = (restore?.relatedMessageId ?? init.relatedMessageId) || null;
  const messageQ = useRelatedMessage(mode !== 'new' ? relatedId : null);
  const message = messageQ.data;
  const needsDraftLookup = !!init.draftId && !restore && !init.html && !init.subject && !init.to?.length;
  const draftsQ = useDrafts(needsDraftLookup);

  const editorRef = useRef<RichEditorHandle>(null);
  const editorElRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const toRef = useRef<RecipientInputHandle>(null);
  const ccRef = useRef<RecipientInputHandle>(null);
  const bccRef = useRef<RecipientInputHandle>(null);
  const subjectRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const events = useMemo(() => ({ change: createEmitter(), selection: createEmitter(), link: createEmitter() }), []);

  const [ready, setReady] = useState(false);
  const [initialHtml, setInitialHtml] = useState('');
  const [accountId, setAccountId] = useState('');
  const [to, setTo] = useState<Address[]>([]);
  const [cc, setCc] = useState<Address[]>([]);
  const [bcc, setBcc] = useState<Address[]>([]);
  const [showCc, setShowCc] = useState(false);
  const [showBcc, setShowBcc] = useState(false);
  const [subject, setSubject] = useState('');
  const [attachments, setAttachments] = useState<AttachmentItem[]>([]);
  const [encrypt, setEncrypt] = useState(false);
  const [sign, setSign] = useState(false);
  const [importance, setImportance] = useState<'high' | 'normal' | 'low'>(init.restore?.importance ?? 'normal');
  const [readReceipt, setReadReceipt] = useState(!!init.restore?.readReceipt);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [save, setSave] = useState<SaveState>({ status: 'idle' });
  const [aiOpen, setAiOpen] = useState(false);
  const [aiAuto, setAiAuto] = useState<string | undefined>(undefined);
  const [aiSelection, setAiSelection] = useState<Record<string, boolean>>({});
  const [preview, setPreview] = useState<PreviewTarget | null>(null);
  const [bodyEmpty, setBodyEmpty] = useState(true);
  const [sending, setSending] = useState(false);
  const [insertHtmlOpen, setInsertHtmlOpen] = useState(false);
  const [dragging, setDragging] = useState(false);

  /*
   * Drag the composer around by its title bar.
   *
   * A reply you want to read the original alongside cannot be moved out of the corner it opens in, which is the
   * one thing every desktop mail client has let you do for thirty years. Grabbing the title bar moves it; the
   * offset is kept per window, so opening a second one does not shove the first back into the corner, and it is
   * clamped on release so a window can never be dragged somewhere you cannot reach its title bar to bring back.
   */
  const moveWindow = useComposer((s) => s.moveWindow);
  const moveFrom = useRef<{ px: number; py: number; ox: number; oy: number } | null>(null);
  const onTitlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (maximized || minimized || e.button !== 0) return;
    // Only the bar itself, never a button that happens to sit on it.
    if ((e.target as HTMLElement).closest('button,input,select,a,h2')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    moveFrom.current = { px: e.clientX, py: e.clientY, ox: win.offset?.x ?? 0, oy: win.offset?.y ?? 0 };
  };
  const onTitlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const from = moveFrom.current;
    if (!from) return;
    moveWindow(id, { x: from.ox + e.clientX - from.px, y: from.oy + e.clientY - from.py });
  };
  const onTitlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!moveFrom.current) return;
    moveFrom.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    // Keep the title bar on screen whatever happened during the drag.
    const el = e.currentTarget.closest('[data-composer-window]') as HTMLElement | null;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const dx = Math.min(0, r.left) + Math.max(0, r.right - window.innerWidth);
    const dy = Math.min(0, r.top) + Math.max(0, r.bottom - window.innerHeight);
    if (dx || dy) moveWindow(id, { x: (win.offset?.x ?? 0) - dx, y: (win.offset?.y ?? 0) - dy });
  };
  const [hiddenImages, setHiddenImages] = useState(false);

  const dragDepth = useRef(0);
  const dirtyRef = useRef(false);
  const savingRef = useRef<Promise<void> | null>(null);
  const finishedRef = useRef(false);
  const sendingRef = useRef(false);
  const autoMaximized = useRef(false);
  const initRan = useRef(false);
  /** Server draft superseded by this message (kept across autosave, undo and restore). */
  const replacesRef = useRef<string | null>(init.restore?.replacesMessageId ?? init.replacesMessageId ?? null);

  const latest = useRef({ accountId, to, cc, bcc, subject, attachments, encrypt, sign, draftId, importance, readReceipt });
  latest.current = { accountId, to, cc, bcc, subject, attachments, encrypt, sign, draftId: latest.current.draftId ?? draftId, importance, readReceipt };

  const markDirty = useCallback(() => {
    dirtyRef.current = true;
    setUnsaved(id, true);
  }, [id, setUnsaved]);

  /* ───────── Initialization (once all inputs are loaded) ───────── */

  useEffect(() => {
    if (initRan.current) return;
    if (settingsLoading || accountsQ.isLoading || sigQ.isLoading) return;
    if (mode !== 'new' && relatedId && messageQ.isLoading) return;
    if (needsDraftLookup && draftsQ.isLoading) return;
    initRan.current = true;
    if (mode !== 'new' && relatedId && messageQ.isError && !restore) {
      toast.error('Couldn’t load the original message', { description: 'Quoted text and recipients were not added.' });
    }

    const ownEmails = new Set(accounts.map((a) => a.email.toLowerCase()));
    const blockRemote = settings?.reading.blockRemoteImages ?? true;
    const draftReq = needsDraftLookup ? draftsQ.data?.find((d) => d.id === init.draftId)?.request : undefined;
    const src: Partial<SendRequest> | undefined = restore ?? draftReq;
    const uploadsMeta = useComposeLocal.getState().uploads;

    const valid = (acct?: string | null) => !!acct && (accounts.length === 0 || accounts.some((a) => a.id === acct));
    const candidates = [src?.accountId, init.accountId, mode !== 'new' ? message?.accountId : undefined, settings?.sending.defaultAccountId, accounts[0]?.id];
    const acct = candidates.find(valid) ?? '';

    let nextTo: Address[] = [];
    let nextCc: Address[] = [];
    let nextBcc: Address[] = [];
    let nextSubject = '';
    let html = EMPTY_LINE;
    let items: AttachmentItem[] = [];

    const forwardItem = (messageId: string, a: Pick<AttachmentMeta, 'id' | 'filename' | 'size' | 'contentType'> | undefined, attachmentId: string): AttachmentItem => ({
      key: `f-${messageId}-${attachmentId}`,
      kind: 'forward',
      messageId,
      attachmentId,
      filename: a?.filename ?? 'Attachment',
      size: a?.size ?? 0,
      contentType: a?.contentType ?? '',
    });

    if (src) {
      nextTo = src.to ?? [];
      nextCc = src.cc ?? [];
      nextBcc = src.bcc ?? [];
      nextSubject = src.subject ?? '';
      html = src.html ? sanitizeHtml(unwrapOutgoingHtml(src.html)) : EMPTY_LINE;
      if (blockRemote) html = hideRemoteImagesInQuote(html);
      items = (src.attachments ?? []).map((ref: ComposeAttachmentRef): AttachmentItem => {
        if (ref.kind === 'upload') {
          const meta = uploadsMeta[ref.uploadId];
          const file = localUploadFiles.get(ref.uploadId);
          return {
            key: `u-${ref.uploadId}`,
            kind: 'upload',
            status: 'done',
            progress: 1,
            uploadId: ref.uploadId,
            filename: meta?.filename ?? file?.name ?? 'Attachment',
            size: meta?.size ?? file?.size ?? 0,
            contentType: meta?.contentType ?? file?.type ?? '',
            file,
            source: 'restored',
          };
        }
        const meta = ref.messageId === message?.id ? message.attachments.find((a) => a.id === ref.attachmentId) : undefined;
        return forwardItem(ref.messageId, meta, ref.attachmentId);
      });
      setEncrypt(src.encrypt ?? settings?.sending.encryptByDefault ?? false);
      setSign(src.sign ?? false);
      const d = src.draftId ?? init.draftId ?? null;
      latest.current.draftId = d;
      setDraftId(d);
    } else {
      nextTo = init.to ?? [];
      nextCc = init.cc ?? [];
      nextBcc = init.bcc ?? [];
      nextSubject = init.subject ?? '';
      if (message && mode !== 'new') {
        if (!init.to?.length && !init.cc?.length) {
          const r = buildReplyRecipients(message, mode, ownEmails);
          nextTo = r.to;
          nextCc = r.cc;
        }
        if (init.subject === undefined) nextSubject = prefixSubject(message.subject, mode);
        if (mode === 'forward') {
          const bodyHtml = message.html ?? '';
          items = message.attachments
            .filter((a) => !a.inline || (a.contentId && bodyHtml.includes(a.contentId.replace(/^<|>$/g, ''))))
            .map((a) => forwardItem(message.id, a, a.id));
        }
      }
      // "Continue editing" an existing (IMAP) draft passes the full message: it already has its signature/quote.
      const hasAuraMarkers = !!init.html && /data-aura-(root|signature|quote)/.test(init.html);
      const continuing = hasAuraMarkers || (mode === 'new' && !!init.html && !!init.accountId && init.subject !== undefined);
      let body = init.html ? (looksLikeHtml(init.html) ? sanitizeHtml(unwrapOutgoingHtml(init.html)) : textToHtml(init.html)) : EMPTY_LINE;
      if (hasAuraMarkers && blockRemote) body = hideRemoteImagesInQuote(body);
      if (continuing) {
        html = body;
      } else {
        const sig = pickDefaultSignature(signatures, acct, mode === 'new' ? 'new' : 'reply');
        const quote = message && mode !== 'new' ? buildQuoteHtml(message, mode, blockRemote) : '';
        html = body + EMPTY_LINE + (sig ? signatureWrapperHtml(sig) : '') + (quote ? EMPTY_LINE + quote : '');
      }
      if (init.attachments?.length) {
        items = [
          ...items,
          ...init.attachments.map((a) => forwardItem(a.messageId, { id: a.attachmentId, filename: a.filename, size: a.size, contentType: a.contentType }, a.attachmentId)),
        ];
      }
      setEncrypt(settings?.sending.encryptByDefault ?? false);
      if (init.draftId) {
        latest.current.draftId = init.draftId;
        setDraftId(init.draftId);
      }
    }

    setAccountId(acct);
    setTo(nextTo);
    setCc(nextCc);
    setBcc(nextBcc);
    setShowCc(nextCc.length > 0);
    setShowBcc(nextBcc.length > 0);
    setSubject(nextSubject);
    setAttachments(items);
    setInitialHtml(html);
    if (init.viewAttachment) {
      setPreview({ type: 'message', messageId: init.viewAttachment.messageId, attachmentId: init.viewAttachment.attachmentId });
      if (!maximized) {
        autoMaximized.current = true;
        toggleMaximize(id);
      }
    }
    if (init.aiInstruction !== undefined) {
      setAiOpen(true);
      setAiAuto(init.aiInstruction);
    }
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsLoading, accountsQ.isLoading, sigQ.isLoading, messageQ.isLoading, draftsQ.isLoading]);

  // After the editor mounts: measure, focus the most useful field.
  useEffect(() => {
    if (!ready) return;
    const ed = editorRef.current;
    editorElRef.current = ed?.root() ?? null;
    setBodyEmpty(ed?.isBodyEmpty() ?? true);
    setHiddenImages(ed?.hasHiddenImages() ?? false);
    const raf = requestAnimationFrame(() => {
      if (init.aiInstruction !== undefined) return;
      const l = latest.current;
      if (!l.to.length && mode !== 'reply' && mode !== 'replyAll') toRef.current?.focus();
      else if (!l.subject.trim()) subjectRef.current?.focus();
      else editorRef.current?.focus(init.html || restore ? 'end' : 'start');
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  /* ───────── Draft autosave ───────── */

  const buildRequest = useCallback(
    (overrides: Partial<SendRequest> = {}): SendRequest => {
      const l = latest.current;
      const el = editorRef.current?.root() ?? editorElRef.current;
      const refs: ComposeAttachmentRef[] = l.attachments.flatMap((a): ComposeAttachmentRef[] =>
        a.kind === 'forward'
          ? [{ kind: 'forward', messageId: a.messageId, attachmentId: a.attachmentId }]
          : a.status === 'done' && a.uploadId
            ? [{ kind: 'upload', uploadId: a.uploadId }]
            : [],
      );
      return {
        accountId: l.accountId,
        to: l.to,
        cc: l.cc,
        bcc: l.bcc,
        subject: l.subject,
        html: wrapOutgoingHtml(el ? serializeEditorHtml(el) : ''),
        mode,
        relatedMessageId: relatedId,
        attachments: refs,
        encrypt: l.encrypt,
        sign: l.sign,
        ...(l.importance !== 'normal' ? { importance: l.importance } : {}),
        ...(l.readReceipt ? { readReceipt: true } : {}),
        draftId: l.draftId,
        replacesMessageId: replacesRef.current,
        ...overrides,
      };
    },
    [mode, relatedId],
  );

  const hasContent = useCallback(() => {
    const l = latest.current;
    // editorRef is detached during unmount; fall back to the captured DOM node.
    const el = editorRef.current?.root() ?? editorElRef.current;
    if ((el && !isBodyEmpty(el)) || l.attachments.length) return true;
    if (mode === 'new') return !!(l.to.length || l.cc.length || l.bcc.length || l.subject.trim());
    return false;
  }, [mode]);

  const saveDraft = useCallback(async (): Promise<boolean> => {
    if (savingRef.current) await savingRef.current.catch(() => {});
    if (!initRan.current) return true;
    if (!hasContent()) {
      dirtyRef.current = false;
      setUnsaved(id, false);
      return true;
    }
    dirtyRef.current = false;
    const { draftId: _omit, accountId: acct, ...rest } = buildRequest();
    void _omit;
    // The drafts API rejects an empty accountId — omit it until an account exists.
    const request: Partial<SendRequest> = acct ? { ...rest, accountId: acct } : rest;
    const body = { accountId: acct || null, request };
    setSave({ status: 'saving' });
    const run = (async () => {
      const existing = latest.current.draftId;
      let draft: Draft;
      try {
        draft = existing ? await put<Draft>(`/drafts/${encodeURIComponent(existing)}`, body) : await post<Draft>('/drafts', body);
      } catch (err) {
        if (existing && err instanceof ApiError && err.status === 404) draft = await post<Draft>('/drafts', body);
        else throw err;
      }
      latest.current.draftId = draft.id;
      setDraftId(draft.id);
    })();
    savingRef.current = run;
    try {
      await run;
      setSave({ status: 'saved', at: Date.now() });
      if (!dirtyRef.current) setUnsaved(id, false);
      return true;
    } catch {
      dirtyRef.current = true;
      setSave({ status: 'error' });
      return false;
    } finally {
      if (savingRef.current === run) savingRef.current = null;
    }
  }, [buildRequest, hasContent, id, setUnsaved]);

  useEffect(() => {
    if (!ready) return;
    const t = window.setInterval(() => {
      if (dirtyRef.current && !finishedRef.current && !sendingRef.current) void saveDraft();
    }, 5000);
    return () => clearInterval(t);
  }, [ready, saveDraft]);

  // If the window is removed without an explicit close (e.g. a 4th composer pushed it out), keep the work.
  const saveRef = useRef(saveDraft);
  saveRef.current = saveDraft;
  useEffect(
    () => () => {
      if (!finishedRef.current && dirtyRef.current) void saveRef.current();
      else setUnsaved(id, false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  /* ───────── Editor callbacks ───────── */

  const onEditorChange = useCallback(() => {
    markDirty();
    events.change.emit();
    const ed = editorRef.current;
    if (ed) setBodyEmpty(ed.isBodyEmpty());
  }, [markDirty, events]);

  const onSelectionChange = useCallback(() => events.selection.emit(), [events]);
  const onLinkShortcut = useCallback(() => events.link.emit(), [events]);
  const onNotice = useCallback((msg: string) => toast.message(msg), []);

  /* ───────── Attachments ───────── */

  const patchUpload = useCallback((key: string, patch: Partial<Extract<AttachmentItem, { kind: 'upload' }>>) => {
    setAttachments((prev) => prev.map((a) => (a.key === key && a.kind === 'upload' ? { ...a, ...patch } : a)));
  }, []);

  const startUpload = useCallback(
    (file: File, key = nextKey()) => {
      if (file.size > MAX_UPLOAD_BYTES) {
        toast.error(`${file.name} is too large`, { description: 'Each attachment can be up to 25 MB.' });
        return;
      }
      const item: AttachmentItem = {
        key,
        kind: 'upload',
        status: 'uploading',
        progress: 0,
        filename: file.name,
        size: file.size,
        contentType: file.type || 'application/octet-stream',
        file,
        source: 'local',
      };
      setAttachments((prev) => (prev.some((a) => a.key === key) ? prev.map((a) => (a.key === key ? item : a)) : [...prev, item]));
      markDirty();
      let lastTick = 0;
      uploadFile(file, (f) => {
        const now = performance.now();
        if (now - lastTick > 80 || f >= 1) {
          lastTick = now;
          patchUpload(key, { progress: f });
        }
      })
        .then((up) => {
          rememberUpload(up);
          localUploadFiles.set(up.id, file);
          if (!latest.current.attachments.some((a) => a.key === key)) {
            // removed while uploading
            void del(`/uploads/${encodeURIComponent(up.id)}`).catch(() => {});
            return;
          }
          patchUpload(key, { status: 'done', progress: 1, uploadId: up.id, size: up.size || file.size, contentType: up.contentType || item.contentType });
          markDirty();
        })
        .catch((err) => patchUpload(key, { status: 'error', error: errorMessage(err) }));
    },
    [markDirty, patchUpload, rememberUpload],
  );

  const addFiles = useCallback((files: File[]) => files.forEach((f) => startUpload(f)), [startUpload]);

  const addCloudFile = useCallback(
    (up: UploadedFile) => {
      rememberUpload(up);
      setAttachments((prev) => [
        ...prev,
        { key: nextKey(), kind: 'upload', status: 'done', progress: 1, uploadId: up.id, filename: up.filename, size: up.size, contentType: up.contentType, source: 'cloud' },
      ]);
      markDirty();
    },
    [markDirty, rememberUpload],
  );

  const removeAttachment = (key: string) => {
    const item = attachments.find((a) => a.key === key);
    setAttachments((prev) => prev.filter((a) => a.key !== key));
    markDirty();
    if (item?.kind === 'upload' && item.uploadId) void del(`/uploads/${encodeURIComponent(item.uploadId)}`).catch(() => {});
    if (preview && item && previewKey(preview) === (item.kind === 'forward' ? `m:${item.messageId}:${item.attachmentId}` : `l:${item.key}`)) closePreview();
  };

  const retryUpload = (key: string) => {
    const item = attachments.find((a) => a.key === key);
    if (item?.kind === 'upload' && item.file) startUpload(item.file, key);
  };

  /* ───────── Preview & AI attachment selection ───────── */

  const openPreview = (t: PreviewTarget) => {
    setPreview(t);
    if (!maximized) {
      autoMaximized.current = true;
      toggleMaximize(id);
    }
  };

  function closePreview() {
    setPreview(null);
    if (autoMaximized.current && maximized) toggleMaximize(id);
    autoMaximized.current = false;
  }

  const viewAttachment = (item: AttachmentItem) => {
    if (item.kind === 'forward') openPreview({ type: 'message', messageId: item.messageId, attachmentId: item.attachmentId, filename: item.filename, contentType: item.contentType, size: item.size });
    else if (item.file) openPreview({ type: 'local', key: item.key, file: item.file, filename: item.filename, contentType: item.contentType, size: item.size });
  };

  const relatedAttachments = useMemo(() => (message?.attachments ?? []).filter((a) => !a.inline), [message]);

  const aiOptions = useMemo<AiAttachmentOption[]>(
    () => [
      ...relatedAttachments.map((a) => ({ key: `m:${a.id}`, label: a.filename, kind: 'message' as const, id: a.id })),
      ...attachments.flatMap((a) =>
        a.kind === 'upload' && a.status === 'done' && a.uploadId ? [{ key: `u:${a.uploadId}`, label: a.filename, kind: 'upload' as const, id: a.uploadId }] : [],
      ),
    ],
    [relatedAttachments, attachments],
  );

  const includeDefault = settings?.ai.includeAttachments ?? true;
  const isIncluded = useCallback((key: string) => aiSelection[key] ?? includeDefault, [aiSelection, includeDefault]);
  const toggleInclude = useCallback((key: string) => setAiSelection((s) => ({ ...s, [key]: !(s[key] ?? includeDefault) })), [includeDefault]);

  const previewAiKey = (() => {
    if (!preview) return null;
    if (preview.type === 'message') return preview.messageId === relatedId && aiOptions.some((o) => o.key === `m:${preview.attachmentId}`) ? `m:${preview.attachmentId}` : null;
    const item = attachments.find((a) => a.key === preview.key);
    return item?.kind === 'upload' && item.uploadId ? `u:${item.uploadId}` : null;
  })();

  /* ───────── Suggestions ───────── */

  const isReply = mode === 'reply' || mode === 'replyAll';
  const suggestionsQ = useReplySuggestions(relatedId, ready && isReply && settings?.ai.smartSuggestions !== false);
  const suggestions = suggestionsQ.data?.suggestions ?? [];

  const pickSuggestion = useCallback((s: ReplySuggestion) => {
    const ed = editorRef.current;
    if (!ed) return;
    const html = textToHtml(s.text);
    if (ed.isBodyEmpty()) ed.setBodyHtml(html);
    else ed.insertHtml(html);
  }, []);

  /* ───────── Account & signature ───────── */

  const changeAccount = (next: string) => {
    setAccountId(next);
    markDirty();
    const ed = editorRef.current;
    if (!ed) return;
    const sig = pickDefaultSignature(signatures, next, mode === 'new' ? 'new' : 'reply');
    if ((sig?.id ?? null) !== ed.getSignatureId()) ed.setSignature(sig);
  };

  /* ───────── Security ───────── */

  const keysQ = usePgpKeys(encrypt || sign);
  const keyEmails = useMemo(() => new Set((keysQ.data ?? []).map((k) => k.email.toLowerCase())), [keysQ.data]);
  const missingKeys = useMemo(() => {
    if (!encrypt || !keysQ.data) return new Set<string>();
    return new Set([...to, ...cc, ...bcc].map(addressKey).filter((e) => isValidEmail(e) && !keyEmails.has(e)));
  }, [encrypt, keysQ.data, keyEmails, to, cc, bcc]);
  const fromAccount = accounts.find((a) => a.id === accountId);
  const hasOwnPrivateKey = (keysQ.data ?? []).some((k) => k.kind === 'own' && k.hasPrivate && (k.accountId === accountId || k.email.toLowerCase() === fromAccount?.email.toLowerCase()));

  /* ───────── Send / close / discard ───────── */

  const handleSend = async (opts: { unencrypted?: boolean; sendAt?: number } = {}) => {
    if (sendingRef.current || !ready) return;
    const toList = toRef.current?.commit() ?? to;
    const ccList = ccRef.current?.commit() ?? cc;
    const bccList = bccRef.current?.commit() ?? bcc;
    if (!latest.current.accountId) {
      toast.error('Add an email account first', { action: { label: 'Accounts', onClick: () => openSettings('accounts') } });
      return;
    }
    const current = latest.current.attachments;
    if (current.some((a) => a.kind === 'upload' && a.status === 'uploading')) {
      toast.error('Attachments are still uploading', { description: 'Your message can be sent as soon as they finish.' });
      return;
    }
    if (current.some((a) => a.kind === 'upload' && a.status === 'error')) {
      toast.error('Some attachments failed to upload', { description: 'Retry or remove them before sending.' });
      return;
    }
    const all = [...toList, ...ccList, ...bccList];
    const invalid = all.find((a) => !isValidEmail(a.address));
    if (invalid) {
      toast.error(`“${invalid.address}” isn’t a valid email address`);
      return;
    }
    if (!all.length) {
      toast.error('Add at least one recipient');
      toRef.current?.focus();
      return;
    }
    sendingRef.current = true;
    setSending(true);
    try {
      if (!latest.current.subject.trim()) {
        const ok = await confirm({ title: 'Send without a subject?', description: 'Messages with a subject are easier to find and less likely to be flagged as spam.', confirmLabel: 'Send anyway' });
        if (!ok) {
          subjectRef.current?.focus();
          return;
        }
      }
      let enc = opts.unencrypted ? false : latest.current.encrypt;
      if (enc && keysQ.data) {
        const missing = all.map(addressKey).filter((e) => !keyEmails.has(e));
        if (missing.length) {
          const ok = await confirm({
            title: 'Some recipients can’t receive encrypted mail',
            description: `No OpenPGP public key for ${missing.join(', ')}. Send this message without encryption?`,
            confirmLabel: 'Send unencrypted',
          });
          if (!ok) return;
          enc = false;
        }
      }
      if (savingRef.current) await savingRef.current.catch(() => {});
      const request = buildRequest({ to: toList, cc: ccList, bcc: bccList, encrypt: enc, ...(opts.sendAt ? { sendAt: opts.sendAt } : {}) });
      const response = await post<SendResponse>('/send', request);
      finishedRef.current = true;
      setUnsaved(id, false);
      closeComposer(id);
      if (opts.sendAt) toast.success(`Scheduled for ${formatWhen(response.sendAt)}`, { description: 'Find it under Scheduled in the folder list to send now or edit.' });
      else showSendToast(request, response);
    } catch (err) {
      const msg = errorMessage(err);
      if (/no public key/i.test(msg)) {
        // Server refuses encrypted send when a recipient has no OpenPGP key (400 "No public key for x@y").
        toast.error('Can’t encrypt for every recipient', {
          description: msg,
          action: {
            label: 'Send unencrypted',
            onClick: () => {
              setEncrypt(false);
              void handleSend({ unencrypted: true });
            },
          },
        });
      } else toast.error('Couldn’t send', { description: msg });
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  const closeWindow = async () => {
    if (dirtyRef.current && hasContent()) {
      const ok = await saveDraft();
      if (!ok) {
        const leave = await confirm({ title: 'Draft couldn’t be saved', description: 'Close anyway and lose your changes?', confirmLabel: 'Close without saving', danger: true });
        if (!leave) return;
      } else toast.success('Draft saved');
    } else if (savingRef.current) await savingRef.current.catch(() => {});
    finishedRef.current = true;
    setUnsaved(id, false);
    closeComposer(id);
  };

  const discard = async () => {
    const meaningful = !(editorRef.current?.isBodyEmpty() ?? true) || attachments.length > 0 || (mode === 'new' && (to.length > 0 || subject.trim().length > 0));
    if (meaningful) {
      const ok = await confirm({ title: 'Discard this draft?', description: 'The message and its attachments will be deleted.', confirmLabel: 'Discard', danger: true });
      if (!ok) return;
    }
    finishedRef.current = true;
    if (savingRef.current) await savingRef.current.catch(() => {});
    const d = latest.current.draftId;
    if (d) void del(`/drafts/${encodeURIComponent(d)}`).catch(() => {});
    for (const a of latest.current.attachments) if (a.kind === 'upload' && a.uploadId) void del(`/uploads/${encodeURIComponent(a.uploadId)}`).catch(() => {});
    setUnsaved(id, false);
    closeComposer(id);
  };

  /* ───────── Window chrome ───────── */

  const firstMax = useRef(true);
  useEffect(() => {
    if (firstMax.current) {
      firstMax.current = false;
      return;
    }
    const el = rootRef.current;
    if (!el || reduceMotionEnabled()) return;
    animate(el, { scale: [0.975, 1] }, { type: 'spring', stiffness: 380, damping: 30 });
  }, [maximized]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as Element;
    const inWindow = !!rootRef.current?.contains(target);
    // Composer popovers are portaled but still belong to this window. Blocking dialogs (Insert HTML,
    // confirm) are aria-modal and handle their own keys (their Esc listener lives on window).
    const inPopover = !inWindow && !!target.closest?.('[data-aura-floating]');
    if (!inWindow && !inPopover) return;
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      void handleSend();
    } else if (e.key === 'Escape' && inWindow && !minimized && !e.defaultPrevented && !composerOverlayOpen() && !insertHtmlOpen) {
      e.preventDefault();
      toggleMinimize(id);
    }
    // Typing in the composer must never reach global shortcuts on window (mail j/e/#/r, search ⌘K…).
    e.stopPropagation();
  };

  const hasFiles = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files');

  const reduce = reduceMotionEnabled();
  const title = subject.trim() || composeTitle(mode);
  const paper = (settings?.appearance.emailBodyTheme ?? 'paper') === 'paper';
  const pk = previewKey(preview);

  const fullSize = maximized && !minimized;
  const frameClass = fullSize
    ? 'fixed inset-0 z-[2] m-auto h-[88vh] w-[min(1200px,92vw)]'
    : minimized
      ? 'relative h-11 w-[272px] shrink'
      : cn('relative h-[min(700px,calc(100dvh-5.5rem))] shrink', preview ? 'w-[min(1080px,calc(100vw-1.5rem))]' : 'w-[min(600px,calc(100vw-1.5rem))]');

  return (
    <motion.div
      ref={rootRef}
      layout={fullSize ? false : 'position'}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 56, rotateX: 16, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, rotateX: 0, scale: 1 }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, y: 40, rotateX: 8, scale: 0.97 }}
      transition={{ type: 'spring', stiffness: 400, damping: 34, mass: 0.9 }}
      data-composer-window
      style={{
        transformPerspective: 1400,
        transformOrigin: '50% 100%',
        ...(win.offset && !maximized ? { translate: `${win.offset.x}px ${win.offset.y}px` } : {}),
      }}
      className={cn('pointer-events-auto @container min-w-0', frameClass)}
      onKeyDown={onKeyDown}
      onDragEnter={(e) => {
        if (!hasFiles(e) || minimized) return;
        dragDepth.current++;
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!hasFiles(e)) return;
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDragOver={(e) => {
        if (hasFiles(e)) e.preventDefault();
      }}
      onDropCapture={() => {
        dragDepth.current = 0;
        setDragging(false);
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return;
        e.preventDefault();
        if (minimized) return;
        addFiles(Array.from(e.dataTransfer.files));
      }}
      role="dialog"
      aria-label={title}
      data-aura-composer=""
    >
      {minimized && (
        <div className="glass-strong flex h-full w-full items-center gap-1 rounded-full pl-1.5 pr-1">
          <button type="button" onClick={() => toggleMinimize(id)} className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-full pl-0.5 text-left" title="Expand">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-text">
              <ModeIcon mode={mode} />
            </span>
            <span className="truncate text-sm font-semibold text-fg">{title}</span>
            {save.status === 'saving' && <LoaderCircle className="size-3.5 shrink-0 animate-spin text-fg-3" />}
          </button>
          <IconButton label="Expand" size="sm" onClick={() => toggleMinimize(id)}>
            <ChevronUp />
          </IconButton>
          <IconButton label="Full size" size="sm" onClick={() => toggleMaximize(id)}>
            <Maximize2 />
          </IconButton>
          <IconButton label="Save & close" size="sm" onClick={() => void closeWindow()}>
            <X />
          </IconButton>
        </div>
      )}

      <div className={cn('glass-strong relative flex h-full flex-col overflow-hidden rounded-[20px]', minimized && 'hidden')}>
        {/* Header */}
        <div
          className={cn('flex shrink-0 items-center gap-2 pt-2.5 pr-2.5 pb-1 pl-4', !maximized && !minimized && 'cursor-grab active:cursor-grabbing')}
          onPointerDown={onTitlePointerDown}
          onPointerMove={onTitlePointerMove}
          onPointerUp={onTitlePointerUp}
          onPointerCancel={onTitlePointerUp}
          onDoubleClick={(e) => e.target === e.currentTarget && toggleMaximize(id)}
        >
          <span className="flex size-7 shrink-0 items-center justify-center rounded-[9px] bg-accent-soft text-accent-text">
            <ModeIcon mode={mode} />
          </span>
          <h2 className="min-w-0 flex-1 truncate text-[0.9375rem] font-semibold tracking-tight text-fg" onDoubleClick={() => toggleMaximize(id)}>
            {title}
          </h2>
          {encrypt && (
            <Badge tone="success" icon={<Lock />} className="hidden @md:inline-flex">
              Encrypted
            </Badge>
          )}
          <button
            type="button"
            onClick={() => setAiOpen((o) => !o)}
            aria-pressed={aiOpen}
            title={aiOpen ? 'Hide AI assistant' : 'Draft with AI'}
            className={cn(
              'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-semibold transition-[background,transform,color] active:scale-[0.97]',
              aiOpen ? 'bg-accent text-on-accent shadow-sm hover:bg-accent-hover' : 'bg-accent-soft text-accent-text hover:brightness-105',
            )}
          >
            <Sparkles className="size-4" strokeWidth={2} />
            <span className="hidden @sm:inline">{isReply ? 'AI reply' : 'Write with AI'}</span>
          </button>
          <IconButton label="Minimize (Esc)" size="sm" onClick={() => toggleMinimize(id)}>
            <Minus />
          </IconButton>
          <IconButton
            label={maximized ? 'Exit full size' : 'Full size'}
            size="sm"
            onClick={() => {
              autoMaximized.current = false;
              toggleMaximize(id);
            }}
          >
            {maximized ? <Minimize2 /> : <Maximize2 />}
          </IconButton>
          <IconButton label="Save draft & close" size="sm" onClick={() => void closeWindow()}>
            <X />
          </IconButton>
        </div>

        {/* Main area */}
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            {/* Fields */}
            <div className="flex shrink-0 flex-col px-4">
              <div className="flex h-10 items-center gap-2 hairline-b">
                <span className="w-[3.25rem] shrink-0 text-[0.8125rem] text-fg-2">From</span>
                {accounts.length === 0 && ready ? (
                  <button type="button" onClick={() => openSettings('accounts')} className="text-sm font-medium text-accent-text hover:underline">
                    Add an email account to send
                  </button>
                ) : (
                  <label className="relative flex min-w-0 flex-1 items-center gap-2">
                    {fromAccount && <span className="size-2.5 shrink-0 rounded-full" style={{ background: fromAccount.color }} aria-hidden />}
                    <select
                      value={accountId}
                      onChange={(e) => changeAccount(e.target.value)}
                      disabled={accounts.length <= 1}
                      aria-label="From account"
                      className="h-8 min-w-0 flex-1 cursor-pointer appearance-none truncate rounded-lg bg-transparent pr-7 text-sm font-medium text-fg outline-none focus-visible:ring-[3px] focus-visible:ring-accent-soft disabled:cursor-default disabled:opacity-100"
                    >
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.displayName ? `${a.displayName} <${a.email}>` : a.email}
                        </option>
                      ))}
                    </select>
                    {accounts.length > 1 && <ChevronDown className="pointer-events-none absolute right-1.5 size-4 text-fg-3" />}
                  </label>
                )}
              </div>
              <RecipientInput
                ref={toRef}
                label="To"
                value={to}
                onChange={(v) => {
                  setTo(v);
                  markDirty();
                }}
                missingKeys={missingKeys}
                trailing={
                  <>
                    {!showCc && (
                      <button type="button" onClick={() => setShowCc(true)} className="h-7 rounded-lg px-2 text-[0.8125rem] font-medium text-fg-2 hover:bg-fill-hover hover:text-fg">
                        Cc
                      </button>
                    )}
                    {!showBcc && (
                      <button type="button" onClick={() => setShowBcc(true)} className="h-7 rounded-lg px-2 text-[0.8125rem] font-medium text-fg-2 hover:bg-fill-hover hover:text-fg">
                        Bcc
                      </button>
                    )}
                  </>
                }
              />
              {showCc && (
                <RecipientInput
                  ref={ccRef}
                  label="Cc"
                  value={cc}
                  onChange={(v) => {
                    setCc(v);
                    markDirty();
                  }}
                  missingKeys={missingKeys}
                />
              )}
              {showBcc && (
                <RecipientInput
                  ref={bccRef}
                  label="Bcc"
                  value={bcc}
                  onChange={(v) => {
                    setBcc(v);
                    markDirty();
                  }}
                  missingKeys={missingKeys}
                />
              )}
              <div className="flex h-10 items-center gap-2 hairline-b">
                <label htmlFor={`subject-${id}`} className="w-[3.25rem] shrink-0 text-[0.8125rem] text-fg-2">
                  Subject
                </label>
                <input
                  id={`subject-${id}`}
                  ref={subjectRef}
                  value={subject}
                  onChange={(e) => {
                    setSubject(e.target.value);
                    markDirty();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey) {
                      e.preventDefault();
                      editorRef.current?.focus('start');
                    }
                  }}
                  placeholder={mode === 'new' ? 'What’s this about?' : ''}
                  className="h-9 min-w-0 flex-1 bg-transparent text-[0.9375rem] font-medium text-fg outline-none placeholder:font-normal placeholder:text-fg-3"
                />
              </div>
            </div>

            {/* Toolbar */}
            <div className="shrink-0">
              <EditorToolbar
                editor={editorRef}
                selectionEvents={events.selection}
                linkRequests={events.link}
                onInsertHtml={() => setInsertHtmlOpen(true)}
                onAttachFiles={addFiles}
                onNotice={onNotice}
                signatures={signatures}
                signaturesLoading={sigQ.isLoading}
                accountId={accountId || null}
                onPickSignature={(sig) => editorRef.current?.setSignature(sig)}
                onManageSignatures={() => openSettings('signatures')}
              />
            </div>

            <AnimatePresence initial={false}>
              {aiOpen && ready && (
                <AiPanel
                  key="ai"
                  onClose={() => setAiOpen(false)}
                  editor={editorRef}
                  selectionEvents={events.selection}
                  mode={mode}
                  messageId={relatedId}
                  accountId={accountId || null}
                  settings={settings}
                  attachmentOptions={aiOptions}
                  isIncluded={isIncluded}
                  onToggleInclude={toggleInclude}
                  suggestions={suggestions}
                  suggestionsLoading={suggestionsQ.isLoading}
                  onPickSuggestion={pickSuggestion}
                  subjectEmpty={!subject.trim()}
                  onSubject={(s) => {
                    setSubject(s);
                    markDirty();
                  }}
                  autoInstruction={aiAuto}
                />
              )}
            </AnimatePresence>

            {!aiOpen && isReply && bodyEmpty && suggestions.length > 0 && (
              <div className="flex shrink-0 items-center gap-1.5 px-4 pb-1.5">
                <SuggestionChips suggestions={suggestions.slice(0, 4)} onPick={pickSuggestion} compact />
              </div>
            )}

            {isReply && relatedId && relatedAttachments.length > 0 && (
              <RelatedAttachmentsStrip
                messageId={relatedId}
                attachments={relatedAttachments}
                activePreviewKey={pk}
                onView={(a) => openPreview({ type: 'message', messageId: relatedId, attachmentId: a.id, filename: a.filename, contentType: a.contentType, size: a.size })}
              />
            )}

            {/* Editor */}
            <div
              className="scroll-area relative min-h-0 flex-1 px-2 pb-2"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) {
                  e.preventDefault();
                  editorRef.current?.focus('end');
                }
              }}
            >
              {ready ? (
                <RichEditor
                  ref={editorRef}
                  initialHtml={initialHtml}
                  paper={paper}
                  placeholder={isReply ? 'Write your reply…' : 'Write your message…'}
                  showPlaceholder={bodyEmpty}
                  onChange={onEditorChange}
                  onSelectionChange={onSelectionChange}
                  onFiles={addFiles}
                  onLinkShortcut={onLinkShortcut}
                  onNotice={onNotice}
                />
              ) : (
                <EditorSkeleton />
              )}
            </div>

            {hiddenImages && (
              <div className="flex shrink-0 items-center gap-2 px-5 pb-1 text-xs text-fg-2">
                <ImageOff className="size-3.5 text-fg-3" />
                Images in the quoted message are hidden.
                <button
                  type="button"
                  className="font-medium text-accent-text hover:underline"
                  onClick={() => {
                    editorRef.current?.revealHiddenImages();
                    setHiddenImages(false);
                  }}
                >
                  Show images
                </button>
              </div>
            )}

            <div className="shrink-0">
              <AttachmentBar items={attachments} onRemove={removeAttachment} onView={viewAttachment} onRetry={retryUpload} activePreviewKey={pk} />
            </div>

            {encrypt && missingKeys.size > 0 && (
              <div className="mx-4 mt-1.5 flex shrink-0 items-start gap-2 rounded-xl bg-warning/10 px-3 py-2 text-[0.8125rem] leading-snug text-fg">
                <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" strokeWidth={2} />
                <span className="min-w-0">
                  No public key for <span className="font-semibold">{[...missingKeys].join(', ')}</span> — they can’t receive this encrypted.{' '}
                  <button type="button" onClick={() => openSettings('security')} className="font-medium text-accent-text hover:underline">
                    Manage keys
                  </button>
                </span>
              </div>
            )}
            {sign && keysQ.data && !hasOwnPrivateKey && (
              <div className="mx-4 mt-1.5 flex shrink-0 items-start gap-2 rounded-xl bg-warning/10 px-3 py-2 text-[0.8125rem] leading-snug text-fg">
                <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" strokeWidth={2} />
                <span className="min-w-0">
                  No private key for <span className="font-semibold">{fromAccount?.email ?? 'this account'}</span>, so the message can’t be signed.{' '}
                  <button type="button" onClick={() => openSettings('security')} className="font-medium text-accent-text hover:underline">
                    Create a key
                  </button>
                </span>
              </div>
            )}
          </div>

          <AnimatePresence initial={false}>
            {preview && (
              <motion.aside
                key="preview"
                initial={{ opacity: 0, x: 24 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 24 }}
                transition={{ type: 'spring', stiffness: 420, damping: 38 }}
                className="flex w-[48%] min-w-[300px] shrink-0 flex-col border-l border-separator"
                aria-label="Attachment preview"
              >
                <AttachmentSidePreview
                  target={preview}
                  onClose={closePreview}
                  inAi={previewAiKey ? isIncluded(previewAiKey) : undefined}
                  onUseInAi={
                    previewAiKey
                      ? () => {
                          toggleInclude(previewAiKey);
                          if (!isIncluded(previewAiKey)) setAiOpen(true);
                        }
                      : undefined
                  }
                />
              </motion.aside>
            )}
          </AnimatePresence>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center gap-1 px-3 pt-2 pb-3 hairline-t">
          <Button variant="primary" onClick={() => void handleSend()} loading={sending} disabled={!ready} icon={<SendHorizontal className="size-4" />} title="Send (⌘/Ctrl + Enter)" className="mr-1 px-4">
            Send
          </Button>
          <ScheduleSendButton disabled={!ready || sending} onSchedule={(at) => void handleSend({ sendAt: at })} />
          <IconButton label="Attach files" onClick={() => fileInputRef.current?.click()}>
            <Paperclip strokeWidth={1.9} />
          </IconButton>
          <CloudAttachButton onAttached={addCloudFile} />
          <span aria-hidden className="mx-1 h-5 w-px shrink-0 bg-separator" />
          <ToggleChip
            on={encrypt}
            onClick={() => {
              setEncrypt((v) => !v);
              markDirty();
            }}
            icon={encrypt ? <Lock strokeWidth={2} /> : <LockOpen strokeWidth={1.9} />}
            label="Encrypt"
            title={encrypt ? 'End-to-end encryption on (OpenPGP)' : 'Encrypt (OpenPGP)'}
          />
          <ToggleChip
            on={sign}
            onClick={() => {
              setSign((v) => !v);
              markDirty();
            }}
            icon={<BadgeCheck strokeWidth={1.9} />}
            label="Sign"
            title={sign ? 'Digitally signing (OpenPGP)' : 'Sign (OpenPGP)'}
          />
          <MessageOptionsButton
            importance={importance}
            readReceipt={readReceipt}
            onImportance={(v) => {
              setImportance(v);
              markDirty();
            }}
            onReadReceipt={(v) => {
              setReadReceipt(v);
              markDirty();
            }}
          />
          <TemplatesButton
            current={() => {
              const el = editorRef.current?.root() ?? editorElRef.current;
              return { subject: latest.current.subject, html: el ? serializeEditorHtml(el) : '' };
            }}
            onInsert={(t) => {
              if (t.subject && !latest.current.subject.trim()) setSubject(t.subject);
              editorRef.current?.insertHtml(t.html);
              markDirty();
            }}
          />
          <span className="min-w-0 flex-1" />
          <WritingSuggestions enabled={ready && settings?.ai.writingAssist !== false} editor={editorRef} changeEvents={events.change} />
          <SaveIndicator state={save} onRetry={() => void saveDraft()} />
          <IconButton label="Discard draft" onClick={() => void discard()}>
            <Trash2 strokeWidth={1.9} />
          </IconButton>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            addFiles(Array.from(e.target.files ?? []));
            e.target.value = '';
          }}
        />

        <AnimatePresence>
          {dragging && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.12 }}
              className="pointer-events-none absolute inset-2 z-10 flex flex-col items-center justify-center gap-2 rounded-[16px] border-2 border-dashed border-accent bg-accent-soft backdrop-blur-[2px]"
            >
              <UploadCloud className="size-8 text-accent-text" strokeWidth={1.8} />
              <span className="text-sm font-semibold text-accent-text">Drop to attach</span>
              <span className="text-xs text-fg-2">Images dropped into the text are placed inline</span>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <InsertHtmlDialog open={insertHtmlOpen} onClose={() => setInsertHtmlOpen(false)} onInsert={(html) => editorRef.current?.insertHtml(html)} />
    </motion.div>
  );
}
