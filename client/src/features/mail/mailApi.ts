import { useCallback, useMemo } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import type {
  AccountStatus,
  Address,
  Folder,
  IntegrationsState,
  MessageActionRequest,
  MessageDetail,
  MessageListQuery,
  MessageListResponse,
  MessageSummary,
  Paginated,
  SearchResponse,
  SpecialUse,
  ThreadDetail,
  ThreadSummary,
} from '@shared/types';
import { errorMessage, get, post } from '@/lib/api';
import { qk } from '@/lib/queryKeys';
import { useFolders } from '@/lib/hooks';
import { useConfirm } from '@/components/ui';
import { findSpecialFolder } from './mailRoutes';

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
}

export function isThreadSummary(x: ThreadSummary | MessageSummary): x is ThreadSummary {
  return 'latest' in x && 'messageCount' in x;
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
  };
}

export function useMessageList(query: MessageListQuery, enabled = true) {
  return useInfiniteQuery({
    queryKey: qk.messages(query),
    queryFn: ({ pageParam, signal }) => get<MessageListResponse>('/messages', { ...query, cursor: pageParam ?? undefined }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    enabled,
  });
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

function matchesRequest(req: MessageActionRequest, threadId: string, messageId: string) {
  return (req.threadIds?.includes(threadId) ?? false) || (req.messageIds?.includes(messageId) ?? false);
}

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
}

function invalidateMail(qc: QueryClient) {
  qc.invalidateQueries({ queryKey: qk.messagesAll });
  qc.invalidateQueries({ queryKey: qk.folders });
  qc.invalidateQueries({ queryKey: qk.threadAll });
  qc.invalidateQueries({ queryKey: qk.searchAll });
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

async function send(qc: QueryClient, reqs: MessageActionRequest[], opts: { optimistic?: boolean } = {}) {
  const snapshot = qc.getQueriesData({ queryKey: qk.messagesAll });
  const threadSnap = qc.getQueriesData({ queryKey: qk.threadAll });
  if (opts.optimistic !== false) reqs.forEach((r) => applyOptimistic(qc, r));
  try {
    await Promise.all(reqs.map((r) => post<{ affected: number }>('/messages/actions', r)));
    return true;
  } catch (err) {
    snapshot.forEach(([key, data]) => qc.setQueryData(key, data));
    threadSnap.forEach(([key, data]) => qc.setQueryData(key, data));
    toast.error("Couldn't update mail", { description: errorMessage(err) });
    return false;
  } finally {
    invalidateMail(qc);
  }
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

  const remove = useCallback(
    async (targets: ActionTarget[], action: RemoveAction) => {
      if (!targets.length) return false;
      if (action === 'delete') {
        const ok = await confirm({
          title: `Delete ${noun(targets)} permanently?`,
          description: 'This removes the mail from the server. It cannot be undone.',
          confirmLabel: 'Delete permanently',
          danger: true,
        });
        if (!ok) return false;
      }
      const ok = await send(qc, moveRequests(targets, action));
      if (!ok) return false;

      const dest = REMOVE_DEST[action];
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
      toast.success(`${REMOVE_VERB[action]} · ${noun(targets)}`, {
        action: undoReqs.length ? { label: 'Undo', onClick: () => void send(qc, undoReqs, { optimistic: false }) } : undefined,
      });
      return true;
    },
    [qc, folders, confirm],
  );

  const moveTo = useCallback(
    async (targets: ActionTarget[], folder: Folder) => {
      if (!targets.length) return false;
      const ok = await send(qc, moveRequests(targets, 'move', { folderId: folder.id }));
      if (!ok) return false;
      const undoReqs = groupByFolder(targets).map(
        ([folderId, group]): MessageActionRequest => ({ action: 'move', threadIds: [...new Set(group.map((t) => t.threadId))], scopeFolderId: folder.id, folderId }),
      );
      toast.success(`Moved ${noun(targets)} to ${folder.specialUse === 'inbox' ? 'Inbox' : folder.name}`, {
        action: { label: 'Undo', onClick: () => void send(qc, undoReqs, { optimistic: false }) },
      });
      return true;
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

  return useMemo(() => ({ markRead, setFlag, remove, moveTo, setLabel }), [markRead, setFlag, remove, moveTo, setLabel]);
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
