import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import type { User } from '@shared/types';
import { db } from '../db';
import { config } from '../config';
import { getUser } from '../services/users';
import { HttpError } from '../lib/http';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User;
    }
  }
}

const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export function createSession(res: Response, userId: string) {
  const token = crypto.randomBytes(32).toString('base64url');
  const ts = Date.now();
  db.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)').run(
    sha256(token),
    userId,
    ts,
    ts + config.sessionTtlMs,
    ts,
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
  if (token) db.prepare('DELETE FROM sessions WHERE id = ?').run(sha256(token));
  res.clearCookie(config.sessionCookie, { path: '/' });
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
