import type { Account, AccountInput, AccountPatch, MailboxOAuth, ProviderPreset, SaveToSentMode, ServerEndpoint } from '@shared/types';
import { db } from '../db';
import { blindHash, decryptJson, encryptJson } from '../crypto/cipher';
import { newId } from '../lib/ids';
import { bus } from '../lib/bus';
import { HttpError } from '../lib/http';
import { BlockedHostError, resolvePublicHost } from '../lib/netguard';
import { resetFolderHistory } from './store';

/** Decrypted account record including credentials. NEVER send to the client. */
export interface AccountSecret {
  email: string;
  displayName: string;
  provider: string;
  saveCopyToSent: SaveToSentMode;
  imap: ServerEndpoint & { password: string };
  smtp: ServerEndpoint & { password: string };
  /** present when the mailbox is signed in with Google/Microsoft (then the passwords above are empty) */
  oauth?: MailboxOAuth;
}

export interface AccountWithSecret extends Account {
  secret: AccountSecret;
}

interface AccountRow {
  id: string;
  user_id: string;
  email_hash: string;
  data_enc: string;
  color: string;
  sort_order: number;
  sync_enabled: number;
  sync_days: number;
  created_at: number;
  updated_at: number;
  last_sync_at: number | null;
}

const PALETTE = ['#0A84FF', '#AF52DE', '#FF9F0A', '#30D158', '#FF375F', '#64D2FF', '#5E5CE6', '#FFD60A'];

function toAccount(row: AccountRow, secret: AccountSecret): Account {
  const strip = ({ password: _p, ...rest }: ServerEndpoint & { password: string }): ServerEndpoint => rest;
  return {
    id: row.id,
    email: secret.email,
    displayName: secret.displayName,
    color: row.color,
    provider: secret.provider,
    syncEnabled: !!row.sync_enabled,
    ...(secret.oauth
      ? { oauthProvider: secret.oauth.provider, oauthConnectedAt: secret.oauth.connectedAt, ...(secret.oauth.needsReconnect ? { needsReconnect: true } : {}) }
      : {}),
    syncDays: row.sync_days,
    sortOrder: row.sort_order,
    saveCopyToSent: secret.saveCopyToSent,
    imap: strip(secret.imap),
    smtp: strip(secret.smtp),
    createdAt: row.created_at,
    lastSyncAt: row.last_sync_at,
  };
}

export function listAccountsWithSecrets(userId: string): AccountWithSecret[] {
  const rows = db
    .prepare<[string], AccountRow>('SELECT * FROM accounts WHERE user_id = ? ORDER BY sort_order, created_at')
    .all(userId);
  return rows.map((row) => {
    const secret = decryptJson<AccountSecret>(userId, row.data_enc);
    return { ...toAccount(row, secret), secret };
  });
}

export function listAccounts(userId: string): Account[] {
  return listAccountsWithSecrets(userId).map(({ secret: _s, ...account }) => account);
}

export function getAccountWithSecret(userId: string, accountId: string): AccountWithSecret | null {
  const row = db.prepare<[string, string], AccountRow>('SELECT * FROM accounts WHERE id = ? AND user_id = ?').get(accountId, userId);
  if (!row) return null;
  const secret = decryptJson<AccountSecret>(userId, row.data_enc);
  return { ...toAccount(row, secret), secret };
}

export function getAccount(userId: string, accountId: string): Account | null {
  const a = getAccountWithSecret(userId, accountId);
  if (!a) return null;
  const { secret: _s, ...account } = a;
  return account;
}

export function requireAccount(userId: string, accountId: string): AccountWithSecret {
  const a = getAccountWithSecret(userId, accountId);
  if (!a) throw new HttpError(404, 'Account not found');
  return a;
}

/** Every (userId, accountId) pair with sync enabled — used by the mail engine at boot. */
export function listSyncTargets(): { userId: string; accountId: string }[] {
  return db
    .prepare<[], { user_id: string; id: string }>(
      `SELECT a.user_id, a.id FROM accounts a JOIN users u ON u.id = a.user_id WHERE a.sync_enabled = 1 AND u.disabled = 0`,
    )
    .all()
    .map((r) => ({ userId: r.user_id, accountId: r.id }));
}

/** Input for a mailbox created by signing in with Google/Microsoft (no passwords). */
export type CreateAccountInput = AccountInput & { oauth?: MailboxOAuth };

