import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { User } from '@shared/types';
import { db } from '../db';
import { config } from '../config';
import { getUser } from '../services/users';
import { HttpError } from '../lib/http';
import { decryptInstance, encryptInstance } from '../crypto/cipher';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User;
      /**
       * Which session this request arrived on.
       *
       * Used to keep a live event from bouncing back to the tab that caused it: that tab has already applied
       * the change and does not need telling, and telling it costs a refetch of everything.
       */
      sessionId?: string;
      /**
       * A sign-in that has passed the password but not the second factor.
       *
       * Deliberately NOT `req.user`: `loadSession` is the only thing that sets that, so everything downstream —
       * requireAuth, requireAdmin, uid(), the SSE handler and every router — fails closed on a half-finished
       * login without any of them being changed. Only the 2FA endpoints read this.
       */
      pending?: { sessionId: string; user: User; level: 'pending' | 'enrolling' };
    }
  }
}

/** How far through signing in a session is. Only 'full' is a signed-in session. */
export type AuthLevel = 'pending' | 'enrolling' | 'full';

/** A half-finished login is short-lived, so an abandoned one is swept up rather than sitting for a month. */
const PENDING_TTL_MS = 10 * 60_000;

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** A short, human-readable device label from the User-Agent ("AuraMail for Android", "Safari on macOS"…). */
export function deviceLabel(userAgent: string | undefined): string {
  const ua = (userAgent ?? '').slice(0, 400);
  if (/AuraMail-Android/i.test(ua)) return 'AuraMail for Android';
  if (/AuraMail-Mac/i.test(ua)) return 'AuraMail for Mac';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}

/**
 * `__Host-` tells the browser to refuse the cookie unless it is secure, host-only and path `/` — which is exactly
 * what this cookie is. It cannot be used without HTTPS, so a LAN or development instance keeps the plain name.
 */
export const sessionCookieName = () => (config.secureTransport ? `__Host-${config.sessionCookie}` : config.sessionCookie);

/**
 * The session cookie. Served over HTTPS only the `__Host-` name counts: accepting the plain name as well would let a
 * cookie planted without the prefix's guarantees (not Secure, set by a sibling host) stand in for a real session.
 */
function sessionToken(req: Request): string | undefined {
  if (config.secureTransport) return req.cookies?.[sessionCookieName()];
  return req.cookies?.[config.sessionCookie];
}

export function createSession(res: Response, userId: string, req?: Request, level: AuthLevel = 'full'): string {
  const token = crypto.randomBytes(32).toString('base64url');
  const ts = Date.now();
  const label = deviceLabel(req?.get('user-agent'));
  const ttl = level === 'full' ? config.sessionTtlMs : PENDING_TTL_MS;
  db.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, label_enc, auth_level, mfa_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    sha256(token),
    userId,
    ts,
    ts + ttl,
    ts,
    encryptInstance(label),
    level,
    level === 'full' ? ts : null,
  );
  res.cookie(sessionCookieName(), token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.secureTransport,
    maxAge: ttl,
    path: '/',
  });
  return sha256(token);
}

/**
 * The second factor passed: issue a NEW session rather than promoting the old row.
 *
 * Rotating the token is what stops a session fixed before the password from surviving into a signed-in one. The
 * half-finished row and anything attached to it goes with it.
 */
export function promoteSession(req: Request, res: Response, userId: string): void {
  const old = sessionToken(req);
  const oldId = old ? sha256(old) : null;
  createSession(res, userId, req, 'full');
  if (oldId) {
    db.prepare('DELETE FROM mfa_challenges WHERE session_id = ?').run(oldId);
    db.prepare('DELETE FROM sessions WHERE id = ?').run(oldId);
  }
}

export function destroySession(req: Request, res: Response) {
  const token = sessionToken(req);
  if (token) revokeSession(sha256(token));
  res.clearCookie(sessionCookieName(), { path: '/' });
  res.clearCookie(config.sessionCookie, { path: '/' });
}

/** Delete a session and the push devices it registered (a signed-out phone must stop getting alerts). */
export function revokeSession(sessionId: string) {
  db.prepare('DELETE FROM push_devices WHERE session_id = ?').run(sessionId);
  db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
}

/** The id (sha256 of the token) of the session making this request. */
export function currentSessionId(req: Request): string | null {
  // Read through sessionToken(): over HTTPS the cookie is named `__Host-am_session`, and reading only the plain name
  // returned null there — so "sign out other devices" also ended this one, and push devices were registered with no
  // session, which meant signing a phone out did not stop its notifications.
  const token = sessionToken(req);
  return token ? sha256(token) : null;
}

