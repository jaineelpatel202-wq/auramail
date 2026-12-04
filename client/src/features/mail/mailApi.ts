import { useCallback, useMemo } from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type {
  AccountStatus,
  Address,
  Folder,
  IntegrationsState,
  MessageActionRequest,
  MessageActionResult,
  MessageDetail,
  MessageListQuery,
  MessageListResponse,
  MessageSummary,
  Paginated,
  SearchResponse,
  SpecialUse,
  ThreadDetail,
  ThreadOutlineEntry,
  ThreadState,
  ThreadSummary,
} from '@shared/types';
import { errorMessage, get, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { useFolders, useSettings } from '@/lib/hooks';
import { useConfirm } from '@/components/ui';
import { findSpecialFolder, routeToListQuery, type MailRoute } from './mailRoutes';
import { forgetRemovals, isThreadSummary, matchesRequest, trackRemovals, withoutRemoved } from './optimisticRemoval';

export { isThreadSummary };

/* ───────── List items (threaded or flat, normalized) ───────── */

export interface ListItem {
  /** threadId when threaded, message id otherwise */
  key: string;
  threaded: boolean;
  threadId: string;
  messageId: string;
  latest: MessageSummary;
  messageCount: number;
  unreadCount: number;
  flagged: boolean;
  hasAttachments: boolean;
  isFollowUp: boolean;
  hasOutgoing: boolean;
  accountIds: string[];
  participants: Address[];
  date: number;
  labelIds: string[];
  /** The conversation's messages, when the server sent them — see previewThread. */
  outline?: ThreadOutlineEntry[];
  /** Pinned, snoozed, flag due date… */
  state?: ThreadState;
}

export function normalizeItem(x: ThreadSummary | MessageSummary): ListItem {
  if (isThreadSummary(x)) {
    return {
      key: x.threadId,
      threaded: true,
      threadId: x.threadId,
      messageId: x.latest.id,
      latest: x.latest,
      messageCount: x.messageCount,
      unreadCount: x.unreadCount,
      flagged: x.flagged,
      hasAttachments: x.hasAttachments,
      isFollowUp: x.isFollowUp,
      hasOutgoing: x.hasOutgoing,
      accountIds: x.accountIds,
      participants: x.participants,
      date: x.lastDate,
      labelIds: x.labelIds ?? [],
      outline: x.outline,
      state: x.state,
    };
  }
  return {
    key: x.id,
    threaded: false,
    threadId: x.threadId,
    messageId: x.id,
    latest: x,
    messageCount: 1,
    unreadCount: x.seen ? 0 : 1,
    flagged: x.flagged,
    hasAttachments: x.hasAttachments,
    isFollowUp: x.isFollowUp,
    hasOutgoing: x.isOutgoing,
    accountIds: [x.accountId],
    participants: [x.from, ...x.to],
    date: x.date,
    labelIds: x.labelIds ?? [],
    state: x.state,
  };
}

export function useMessageList(query: MessageListQuery, enabled = true) {
  return useInfiniteQuery({
    queryKey: qk.messages(query),
    queryFn: ({ pageParam, signal }) => get<MessageListResponse>('/messages', { ...query, cursor: pageParam ?? undefined }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
    /*
     * Keep the mail you are looking at on screen while the next mailbox loads.
     *
     * Every folder switch, category filter and unread toggle used to blank the list to skeleton rows and wait.
     * Against a server that can take a second or more to answer, that is the app's most frequent spinner, and it
     * throws away a perfectly good screen to show you nothing. The previous page now stays until the new one
     * arrives; callers dim it through `isPlaceholderData` so it is clearly not the answer yet.
     */
    placeholderData: keepPreviousData,
  });
}

/**
 * Start loading a mailbox before it is opened.
 *
 * A folder the person has not opened yet cost a full round trip after the click — 100 ms to well over a second on
 * the hosted site, depending on what the sync was doing. The pointer gives notice: it rests on a folder before it
 * clicks, and the button goes down 80–150 ms before the click lands. Asking then means the answer is usually in
 * the cache by the time the list wants it. The same key as the list's own query, so the list just finds it.
 */
export function usePrefetchMailList() {
  const qc = useQueryClient();
  const { data: settings } = useSettings();
  const threaded = settings?.reading.conversationView ?? true;
  return useCallback(
    (route: MailRoute) => {
      const query = routeToListQuery(route, { threaded });
      const key = qk.messages(query);
      if (qc.getQueryState(key)?.fetchStatus === 'fetching') return;
      void qc.prefetchInfiniteQuery({
        queryKey: key,
        queryFn: ({ pageParam, signal }) => get<MessageListResponse>('/messages', { ...query, cursor: (pageParam as string | null) ?? undefined }, signal),
        initialPageParam: null as string | null,
        staleTime: 20_000,
      });
    },
    [qc, threaded],
  );
}

/**
 * The conversation drawn from the list row, for the moment between the click and the server's answer.
 *
 * Every message here is real: the ids, senders, dates, read and flag states come from the outline the list
 * sent, which is the reading pane's own row set under the reading pane's own de-duplication. So the rows do
 * not move, appear or vanish when the real data lands — they gain their text.
 *
 * What is deliberately NOT here: `bodyPending`. Setting it would make each card fetch its own body and show a
 * "Downloading this message…" spinner, which is the wait this exists to remove. The one message that opens
 * carries its snippet as text when the list row happens to describe it, so there is something real to read
 * immediately; otherwise the body arrives with the fetch, a moment later.
 */
export function previewThread(item: ListItem): ThreadDetail | null {
  if (!item.outline?.length) return null;
  const blank = (e: ThreadOutlineEntry): MessageDetail => ({
    id: e.id,
    accountId: e.accountId,
    folderId: e.folderId,
    threadId: item.threadId,
    uid: null,
    subject: '',
    from: e.from,
    to: [],
    cc: [],
    bcc: [],
    replyTo: [],
    snippet: '',
    date: e.date,
    seen: e.seen,
    flagged: e.flagged,
    answered: false,
    isDraft: e.isDraft,
    isOutgoing: e.isOutgoing,
    isFollowUp: false,
    isSpam: e.isSpam,
    spamScore: 0,
    category: e.category,
    hasAttachments: e.hasAttachments,
    attachments: [],
    isEncrypted: false,
    labelIds: e.labelIds,
    messageId: null,
    inReplyTo: null,
    references: [],
    html: null,
    text: null,
    headers: {},
    security: { pgp: 'none' },
  });
  const messages = item.outline!.map((e: ThreadOutlineEntry) =>
    // The list row fully describes exactly one of these; give that one everything we know about it.
    e.id === item.latest.id ? { ...blank(e), ...item.latest, html: null, text: item.latest.snippet || null } : blank(e),
  );
  return { threadId: item.threadId, subject: item.latest.subject, messages };
}

export function useThread(threadId: string | null | undefined) {
  return useQuery({
    queryKey: qk.thread(threadId ?? ''),
    queryFn: ({ signal }) => get<ThreadDetail>(`/threads/${encodeURIComponent(threadId!)}`, undefined, signal),
    enabled: !!threadId,
    staleTime: 15_000,
  });
}

export function useAccountStatuses() {
  return useQuery({ queryKey: qk.status, queryFn: () => get<AccountStatus[]>('/status'), refetchInterval: 60_000, staleTime: 20_000 });
}

export function useIntegrations() {
  return useQuery({ queryKey: qk.integrations, queryFn: () => get<IntegrationsState>('/integrations'), staleTime: 60_000, retry: false });
}

/** Last message worth replying to (latest incoming; falls back to the latest). */
export function replyTarget(thread: ThreadDetail | undefined): MessageDetail | undefined {
  if (!thread?.messages.length) return undefined;
  const incoming = [...thread.messages].reverse().find((m) => !m.isOutgoing && !m.isDraft);
  return incoming ?? thread.messages[thread.messages.length - 1];
}

/* ───────── Optimistic cache patching ───────── */

type ListPage = MessageListResponse;
type Patch = (m: MessageSummary) => Partial<MessageSummary> | null;

function flagPatch(req: MessageActionRequest): Patch | null {
  switch (req.action) {
    case 'read':
      return () => ({ seen: true });
    case 'unread':
      return () => ({ seen: false });
    case 'flag':
      return () => ({ flagged: true });
    case 'unflag':
      return () => ({ flagged: false });
    case 'categorize':
      return req.category ? () => ({ category: req.category! }) : null;
    case 'label':
    case 'unlabel':
      return req.labelId ? (m) => ({ labelIds: withLabel(m.labelIds, req.labelId!, req.action === 'label') }) : null;
    default:
      return null;
  }
}

function withLabel(ids: string[] | undefined, labelId: string, add: boolean): string[] {
  const rest = (ids ?? []).filter((id) => id !== labelId);
  return add ? [...rest, labelId] : rest;
}

const REMOVING = new Set(['archive', 'trash', 'delete', 'spam', 'not_spam', 'move']);

function patchThreadSummary(t: ThreadSummary, req: MessageActionRequest): ThreadSummary {
  const latest = { ...t.latest };
  const next = { ...t, latest };
  switch (req.action) {
    case 'read':
      latest.seen = true;
      next.unreadCount = 0;
      break;
    case 'unread':
      latest.seen = false;
      next.unreadCount = Math.max(1, t.unreadCount);
      break;
    case 'flag':
      latest.flagged = true;
      next.flagged = true;
      break;
    case 'unflag':
      latest.flagged = false;
      next.flagged = false;
      break;
    case 'categorize':
      if (req.category) latest.category = req.category;
      break;
    case 'label':
    case 'unlabel':
      if (req.labelId) {
        next.labelIds = withLabel(t.labelIds, req.labelId, req.action === 'label');
        latest.labelIds = withLabel(t.latest.labelIds, req.labelId, req.action === 'label');
      }
      break;
  }
  return next;
}

function applyOptimistic(qc: QueryClient, req: MessageActionRequest) {
  const patch = flagPatch(req);
  const removing = REMOVING.has(req.action);

  qc.setQueriesData<InfiniteData<ListPage>>({ queryKey: qk.messagesAll }, (data) => {
    if (!data?.pages) return data;
    return {
      ...data,
      pages: data.pages.map((page) => {
        const items = (page.items as (ThreadSummary | MessageSummary)[])
          .map((raw) => {
            const thread = isThreadSummary(raw);
            const threadId = thread ? raw.threadId : raw.threadId;
            const messageId = thread ? raw.latest.id : raw.id;
            if (!matchesRequest(req, threadId, messageId)) return raw;
            if (removing) return null;
            if (thread) return patchThreadSummary(raw, req);
            return patch ? { ...raw, ...patch(raw) } : raw;
          })
          .filter((x): x is ThreadSummary | MessageSummary => x !== null);
        return { ...page, items } as ListPage;
      }),
    };
  });

  if (patch) {
    qc.setQueriesData<ThreadDetail>({ queryKey: qk.threadAll }, (data) => {
      if (!data?.messages) return data;
      let changed = false;
      const messages = data.messages.map((m) => {
        if (!matchesRequest(req, m.threadId, m.id)) return m;
        changed = true;
        return { ...m, ...patch(m) } as MessageDetail;
      });
      return changed ? { ...data, messages } : data;
    });
    const patchSearch = (items: MessageSummary[]) => items.map((m) => (matchesRequest(req, m.threadId, m.id) ? { ...m, ...patch(m) } : m));
    qc.setQueriesData<InfiniteData<SearchResponse> | SearchResponse>({ queryKey: qk.searchAll }, (data) => {
      if (!data) return data;
      if ('pages' in data) return { ...data, pages: data.pages.map((p) => ({ ...p, items: patchSearch(p.items) })) };
      if ('items' in data) return { ...data, items: patchSearch(data.items) };
      return data;
    });
  }
  if (removing) qc.setQueriesData({ queryKey: qk.searchAll }, (data: unknown) => withoutRemoved(req, data));
}

/** Fold the counts the server just returned into the cached folder list, so no one has to go and ask. */
function patchFolderCounts(qc: QueryClient, folders: MessageActionResult['folders'] | undefined) {
  if (!folders?.length) return;
  const byId = new Map(folders.map((f) => [f.id, f]));
  qc.setQueryData<Folder[]>(qk.folders, (prev) =>
    prev?.map((f) => {
      const next = byId.get(f.id);
      return next && (next.unreadCount !== f.unreadCount || next.totalCount !== f.totalCount) ? { ...f, ...next } : f;
    }),
  );
}

/*
 * A quiet catch-up, well behind the user.
 *
 * Almost always it changes nothing: the optimistic patch and the server agree. It exists for the cases the
 * client cannot work out on its own — a thread action that touched messages this browser had never loaded, a
 * rule that fired on the server, another device acting at the same time. Coalesced, so holding `e` down over a
 * dozen messages still costs one reconcile rather than a dozen.
 */
let reconcileTimer: ReturnType<typeof setTimeout> | undefined;
/**
 * Removals stay hidden until the reconcile has been and gone.
 *
 * The user is never waiting on this — the row went the moment they pressed the key. But a list that arrives
 * while a sync pass is mid-write can still carry the archived message, and letting it reappear for a frame is
 * exactly the flicker this guard was written to stop. So the guard is released on the far side of the
 * reconcile, not when the request returns.
 */
const pendingSettles = new Set<() => void>();

function scheduleReconcile(qc: QueryClient, settle: () => void) {
  pendingSettles.add(settle);
  clearTimeout(reconcileTimer);
  reconcileTimer = setTimeout(() => {
    void invalidateMail(qc).finally(() => {
      for (const s of pendingSettles) s();
      pendingSettles.clear();
    });
  }, 1200);
}

function invalidateMail(qc: QueryClient) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: qk.messagesAll }),
    qc.invalidateQueries({ queryKey: qk.folders }),
    qc.invalidateQueries({ queryKey: qk.threadAll }),
    qc.invalidateQueries({ queryKey: qk.searchAll }),
  ]);
}