export function createAccount(userId: string, input: CreateAccountInput): Account {
  const email = input.email.trim();
  const emailHash = blindHash(userId, email.toLowerCase(), 'account');
  if (db.prepare('SELECT 1 FROM accounts WHERE user_id = ? AND email_hash = ?').get(userId, emailHash)) {
    throw new HttpError(409, 'This email account is already linked');
  }
  if (!input.oauth && (!input.imap.password || !input.smtp.password)) throw new HttpError(400, 'IMAP and SMTP passwords are required');
  const count = (db.prepare('SELECT COUNT(*) AS n FROM accounts WHERE user_id = ?').get(userId) as { n: number }).n;
  const secret: AccountSecret = {
    email,
    displayName: input.displayName.trim() || email,
    provider: input.provider ?? 'custom',
    saveCopyToSent: input.saveCopyToSent ?? 'auto',
    imap: { host: input.imap.host.trim(), port: input.imap.port, secure: input.imap.secure, user: input.imap.user.trim(), password: input.imap.password ?? '' },
    smtp: { host: input.smtp.host.trim(), port: input.smtp.port, secure: input.smtp.secure, user: input.smtp.user.trim(), password: input.smtp.password ?? '' },
    ...(input.oauth ? { oauth: input.oauth } : {}),
  };
  const id = newId();
  const ts = Date.now();
  db.prepare(
    `INSERT INTO accounts (id, user_id, email_hash, data_enc, color, sort_order, sync_enabled, sync_days, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId,
    emailHash,
    encryptJson(userId, secret),
    input.color ?? PALETTE[count % PALETTE.length],
    count,
    input.syncEnabled === false ? 0 : 1,
    input.syncDays ?? 90,
    ts,
    ts,
  );
  bus.emit('account:created', { userId, accountId: id });
  return getAccount(userId, id)!;
}

export function updateAccount(userId: string, accountId: string, patch: AccountPatch): Account {
  const current = requireAccount(userId, accountId);
  const s = current.secret;
  const email = patch.email?.trim() ?? s.email;
  const next: AccountSecret = {
    email,
    displayName: patch.displayName?.trim() || s.displayName,
    provider: patch.provider ?? s.provider,
    saveCopyToSent: patch.saveCopyToSent ?? s.saveCopyToSent,
    imap: mergeEndpoint(s.imap, patch.imap, 'IMAP'),
    smtp: mergeEndpoint(s.smtp, patch.smtp, 'SMTP'),
    // Carry the sign-in over: without this, changing a colour or toggling sync would throw away the refresh token
    // and leave an OAuth mailbox asking for a password its provider no longer accepts.
    ...(s.oauth ? { oauth: s.oauth } : {}),
  };
  db.prepare(
    `UPDATE accounts SET email_hash = ?, data_enc = ?, color = ?, sort_order = ?, sync_enabled = ?, sync_days = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`,
  ).run(
    blindHash(userId, email.toLowerCase(), 'account'),
    encryptJson(userId, next),
    patch.color ?? current.color,
    patch.sortOrder ?? current.sortOrder,
    patch.syncEnabled === undefined ? (current.syncEnabled ? 1 : 0) : patch.syncEnabled ? 1 : 0,
    patch.syncDays ?? current.syncDays,
    Date.now(),
    accountId,
    userId,
  );
  // A different sync window means there may be more history to fetch: let the walk resume from where it stopped.
  if (patch.syncDays !== undefined && patch.syncDays !== current.syncDays) resetFolderHistory(userId, accountId);
  bus.emit('account:updated', { userId, accountId });
  return getAccount(userId, accountId)!;
}

export function deleteAccount(userId: string, accountId: string) {
  requireAccount(userId, accountId);
  db.prepare('DELETE FROM accounts WHERE id = ? AND user_id = ?').run(accountId, userId);
  bus.emit('account:removed', { userId, accountId });
}

export function markAccountSynced(accountId: string, at = Date.now()) {
  db.prepare('UPDATE accounts SET last_sync_at = ? WHERE id = ?').run(at, accountId);
}

type EndpointSecret = AccountSecret['imap'];

/**
 * Apply an endpoint patch. Pointing saved credentials somewhere else (server, port, TLS mode or username) requires
 * the password to be entered again, so a stolen session can't send the stored password to another server.
 */
export function mergeEndpoint(base: EndpointSecret, patch: Partial<EndpointSecret> | undefined, label: 'IMAP' | 'SMTP'): EndpointSecret {
  const next: EndpointSecret = { ...base, ...stripUndefined(patch), password: patch?.password || base.password };
  const redirected =
    next.host.trim().toLowerCase() !== base.host.trim().toLowerCase() || next.port !== base.port || next.secure !== base.secure || next.user !== base.user;
  if (redirected && !patch?.password) {
    throw new HttpError(400, `Enter the ${label} password again to change its server, port, security or username.`);
  }
  return next;
}

/** Early, friendly check that mail server hosts aren't private/internal addresses (enforced again when connecting). */
export async function assertMailHostsAllowed(...hosts: (string | undefined)[]) {
  for (const host of hosts) {
    if (!host) continue;
    try {
      await resolvePublicHost(host);
    } catch (err) {
      if (err instanceof BlockedHostError) throw new HttpError(400, err.message);
      // Unresolvable names are reported by the connection test / sync status instead.
    }
  }
}

function stripUndefined<T extends object>(obj: T | undefined): Partial<T> {
  if (!obj) return {};
  const out: Partial<T> = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined && k !== 'password') (out as Record<string, unknown>)[k] = v;
  return out;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'gmail',
    name: 'Gmail / Google Workspace',
    imap: { host: 'imap.gmail.com', port: 993, secure: true },
    smtp: { host: 'smtp.gmail.com', port: 465, secure: true },
    note: 'Use an App Password (Google Account → Security → 2-Step Verification → App passwords). Gmail saves sent mail automatically.',
  },
  {
    id: 'outlook',
    name: 'Outlook / Microsoft 365',
    imap: { host: 'outlook.office365.com', port: 993, secure: true },
    smtp: { host: 'smtp.office365.com', port: 587, secure: false },
    note: 'IMAP must be enabled for the mailbox. Microsoft has switched off passwords for IMAP/SMTP — use "Continue with Microsoft".',
  },
  {
    id: 'nhsmail',
    name: 'NHSmail (nhs.net)',
    imap: { host: 'outlook.office365.com', port: 993, secure: true },
    smtp: { host: 'smtp.office365.com', port: 587, secure: false },
    note: 'NHSmail runs on Microsoft 365 and has no app passwords: use "Continue with Microsoft". Your NHSmail administrators may need to approve AuraMail first.',
  },
  {
    id: 'yahoo',
    name: 'Yahoo Mail',
    imap: { host: 'imap.mail.yahoo.com', port: 993, secure: true },
    smtp: { host: 'smtp.mail.yahoo.com', port: 465, secure: true },
    note: 'Generate an app password in Yahoo Account Security.',
  },
  {
    id: 'icloud',
    name: 'iCloud Mail',
    imap: { host: 'imap.mail.me.com', port: 993, secure: true },
    smtp: { host: 'smtp.mail.me.com', port: 587, secure: false },
    note: 'Use an app-specific password from appleid.apple.com.',
  },
  {
    id: 'zoho',
    name: 'Zoho Mail',
    imap: { host: 'imap.zoho.com', port: 993, secure: true },
    smtp: { host: 'smtp.zoho.com', port: 465, secure: true },
  },
  {
    id: 'fastmail',
    name: 'Fastmail',
    imap: { host: 'imap.fastmail.com', port: 993, secure: true },
    smtp: { host: 'smtp.fastmail.com', port: 465, secure: true },
    note: 'Create an app password under Settings → Privacy & Security.',
  },
  {
    id: 'gmx',
    name: 'GMX',
    imap: { host: 'imap.gmx.com', port: 993, secure: true },
    smtp: { host: 'mail.gmx.com', port: 587, secure: false },
  },
  {
    id: 'custom',
    name: 'Other IMAP / SMTP',
    imap: { host: '', port: 993, secure: true },
    smtp: { host: '', port: 465, secure: true },
  },
];

/* ───────────── Mailboxes signed in with Google / Microsoft ───────────── */

/** Update just the OAuth tokens of a mailbox (called on refresh, revoke and reconnect). */
export function saveMailboxOAuth(userId: string, accountId: string, oauth: MailboxOAuth) {
  const current = requireAccount(userId, accountId);
  const secret: AccountSecret = { ...current.secret, oauth };
  db.prepare('UPDATE accounts SET data_enc = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(encryptJson(userId, secret), Date.now(), accountId, userId);
}

/**
 * Link (or re-link) a mailbox from a completed OAuth sign-in. Re-signing in to an address that is already linked
 * refreshes its tokens instead of creating a duplicate — that is also how the "Reconnect" button works.
 */
export function linkOAuthMailbox(
  userId: string,
  input: { email: string; provider: 'google' | 'microsoft'; oauth: MailboxOAuth; displayName?: string },
): { account: Account; relinked: boolean } {
  const email = input.email.trim();
  const preset = PROVIDER_PRESETS.find((p) => p.id === (input.provider === 'google' ? 'gmail' : /@nhs\.net$/i.test(email) ? 'nhsmail' : 'outlook'))!;
  const existing = db.prepare<[string, string], { id: string }>('SELECT id FROM accounts WHERE user_id = ? AND email_hash = ?').get(userId, blindHash(userId, email.toLowerCase(), 'account'));
  if (existing) {
    const current = requireAccount(userId, existing.id);
    const previous = current.secret.oauth;
    // Google only returns a refresh token on the first consent — keep the old one when it doesn't send a new one
    saveMailboxOAuth(userId, existing.id, { ...input.oauth, connectedAt: Date.now(), refreshToken: input.oauth.refreshToken ?? previous?.refreshToken });
    return { account: getAccount(userId, existing.id)!, relinked: true };
  }
  const account = createAccount(userId, {
    email,
    displayName: input.displayName?.trim() || email,
    provider: preset.id,
    saveCopyToSent: input.provider === 'google' ? 'never' : 'auto',
    imap: { ...preset.imap, user: email },
    smtp: { ...preset.smtp, user: email },
    oauth: input.oauth,
  });
  return { account, relinked: false };
}
