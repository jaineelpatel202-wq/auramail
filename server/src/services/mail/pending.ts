/**
 * Changes the mail server has not been told about yet.
 *
 * An action — read, flag, archive, delete — is applied to the store and answered at once; the server is told
 * afterwards, in the background. Marking an email read used to wait for the server first: seven to nine seconds
 * on the hosted site, during which the store still said unread, so any list the client refetched in that window
 * (the sync publishes updates constantly) put the email back to unread in front of the person.
 *
 * In between, a sync pass must not undo what the person did: the flags it reads from the server are the old
 * ones until the background write lands, and a message being moved is still in its old folder there. So the
 * store's own sync consults this registry — a flag intent wins over what the server reports, and a UID on its
 * way out of a folder is not re-discovered as new mail.
 *
 * Everything here is in memory: the background work finishes within seconds, and if the process dies first the
 * next sync restores the server's view, which is the right loser of that race.
 */

type FlagColumn = 'seen' | 'flagged';
interface FlagHold {
  column: FlagColumn;
  value: 0 | 1;
}

const flagHolds = new Map<string, FlagHold[]>();
const uidHolds = new Map<string, number>();

/**
 * How long a flag intent outlives its landing on the server.
 *
 * A sync pass reads the server's flags first and writes them to the store afterwards — on a big inbox the reading
 * takes seconds. If the person's write lands in between, the pass is holding the server's *old* answer, and with
 * the hold already gone it wrote that answer over the store: the email went back to unread, and stayed that way
 * until something else touched it. Keeping the intent for a while after it has landed covers every pass that
 * could have started before it did; by the end of the window the server says the same thing anyway.
 */
export const SETTLE_MS = 3 * 60_000;

/**
 * Record that these messages are being set to `value` on the server. Returns the release: pass `landed` when the
 * server has taken the change, and the intent lingers for SETTLE_MS so a sync that read the old flags cannot undo
 * it; without it (refused, superseded) the intent goes at once.
 */
export function holdFlags(messageIds: string[], column: FlagColumn, value: 0 | 1): (landed?: boolean) => void {
  const entries = messageIds.map((id) => {
    const hold: FlagHold = { column, value };
    flagHolds.set(id, [...(flagHolds.get(id) ?? []), hold]);
    return [id, hold] as const;
  });
  let released = false;
  const drop = () => {
    for (const [id, hold] of entries) {
      const rest = (flagHolds.get(id) ?? []).filter((h) => h !== hold);
      if (rest.length) flagHolds.set(id, rest);
      else flagHolds.delete(id);
    }
  };
  return (landed = false) => {
    if (released) return;
    released = true;
    if (!landed) return drop();
    const t = setTimeout(drop, SETTLE_MS);
    t.unref?.();
  };
}

/** Forget every lingering intent (tests). */
export function clearFlagHoldsForTests() {
  flagHolds.clear();
}

/** The flags a message is on its way to, latest intent last; null when nothing is pending. */
export function pendingFlags(messageId: string): Partial<Record<FlagColumn, 0 | 1>> | null {
  const holds = flagHolds.get(messageId);
  if (!holds?.length) return null;
  const out: Partial<Record<FlagColumn, 0 | 1>> = {};
  for (const h of holds) out[h.column] = h.value;
  return out;
}

const uidKey = (folderId: string, uid: number) => `${folderId}:${uid}`;

/** Record that these UIDs are leaving the folder on the server (move or delete). Returns the release. */
export function holdUids(folderId: string, uids: number[]): () => void {
  for (const uid of uids) uidHolds.set(uidKey(folderId, uid), (uidHolds.get(uidKey(folderId, uid)) ?? 0) + 1);
  return () => {
    for (const uid of uids) {
      const n = (uidHolds.get(uidKey(folderId, uid)) ?? 1) - 1;
      if (n > 0) uidHolds.set(uidKey(folderId, uid), n);
      else uidHolds.delete(uidKey(folderId, uid));
    }
  };
}

/** True while a move or delete of this UID is on its way to the server: not new mail, not to be re-read. */
export function uidPending(folderId: string, uid: number): boolean {
  return uidHolds.has(uidKey(folderId, uid));
}

/* ───────────── the background work itself ───────────── */

const chains = new Map<string, Promise<void>>();

/**
 * Run server-side work for an account after the action has been answered, one piece at a time per account so
 * that two actions on the same email land in the order they were made. `fn` handles its own failure (it is the
 * one that knows how to put the store back); this only makes sure a failure never takes the chain down.
 */
export function afterwards(accountId: string, label: string, fn: () => Promise<void>): Promise<void> {
  const prev = chains.get(accountId) ?? Promise.resolve();
  const run = prev.then(fn).catch((err: Error) => {
    console.warn(`[mail] ${label} did not reach the server:`, err.message);
  });
  chains.set(accountId, run);
  void run.finally(() => {
    if (chains.get(accountId) === run) chains.delete(accountId);
  });
  return run;
}

const settleHooks = new Set<() => Promise<void>>();
/** Work that is gathered before it is queued (flag writes): serverWorkSettled sends it on its way first. */
export function beforeSettled(fn: () => Promise<void>) {
  settleHooks.add(fn);
}

/** Wait for every piece of background work queued so far (tests). */
export async function serverWorkSettled(): Promise<void> {
  for (const fn of settleHooks) await fn();
  await Promise.all([...chains.values()]);
}