/* ───────── High-level commands ───────── */

/** What an action applies to. threaded=true acts on the conversation (scoped to `folderId` for moves). */
export interface ActionTarget {
  threadId: string;
  messageId: string;
  folderId: string;
  accountId: string;
  threaded: boolean;
  /** Explicit message ids override the thread/message semantics (e.g. unread messages of an open thread) */
  messageIds?: string[];
}

export function targetFromItem(item: ListItem): ActionTarget {
  return { threadId: item.threadId, messageId: item.messageId, folderId: item.latest.folderId, accountId: item.latest.accountId, threaded: item.threaded };
}

export function targetFromMessage(m: MessageSummary): ActionTarget {
  return { threadId: m.threadId, messageId: m.id, folderId: m.folderId, accountId: m.accountId, threaded: false };
}

export type RemoveAction = 'archive' | 'trash' | 'delete' | 'spam' | 'not_spam';

const REMOVE_DEST: Record<RemoveAction, SpecialUse | null> = { archive: 'archive', trash: 'trash', spam: 'junk', not_spam: 'inbox', delete: null };
const REMOVE_VERB: Record<RemoveAction, string> = {
  archive: 'Archived',
  trash: 'Moved to Trash',
  delete: 'Deleted permanently',
  spam: 'Marked as spam',
  not_spam: 'Moved to Inbox',
};

