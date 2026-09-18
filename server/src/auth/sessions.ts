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
    }
  }
}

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

export function createSession(res: Response, userId: string, req?: Request) {
  const token = crypto.randomBytes(32).toString('base64url');
  const ts = Date.now();
  const label = deviceLabel(req?.get('user-agent'));
  db.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, label_enc) VALUES (?, ?, ?, ?, ?, ?)').run(
    sha256(token),
    userId,
    ts,
    ts + config.sessionTtlMs,
    ts,
    encryptInstance(label),
  );
  res.cookie(config.sessionCookie, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.publicUrl.startsWith('https://'),
    maxAge: config.sessionTtlMs,
    path: '/',
  });
}

export function destroySession(req: Request, res: Response) {
  const token = req.cookies?.[config.sessionCookie];
  if (token) revokeSession(sha256(token));
  res.clearCookie(config.sessionCookie, { path: '/' });
}

/** Delete a session and the push devices it registered (a signed-out phone must stop getting alerts). */
export function revokeSession(sessionId: string) {
  db.prepare('DELETE FROM push_devices WHERE session_id = ?').run(sessionId);
  db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
}

/** The id (sha256 of the token) of the session making this request. */
export function currentSessionId(req: Request): string | null {
  const token = req.cookies?.[config.sessionCookie];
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

/** Attaches req.user when a valid session cookie is present. Never rejects. */
export function loadSession(req: Request, _res: Response, next: NextFunction) {
  const token = req.cookies?.[config.sessionCookie];
  if (!token) return next();
  const id = sha256(token);
  const row = db.prepare<[string], { user_id: string; expires_at: number; last_seen_at: number }>(
    'SELECT user_id, expires_at, last_seen_at FROM sessions WHERE id = ?',
  ).get(id);
  if (!row) return next();
  const ts = Date.now();
  if (row.expires_at < ts) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
    return next();
  }
  const user = getUser(row.user_id);
  if (!user || user.disabled) return next();
  if (ts - row.last_seen_at > 60_000) {
    db.prepare('UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?').run(ts, ts + config.sessionTtlMs, id);
  }
  req.user = user;
  next();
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
