/**
 * The session for a copy of AuraMail running on its owner's own Mac.
 *
 * Hosted, a sign-in screen is the thing standing between a stranger on the internet and someone's mail. Started
 * by AuraMail.app on a loopback socket, it stands between a person and their own mailbox on a Mac they have
 * already unlocked — so it is asked for nothing and protects nothing. This issues one session at launch and
 * hands it to the app, and the app opens straight into the mail.
 *
 * Everything else stays exactly as it was. `requireAuth` still runs, every query is still scoped by user id,
 * and the second-factor machinery is untouched — those are what make the server correct, not what make it
 * hosted, and removing them to save a screen would be how a local build quietly becomes the insecure one.
 */
import crypto from 'node:crypto';
import { db } from '../db';
import { config } from '../config';
import { listUsers } from '../services/users';
import crypto2 from 'node:crypto';

const sha256 = (s: string) => crypto2.createHash('sha256').update(s).digest('hex');

export interface LocalSession {
  token: string;
  userId: string;
  email: string;
}

/**
 * Issue the launch session. Returns null when there is nobody to sign in — a fresh install, where the app still
 * has to show the setup screen so a mailbox can be added.
 */
export function createLocalSession(): LocalSession | null {
  const users = listUsers();
  const owner = users.find((u) => u.role === 'admin') ?? users[0];
  if (!owner) return null;

  // One session per launch, and the previous launch's is dropped rather than left to expire: a token that
  // outlives the process it was minted for is a loose end, and nothing else is holding it.
  db.prepare("DELETE FROM sessions WHERE user_id = ? AND label_enc = 'local'").run(owner.id);

  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare(
    'INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at, label_enc, auth_level, mfa_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(sha256(token), owner.id, now, now + config.sessionTtlMs, now, 'local', 'full', now);

  return { token, userId: owner.id, email: owner.email };
}