function noun(targets: ActionTarget[]) {
  const threaded = targets.every((t) => t.threaded);
  const n = targets.length;
  if (threaded) return n === 1 ? 'conversation' : `${n} conversations`;
  return n === 1 ? 'message' : `${n} messages`;
}

async function send(qc: QueryClient, reqs: MessageActionRequest[], opts: { optimistic?: boolean; patchThreads?: () => void } = {}) {
  const snapshot = qc.getQueriesData({ queryKey: qk.messagesAll });
  const threadSnap = qc.getQueriesData({ queryKey: qk.threadAll });
  const searchSnap = qc.getQueriesData({ queryKey: qk.searchAll });
  const removals = opts.optimistic === false ? [] : reqs.filter((r) => REMOVING.has(r.action));
  if (opts.optimistic !== false) {
    reqs.forEach((r) => applyOptimistic(qc, r));
    opts.patchThreads?.();
  }
  const settle = trackRemovals(qc, removals);
  try {
    const results = await Promise.all(reqs.map((r) => post<MessageActionResult>('/messages/actions', r)));
    /*
     * The server has agreed, so the optimistic view is now the true one — nothing further needs to be waited on.
     *
     * This used to hold the removed rows hidden until a full reload of the lists came back, and refetch the
     * folder badges and the open conversation besides. Four round trips for a mark-as-read, six for an archive,
     * every one of them on the critical path: fine against localhost, a visible stall against a server 200ms
     * away. The counts now ride back with the result, and the reconcile happens quietly afterwards instead of
     * being the thing you are waiting for.
     */
    patchFolderCounts(qc, results[results.length - 1]?.folders);
    scheduleReconcile(qc, settle);
    return true;
  } catch (err) {
    settle();
    snapshot.forEach(([key, data]) => qc.setQueryData(key, data));
    threadSnap.forEach(([key, data]) => qc.setQueryData(key, data));
    searchSnap.forEach(([key, data]) => qc.setQueryData(key, data));
    toast.error("Couldn't update mail", { description: errorMessage(err) });
    void invalidateMail(qc);
    return false;
  }
}

