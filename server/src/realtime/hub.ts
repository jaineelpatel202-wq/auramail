import type { Request, Response } from 'express';
import type { RealtimeEvent } from '@shared/types';

/** Server-Sent Events hub. One user may have many open tabs. */

const clients = new Map<string, Set<Response>>();
/** Which session each open stream belongs to, so an event can skip the tab that caused it. */
const sessionOf = new WeakMap<Response, string>();

export function sseHandler(req: Request, res: Response) {
  const userId = req.user!.id;
  if (req.sessionId) sessionOf.set(res, req.sessionId);
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write('retry: 3000\n\n');

  let set = clients.get(userId);
  if (!set) clients.set(userId, (set = new Set()));
  set.add(res);
  write(res, { type: 'hello', at: Date.now() });

  const heartbeat = setInterval(() => res.write(': ping\n\n'), 25_000);
  heartbeat.unref(); // the open connection keeps the server alive, not this timer
  req.on('close', () => {
    clearInterval(heartbeat);
    set!.delete(res);
    if (set!.size === 0) clients.delete(userId);
  });
}

function write(res: Response, event: RealtimeEvent) {
  res.write(`event: message\ndata: ${JSON.stringify(event)}\n\n`);
}

/**
 * Push an event to every open tab of a user. Safe to call from anywhere.
 *
 * `exceptSession` leaves out the tab that caused the change. It has already applied it — telling it costs a
 * full reload of the lists, the folder badges and the open conversation, which is a visible stall on any
 * connection that is not localhost. Every other tab and device still hears about it at once.
 */
export function publish(userId: string, event: RealtimeEvent, opts: { exceptSession?: string } = {}) {
  const set = clients.get(userId);
  if (!set) return;
  for (const res of set) {
    if (opts.exceptSession && sessionOf.get(res) === opts.exceptSession) continue;
    try {
      write(res, event);
    } catch {
      set.delete(res);
    }
  }
}

/** End every open event stream of a user (after their access is revoked). Browsers with a valid session reconnect. */
export function closeUserStreams(userId: string) {
  const set = clients.get(userId);
  if (!set) return;
  clients.delete(userId);
  for (const res of set) {
    try {
      res.end();
    } catch {
      /* already closed */
    }
  }
}

export function isUserOnline(userId: string): boolean {
  return (clients.get(userId)?.size ?? 0) > 0;
}
