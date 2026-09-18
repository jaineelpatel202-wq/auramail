import type { Role, User } from '@shared/types';
import { db, tx } from '../db';
import { decryptInstance, encryptInstance, instanceHash } from '../crypto/cipher';
import { forgetUserKeys, generateWrappedDek } from '../crypto/keys';
import { hashPassword } from '../auth/passwords';
import { newId } from '../lib/ids';
import { bus } from '../lib/bus';
import { deleteUserBlobs } from '../crypto/blobs';
import { closeUserStreams } from '../realtime/hub';
import { removeAllSubscriptions } from './notifications/push';

interface UserRow {
  id: string;
  login_hash: string;
  profile_enc: string;
  password_hash: string;
  role: Role;
  wrapped_dek: string;
  disabled: number;
  created_at: number;
  updated_at: number;
  last_login_at: number | null;
}

const normalizeEmail = (email: string) => email.trim().toLowerCase();

export function rowToUser(row: UserRow): User {
  const profile = decryptInstance<{ name: string; email: string }>(row.profile_enc);
  return {
    id: row.id,
    name: profile.name,
    email: profile.email,
    role: row.role,
    disabled: !!row.disabled,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at,
  };
}

export function countUsers(): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
}

export function getUserRow(id: string): UserRow | undefined {
  return db.prepare<[string], UserRow>('SELECT * FROM users WHERE id = ?').get(id);
}

export function getUser(id: string): User | null {
  const row = getUserRow(id);
  return row ? rowToUser(row) : null;
}

export function findUserRowByEmail(email: string): UserRow | undefined {
  return db.prepare<[string], UserRow>('SELECT * FROM users WHERE login_hash = ?').get(instanceHash(normalizeEmail(email)));
}

export function listUsers(): User[] {
  return db.prepare<[], UserRow>('SELECT * FROM users ORDER BY created_at').all().map(rowToUser);
}

export async function createUser(
  input: { name: string; email: string; password: string; role: Role },
  opts: { onlyIfNoUsers?: boolean } = {},
): Promise<User> {
  const email = normalizeEmail(input.email);
  if (findUserRowByEmail(email)) throw Object.assign(new Error('A user with this email already exists'), { status: 409 });
  const id = newId();
  const ts = Date.now();
  const passwordHash = await hashPassword(input.password);
  // Re-check after the async hash, right before the insert (no await in between): two concurrent first-run setups
  // can't both create an administrator.
  if (opts.onlyIfNoUsers && countUsers() > 0) throw Object.assign(new Error('Setup already completed'), { status: 409 });
  if (findUserRowByEmail(email)) throw Object.assign(new Error('A user with this email already exists'), { status: 409 });
  db.prepare(
    `INSERT INTO users (id, login_hash, profile_enc, password_hash, role, wrapped_dek, disabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
  ).run(id, instanceHash(email), encryptInstance({ name: input.name.trim(), email }), passwordHash, input.role, generateWrappedDek(), ts, ts);
  return getUser(id)!;
}

export async function updateUser(
  id: string,
  patch: { name?: string; email?: string; password?: string; role?: Role; disabled?: boolean },
): Promise<User> {
  const row = getUserRow(id);
  if (!row) throw Object.assign(new Error('User not found'), { status: 404 });
  const current = rowToUser(row);
  const name = patch.name?.trim() ?? current.name;
  const email = patch.email ? normalizeEmail(patch.email) : current.email;
  if (email !== current.email) {
    const clash = findUserRowByEmail(email);
    if (clash && clash.id !== id) throw Object.assign(new Error('A user with this email already exists'), { status: 409 });
  }
  const passwordHash = patch.password ? await hashPassword(patch.password) : row.password_hash;
  tx(() => {
    db.prepare(
      `UPDATE users SET login_hash = ?, profile_enc = ?, password_hash = ?, role = ?, disabled = ?, updated_at = ? WHERE id = ?`,
    ).run(
      instanceHash(email),
      encryptInstance({ name, email }),
      passwordHash,
      patch.role ?? row.role,
      patch.disabled === undefined ? row.disabled : patch.disabled ? 1 : 0,
      Date.now(),
      id,
    );
    if (patch.password || patch.disabled) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      db.prepare('DELETE FROM push_devices WHERE user_id = ?').run(id);
      removeAllSubscriptions(id);
    }
  });
  // Live event streams outlive the session check at connect time: close them so a revoked session stops receiving mail.
  if (patch.password || patch.disabled) closeUserStreams(id);
  if (patch.disabled !== undefined && patch.disabled !== !!row.disabled) {
    bus.emit('user:status', { userId: id, disabled: patch.disabled });
  }
  return getUser(id)!;
}

export function deleteUser(id: string) {
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  db.prepare('DELETE FROM ai_cache WHERE user_id = ?').run(id);
  db.prepare('DELETE FROM search_index WHERE user_id = ?').run(id);
  deleteUserBlobs(id);
  forgetUserKeys(id);
  closeUserStreams(id);
  bus.emit('user:deleted', { userId: id });
}

export function touchLogin(id: string) {
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), id);
}