export interface SessionInfo {
  id: string;
  label: string;
  createdAt: number;
  lastSeenAt: number;
  current: boolean;
}

export function listSessions(userId: string, currentId: string | null): SessionInfo[] {
  const rows = db
    .prepare<[string, number], { id: string; created_at: number; last_seen_at: number; label_enc: string | null }>(
      'SELECT id, created_at, last_seen_at, label_enc FROM sessions WHERE user_id = ? AND expires_at > ? ORDER BY last_seen_at DESC',
    )
    .all(userId, Date.now());
  return rows.map((r) => {
    let label = 'Unknown device';
    try {
      if (r.label_enc) label = decryptInstance<string>(r.label_enc);
    } catch {
      /* keep default */
    }
    // Only a prefix of the (already hashed) id is exposed — enough to address it, useless as a credential.
    return { id: r.id.slice(0, 24), label, createdAt: r.created_at, lastSeenAt: r.last_seen_at, current: r.id === currentId };
  });
}

/** Revoke one of the user's sessions by its public id prefix. Returns false if it doesn't exist. */
export function revokeSessionById(userId: string, publicId: string): boolean {
  if (!/^[a-f0-9]{24}$/.test(publicId)) return false;
  const row = db.prepare<[string, string], { id: string }>("SELECT id FROM sessions WHERE user_id = ? AND substr(id, 1, 24) = ?").get(userId, publicId);
  if (!row) return false;
  revokeSession(row.id);
  return true;
}

export function revokeOtherSessions(userId: string, keepId: string | null): number {
  const ids = db.prepare<[string], { id: string }>('SELECT id FROM sessions WHERE user_id = ?').all(userId).map((r) => r.id).filter((id) => id !== keepId);
  for (const id of ids) revokeSession(id);
  return ids.length;
}

/**
 * Attaches req.user when a valid, FULLY authenticated session cookie is present. Never rejects.
 *
 * This is the single choke point for the second factor. A session that has passed the password but not its
 * second factor gets `req.pending` and no `req.user` at all, so every guard and every route behaves exactly as
 * it would for a stranger — without any of them knowing that 2FA exists.
 */
export function loadSession(req: Request, _res: Response, next: NextFunction) {
  const token = sessionToken(req);
  if (!token) return next();
  const id = sha256(token);
  const row = db.prepare<[string], { user_id: string; expires_at: number; last_seen_at: number; auth_level: AuthLevel }>(
    'SELECT user_id, expires_at, last_seen_at, auth_level FROM sessions WHERE id = ?',
  ).get(id);
  if (!row) return next();
  const ts = Date.now();
  if (row.expires_at < ts) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
    return next();
  }
  const user = getUser(row.user_id);
  if (!user || user.disabled) return next();
  if (row.auth_level !== 'full') {
    // Not signed in. Deliberately no req.user, and no expiry slide — an abandoned half-login should die.
    req.pending = { sessionId: id, user, level: row.auth_level };
    return next();
  }
  if (ts - row.last_seen_at > 60_000) {
    db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?').run(ts, ts + config.sessionTtlMs, id);
  }
  req.user = user;
  req.sessionId = id;
  next();
}

/** The half-finished login, for the 2FA endpoints only. */
export function requirePending(req: Request): { sessionId: string; user: User; level: 'pending' | 'enrolling' } {
  if (!req.pending) throw new HttpError(401, 'Start signing in again');
  return req.pending;
}

/** The session id of the current request, whichever stage it is at. */
export function currentSessionIdFor(req: Request): string | null {
  const token = sessionToken(req);
  return token ? sha256(token) : null;
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(new HttpError(401, 'Authentication required'));
  next();
}

export function requireAdmin(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(new HttpError(401, 'Authentication required'));
  if (req.user.role !== 'admin') return next(new HttpError(403, 'Admin access required'));
  next();
}

/**
 * CSRF defence: state-changing API calls must carry `X-AuraMail: 1` (a custom header cannot be sent cross-site
 * without a CORS preflight, which we never allow). OAuth callbacks are GET and exempt by design.
 */
export function csrfGuard(req: Request, _res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('x-auramail') !== '1') return next(new HttpError(403, 'Missing X-AuraMail header'));
  next();
}

/** Current user id — use inside handlers mounted behind requireAuth. */
export function uid(req: Request): string {
  if (!req.user) throw new HttpError(401, 'Authentication required');
  return req.user.id;
}

export function purgeExpiredSessions() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
}
