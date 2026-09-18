import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import type { MessageActionRequest, MessageSummary, SearchResponse, ThreadSummary } from '@shared/types';
import { qk } from '@/lib/queryKeys';

export function isThreadSummary(x: ThreadSummary | MessageSummary): x is ThreadSummary {
  return 'latest' in x && 'messageCount' in x;
}

export function matchesRequest(req: MessageActionRequest, threadId: string, messageId: string) {
  return (req.threadIds?.includes(threadId) ?? false) || (req.messageIds?.includes(messageId) ?? false);
}

const matchesItem = (req: MessageActionRequest, raw: ThreadSummary | MessageSummary) =>
  isThreadSummary(raw) ? matchesRequest(req, raw.threadId, raw.latest.id) : matchesRequest(req, raw.threadId, raw.id);

/** Drop the targets of a removing action (trash, archive, move…) from a cached list or search result. */
export function withoutRemoved(req: MessageActionRequest, data: unknown): unknown {
  if (!data || typeof data !== 'object') return data;
  const strip = <T extends ThreadSummary | MessageSummary>(items: T[]) => {
    const kept = items.filter((raw) => !matchesItem(req, raw));
    return kept.length === items.length ? items : kept;
  };
  if ('pages' in data) {
    const inf = data as InfiniteData<{ items: (ThreadSummary | MessageSummary)[] }>;
    let changed = false;
    const pages = inf.pages.map((page) => {
      const items = strip(page.items);
      if (items === page.items) return page;
      changed = true;
      return { ...page, items };
    });
    return changed ? { ...inf, pages } : data;
  }
  if ('items' in data && Array.isArray((data as SearchResponse).items)) {
    const res = data as SearchResponse;
    const items = strip(res.items);
    return items === res.items ? data : { ...res, items };
  }
  return data;
}

/**
 * Removals still on their way to the mail server. A list reload that started before the server finished would
 * bring the email back for a moment, so fresh list/search results are filtered until the request settles.
 */
const inFlight = new Set<MessageActionRequest>();
const guardedClients = new WeakSet<QueryClient>();

function keepRemovedHidden(qc: QueryClient) {
  if (guardedClients.has(qc)) return;
  guardedClients.add(qc);
  qc.getQueryCache().subscribe((event) => {
    if (!inFlight.size || event.type !== 'updated' || event.action.type !== 'success' || event.action.manual) return;
    const root = event.query.queryKey[0];
    if (root !== qk.messagesAll[0] && root !== qk.searchAll[0]) return;
    const reqs = [...inFlight];
    qc.setQueryData(event.query.queryKey, (data: unknown) => reqs.reduce((d, r) => withoutRemoved(r, d), data));
  });
}

/** Keep these removals hidden from fresh server results; call the returned function once the server agrees. */
export function trackRemovals(qc: QueryClient, reqs: MessageActionRequest[]): () => void {
  keepRemovedHidden(qc);
  reqs.forEach((r) => inFlight.add(r));
  return () => forgetRemovals(reqs);
}

/** Stop hiding mail whose removal settled or is being undone, so the next reload shows the server's view. */
export function forgetRemovals(reqs: MessageActionRequest[]) {
  reqs.forEach((r) => inFlight.delete(r));
}
