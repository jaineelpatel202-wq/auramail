/**
 * Which session is making the change, for the duration of one request.
 *
 * A live event exists to tell a user's OTHER tabs and devices that something moved. The tab that did the moving
 * already knows: it applied the change before the request left. Telling it anyway costs a reload of the message
 * list, the folder badges and the open conversation — four round trips for a mark-as-read, six for an archive,
 * all of them on the critical path. Against localhost that is invisible. Against a server 200ms away it is the
 * lag you feel.
 *
 * The id travels in async context rather than through seven function signatures, and only where it is set:
 * background work — sync, IDLE, the outbox — has no acting session, so its events still reach every tab.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

const store = new AsyncLocalStorage<string>();

/** Run `fn` marked as coming from `sessionId`. Nested calls keep the innermost. */
export function asActingSession<T>(sessionId: string | undefined, fn: () => T): T {
  return sessionId ? store.run(sessionId, fn) : fn();
}

/** The session behind the work happening now, if any. */
export function actingSession(): string | undefined {
  return store.getStore();
}