/** Single emails in an open conversation: show them in their new folder (or gone, when deleted for good) at once. */
function patchThreadFolders(qc: QueryClient, moved: Map<string, string | null>) {
  if (!moved.size) return;
  qc.setQueriesData<ThreadDetail>({ queryKey: qk.threadAll }, (data) => {
    if (!data?.messages?.some((m) => moved.has(m.id))) return data;
    const messages = data.messages
      .filter((m) => moved.get(m.id) !== null)
      .map((m) => (moved.has(m.id) ? { ...m, folderId: moved.get(m.id)! } : m));
    return messages.length ? { ...data, messages } : data;
  });
}

/** Group move-like requests by source folder so conversations are scoped correctly. */
function groupByFolder(targets: ActionTarget[]) {
  const groups = new Map<string, ActionTarget[]>();
  for (const t of targets) {
    const g = groups.get(t.folderId);
    if (g) g.push(t);
    else groups.set(t.folderId, [t]);
  }
  return [...groups.entries()];
}

function moveRequests(targets: ActionTarget[], action: MessageActionRequest['action'], extra: Partial<MessageActionRequest> = {}): MessageActionRequest[] {
  const reqs: MessageActionRequest[] = [];
  for (const [folderId, group] of groupByFolder(targets)) {
    const threaded = group.filter((t) => t.threaded && !t.messageIds);
    const flat = group.filter((t) => !t.threaded || t.messageIds);
    if (threaded.length) reqs.push({ action, threadIds: [...new Set(threaded.map((t) => t.threadId))], scopeFolderId: folderId, ...extra });
    if (flat.length) reqs.push({ action, messageIds: [...new Set(flat.flatMap((t) => t.messageIds ?? [t.messageId]))], ...extra });
  }
  return reqs;
}

