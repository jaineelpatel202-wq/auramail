/**
 * The administrator's view of the people on this instance.
 *
 * It answers "who is here, what do they hold, and how well protected are they" — and nothing else. Every figure
 * is a COUNT or a SUM over columns that are already plaintext; not one of these queries decrypts a subject, an
 * address or a message body. An operator can see that someone holds 9,246 messages. They cannot see one of them,
 * and this file is deliberately written so that staying true is a matter of what is selected, not of discipline.
 */
import type { AdminUser } from '@shared/types';
import { db } from '../db';
import { closeUserStreams } from '../realtime/hub';
import { removeAllSubscriptions } from './notifications/push';
import { listUsers } from './users';

interface Counts {
  accounts: number;
  messages: number;
  storageBytes: number;
  sessions: number;
  factors: number;
  recoveryCodes: number;
}

/** One pass per table rather than per user, so a thousand accounts is still a handful of queries. */
function gatherCounts(): Map<string, Counts> {
  const out = new Map<string, Counts>();
  const bump = (id: string, patch: Partial<Counts>) => {
    const e = out.get(id) ?? { accounts: 0, messages: 0, storageBytes: 0, sessions: 0, factors: 0, recoveryCodes: 0 };
    Object.assign(e, patch);
    out.set(id, e);
  };
  for (const r of db.prepare<[], { user_id: string; n: number }>('SELECT user_id, COUNT(*) AS n FROM accounts GROUP BY user_id').all()) bump(r.user_id, { accounts: r.n });
  for (const r of db
    .prepare<[], { user_id: string; n: number; bytes: number | null }>('SELECT user_id, COUNT(*) AS n, SUM(size) AS bytes FROM messages GROUP BY user_id')
    .all())
    bump(r.user_id, { messages: r.n, storageBytes: r.bytes ?? 0 });
  // Only 'full' counts as a signed-in device: a row at auth_level 'pending' is someone stopped at the
  // second-factor prompt who has not got in, and showing that as a device would misread the account.
  for (const r of db
    .prepare<[number], { user_id: string; n: number }>("SELECT user_id, COUNT(*) AS n FROM sessions WHERE expires_at > ? AND auth_level = 'full' GROUP BY user_id")
    .all(Date.now()))
    bump(r.user_id, { sessions: r.n });
  for (const r of db.prepare<[], { user_id: string; n: number }>('SELECT user_id, COUNT(*) AS n FROM user_mfa GROUP BY user_id').all()) bump(r.user_id, { factors: r.n });
  for (const r of db
    .prepare<[], { user_id: string; n: number }>('SELECT user_id, COUNT(*) AS n FROM mfa_recovery_codes WHERE used_at IS NULL GROUP BY user_id')
    .all())
    bump(r.user_id, { recoveryCodes: r.n });
  return out;
}

export function listAdminUsers(): AdminUser[] {
  const counts = gatherCounts();
  const extra = new Map(
    db
      .prepare<[], { id: string; mfa_enforced: number; disabled_at: number | null; disabled_by: string | null; disabled_reason: string | null }>(
        'SELECT id, mfa_enforced, disabled_at, disabled_by, disabled_reason FROM users',
      )
      .all()
      .map((r) => [r.id, r]),
  );
  return listUsers().map((u) => {
    const c = counts.get(u.id) ?? { accounts: 0, messages: 0, storageBytes: 0, sessions: 0, factors: 0, recoveryCodes: 0 };
    const e = extra.get(u.id);
    return {
      ...u,
      ...(u.disabled && e?.disabled_at ? { suspension: { at: e.disabled_at, by: e.disabled_by, reason: e.disabled_reason } } : {}),
      mfa: { factors: c.factors, required: !!e?.mfa_enforced, recoveryCodes: c.recoveryCodes },
      usage: { accounts: c.accounts, messages: c.messages, storageBytes: c.storageBytes },
      sessions: c.sessions,
    };
  });
}

/** Record why an account was suspended, so the decision has an author and a date rather than just a flag. */
export function recordSuspension(userId: string, actorId: string, reason: string | null) {
  db.prepare('UPDATE users SET disabled_at = ?, disabled_by = ?, disabled_reason = ? WHERE id = ?').run(Date.now(), actorId, reason?.trim().slice(0, 500) || null, userId);
}

export function clearSuspension(userId: string) {
  db.prepare('UPDATE users SET disabled_at = NULL, disabled_by = NULL, disabled_reason = NULL WHERE id = ?').run(userId);
}

/**
 * End every session a user has, everywhere, without changing their password.
 *
 * Deleting the session rows is not enough on its own. An open /api/events stream authenticates once, when it
 * connects, and is then held in a map for as long as the socket lives — so a browser whose session has just
 * been deleted carries on receiving every new message's sender, subject and snippet. The same is true of a
 * push subscription, which is registered against the user and not against a session. An operator clicking this
 * is usually responding to a device they no longer trust, so all three have to go together.
 *
 * Everything goes — half-finished sign-ins and expired rows included — but the number returned is the count of
 * real devices, so the confirmation an operator reads matches the number the panel just showed them.
 */
export function signOutEverywhere(userId: string): number {
  const devices = db
    .prepare<[string, number], { n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND expires_at > ? AND auth_level = 'full'")
    .get(userId, Date.now())!.n;
  db.prepare('DELETE FROM push_devices WHERE session_id IN (SELECT id FROM sessions WHERE user_id = ?)').run(userId);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  removeAllSubscriptions(userId);
  closeUserStreams(userId);
  return devices;
}

/** Instance totals for the top of the panel. */
export function instanceSummary() {
  const one = <T>(sql: string, ...args: unknown[]) => db.prepare(sql).get(...(args as [])) as T;
  const users = one<{ n: number; admins: number; disabled: number }>(
    "SELECT COUNT(*) AS n, SUM(CASE WHEN role = 'admin' THEN 1 ELSE 0 END) AS admins, SUM(disabled) AS disabled FROM users",
  );
  const mail = one<{ messages: number; bytes: number | null }>('SELECT COUNT(*) AS messages, SUM(size) AS bytes FROM messages');
  const protectedUsers = one<{ n: number }>('SELECT COUNT(DISTINCT user_id) AS n FROM user_mfa');
  return {
    users: users.n,
    admins: users.admins ?? 0,
    disabled: users.disabled ?? 0,
    withTwoFactor: protectedUsers.n,
    messages: mail.messages,
    storageBytes: mail.bytes ?? 0,
  };
}