export function useMailCommands() {
  const qc = useQueryClient();
  const { data: folders } = useFolders();
  const confirm = useConfirm();

  const markRead = useCallback(
    async (targets: ActionTarget[], read: boolean, opts: { silent?: boolean } = {}) => {
      if (!targets.length) return false;
      const reqs: MessageActionRequest[] = [];
      const explicit = targets.flatMap((t) => t.messageIds ?? []);
      const rest = targets.filter((t) => !t.messageIds);
      if (read) {
        const threadIds = rest.filter((t) => t.threaded).map((t) => t.threadId);
        const messageIds = [...explicit, ...rest.filter((t) => !t.threaded).map((t) => t.messageId)];
        if (threadIds.length) reqs.push({ action: 'read', threadIds });
        if (messageIds.length) reqs.push({ action: 'read', messageIds });
      } else {
        // Unread applies to the latest message only — never inflate Sent/Archive counters.
        reqs.push({ action: 'unread', messageIds: [...explicit, ...rest.map((t) => t.messageId)] });
      }
      const ok = await send(qc, reqs);
      if (ok && !opts.silent && targets.length > 1) toast.success(`Marked ${noun(targets)} as ${read ? 'read' : 'unread'}`);
      return ok;
    },
    [qc],
  );

  const setFlag = useCallback(
    async (targets: ActionTarget[], flagged: boolean) => {
      if (!targets.length) return false;
      const reqs: MessageActionRequest[] = [];
      if (flagged) reqs.push({ action: 'flag', messageIds: targets.flatMap((t) => t.messageIds ?? [t.messageId]) });
      else {
        const threadIds = targets.filter((t) => t.threaded && !t.messageIds).map((t) => t.threadId);
        const messageIds = targets.filter((t) => !t.threaded || t.messageIds).flatMap((t) => t.messageIds ?? [t.messageId]);
        if (threadIds.length) reqs.push({ action: 'unflag', threadIds });
        if (messageIds.length) reqs.push({ action: 'unflag', messageIds });
      }
      return send(qc, reqs);
    },
    [qc],
  );

  /** Ask before a permanent delete. Callers that move the reading pane first confirm, then call remove(…, { confirmed: true }). */
  const confirmDelete = useCallback(
    (targets: ActionTarget[]) =>
      confirm({
        title: `Delete ${noun(targets)} permanently?`,
        description: 'This removes the mail from the server. It cannot be undone.',
        confirmLabel: 'Delete permanently',
        danger: true,
      }),
    [confirm],
  );

  const remove = useCallback(
    async (targets: ActionTarget[], action: RemoveAction, opts: { confirmed?: boolean } = {}) => {
      if (!targets.length) return false;
      if (action === 'delete' && !opts.confirmed && !(await confirmDelete(targets))) return false;

      const dest = REMOVE_DEST[action];
      const moved = new Map<string, string | null>();
      for (const t of targets) {
        if (t.threaded && !t.messageIds) continue;
        const destId = dest ? findSpecialFolder(folders, t.accountId, dest)?.id : null;
        if (destId === undefined) continue;
        for (const id of t.messageIds ?? [t.messageId]) moved.set(id, destId);
      }
      const undoReqs: MessageActionRequest[] = [];
      if (dest) {
        for (const [folderId, group] of groupByFolder(targets)) {
          const destFolder = findSpecialFolder(folders, group[0].accountId, dest);
          if (!destFolder || destFolder.id === folderId) {
            undoReqs.length = 0;
            break;
          }
          undoReqs.push({ action: 'move', threadIds: [...new Set(group.map((t) => t.threadId))], scopeFolderId: destFolder.id, folderId });
        }
      }
      // The email is already gone from view, so confirm straight away; the mail server catches up in the background.
      const reqs = moveRequests(targets, action);
      const pending = send(qc, reqs, { patchThreads: () => patchThreadFolders(qc, moved) });
      const toastId = toast.success(`${REMOVE_VERB[action]} · ${noun(targets)}`, {
        action: undoReqs.length
          ? {
              label: 'Undo',
              onClick: () =>
                void pending.then((ok) => {
                  if (!ok) return;
                  forgetRemovals(reqs);
                  return send(qc, undoReqs, { optimistic: false });
                }),
            }
          : undefined,
      });
      const ok = await pending;
      if (!ok) toast.dismiss(toastId);
      return ok;
    },
    [qc, folders, confirmDelete],
  );

  const moveTo = useCallback(
    async (targets: ActionTarget[], folder: Folder) => {
      if (!targets.length) return false;
      const moved = new Map<string, string | null>();
      for (const t of targets) if (!t.threaded || t.messageIds) for (const id of t.messageIds ?? [t.messageId]) moved.set(id, folder.id);
      const undoReqs = groupByFolder(targets).map(
        ([folderId, group]): MessageActionRequest => ({ action: 'move', threadIds: [...new Set(group.map((t) => t.threadId))], scopeFolderId: folder.id, folderId }),
      );
      const reqs = moveRequests(targets, 'move', { folderId: folder.id });
      const pending = send(qc, reqs, { patchThreads: () => patchThreadFolders(qc, moved) });
      const toastId = toast.success(`Moved ${noun(targets)} to ${folder.specialUse === 'inbox' ? 'Inbox' : folder.name}`, {
        action: {
          label: 'Undo',
          onClick: () =>
            void pending.then((ok) => {
              if (!ok) return;
              forgetRemovals(reqs);
              return send(qc, undoReqs, { optimistic: false });
            }),
        },
      });
      const ok = await pending;
      if (!ok) toast.dismiss(toastId);
      return ok;
    },
    [qc],
  );

  /** Add or remove a custom label. Conversations are labelled as a whole (every email, in every folder). */
  const setLabel = useCallback(
    async (targets: ActionTarget[], labelId: string, add: boolean) => {
      if (!targets.length) return false;
      const action = add ? 'label' : 'unlabel';
      const threadIds = [...new Set(targets.filter((t) => t.threaded && !t.messageIds).map((t) => t.threadId))];
      const messageIds = [...new Set(targets.filter((t) => !t.threaded || t.messageIds).flatMap((t) => t.messageIds ?? [t.messageId]))];
      const reqs: MessageActionRequest[] = [];
      if (threadIds.length) reqs.push({ action, threadIds, labelId });
      if (messageIds.length) reqs.push({ action, messageIds, labelId });
      const ok = await send(qc, reqs);
      void qc.invalidateQueries({ queryKey: qk.labels });
      return ok;
    },
    [qc],
  );

  return useMemo(() => ({ markRead, setFlag, remove, confirmDelete, moveTo, setLabel }), [markRead, setFlag, remove, confirmDelete, moveTo, setLabel]);
}

export type MailCommands = ReturnType<typeof useMailCommands>;

/** Flatten infinite pages of the message list into normalized, de-duplicated items. */
export function flattenPages(data: InfiniteData<Paginated<ThreadSummary | MessageSummary>> | InfiniteData<MessageListResponse> | undefined): ListItem[] {
  if (!data) return [];
  const seen = new Set<string>();
  const out: ListItem[] = [];
  for (const page of data.pages) {
    for (const raw of page.items as (ThreadSummary | MessageSummary)[]) {
      const item = normalizeItem(raw);
      if (seen.has(item.key)) continue;
      seen.add(item.key);
      out.push(item);
    }
  }
  return out;
}
