/**
 * Mailboxes signed in with Google / Microsoft instead of a password (IMAP and SMTP over XOAUTH2).
 *
 * Tokens live inside the account's encrypted blob — not in the shared integrations row — so each linked mailbox has
 * its own consent, and disconnecting calendar or cloud can never break mail. Access tokens are refreshed shortly
 * before they expire, one refresh at a time per account; when the provider revokes the grant (Gmail does this after
 * 7 days while an OAuth app is in "Testing"), the account is flagged so the UI can offer a Reconnect button instead
 * of retrying a dead login.
 */
import type { MailboxOAuth } from '@shared/types';
import { HttpError } from '../../lib/http';
import { getAccountWithSecret, saveMailboxOAuth, type AccountWithSecret } from '../accounts';
import { OAuthTokenError, PROVIDER_LABEL, refreshMailboxToken } from '../integrations/oauth';
import type { EndpointWithPassword } from './clients';

/** Refresh this long before the token actually expires. */
const REFRESH_SKEW_MS = 120_000;

export type MailboxCredentials = EndpointWithPassword & { accessToken?: string };

export function isOAuthAccount(account: AccountWithSecret): boolean {
  return !!account.secret.oauth;
}

function reconnectError(account: AccountWithSecret, oauth: MailboxOAuth, detail?: string): HttpError {
  const label = PROVIDER_LABEL[oauth.provider];
  return new HttpError(400, `${account.secret.email} needs to be reconnected to ${label}${detail ? ` (${detail})` : ''} — open Settings → Linked accounts and sign in again.`);
}

const refreshing = new Map<string, Promise<string>>();

/** A usable access token for this mailbox, refreshing (and saving) it when it is about to expire. */
export async function accessTokenFor(userId: string, account: AccountWithSecret): Promise<string> {
  const oauth = account.secret.oauth;
  if (!oauth) throw new HttpError(500, 'This mailbox does not use OAuth sign-in');
  if (oauth.needsReconnect) throw reconnectError(account, oauth, oauth.lastError);
  if (oauth.accessToken && oauth.expiresAt && oauth.expiresAt - REFRESH_SKEW_MS > Date.now()) return oauth.accessToken;

  const key = `${userId}|${account.id}`;
  const inflight = refreshing.get(key);
  if (inflight) return inflight;
  const job = (async () => {
    if (!oauth.refreshToken) throw reconnectError(account, oauth, 'no refresh token');
    try {
      const grant = await refreshMailboxToken(oauth.provider, oauth.refreshToken);
      saveMailboxOAuth(userId, account.id, {
        ...oauth,
        accessToken: grant.accessToken,
        refreshToken: grant.refreshToken ?? oauth.refreshToken,
        expiresAt: grant.expiresAt,
        scopes: grant.scopes.length ? grant.scopes : oauth.scopes,
        needsReconnect: false,
        lastError: undefined,
      });
      return grant.accessToken;
    } catch (err) {
      const fatal = err instanceof OAuthTokenError && ['invalid_grant', 'invalid_client', 'unauthorized_client', 'invalid_scope'].includes(err.code);
      if (fatal) {
        saveMailboxOAuth(userId, account.id, { ...oauth, accessToken: undefined, expiresAt: undefined, needsReconnect: true, lastError: (err as Error).message });
        throw reconnectError(account, oauth, (err as Error).message);
      }
      // Network/5xx: keep the grant, let the caller retry later
      throw new HttpError(502, `Could not refresh ${PROVIDER_LABEL[oauth.provider]} access for ${account.secret.email}: ${(err as Error).message}`);
    }
  })();
  refreshing.set(key, job);
  try {
    return await job;
  } finally {
    refreshing.delete(key);
  }
}

/** IMAP/SMTP settings plus whatever this account authenticates with (password, or a fresh OAuth token). */
export async function credentialsFor(userId: string, account: AccountWithSecret, kind: 'imap' | 'smtp'): Promise<MailboxCredentials> {
  const endpoint = account.secret[kind];
  if (!account.secret.oauth) return endpoint;
  return { ...endpoint, accessToken: await accessTokenFor(userId, account) };
}

/** Same, by account id (throws 404 when it's gone). */
export async function credentialsById(userId: string, accountId: string, kind: 'imap' | 'smtp'): Promise<MailboxCredentials> {
  const account = getAccountWithSecret(userId, accountId);
  if (!account) throw new HttpError(404, 'Account not found');
  return credentialsFor(userId, account, kind);
}

/**
 * Mark a mailbox as needing sign-in again. Called when the server answers AUTHENTICATE/AUTH with a permanent failure,
 * which is how a revoked token shows up on IMAP/SMTP (the token itself looks fine until it is used).
 */
export function markNeedsReconnect(userId: string, account: AccountWithSecret, detail: string): boolean {
  const oauth = account.secret.oauth;
  if (!oauth || oauth.needsReconnect) return false;
  saveMailboxOAuth(userId, account.id, { ...oauth, accessToken: undefined, expiresAt: undefined, needsReconnect: true, lastError: detail.slice(0, 200) });
  return true;
}

/** Does this IMAP/SMTP failure mean the OAuth grant is dead rather than the server being unhappy? */
export function isAuthFailure(err: unknown): boolean {
  const msg = (err as Error)?.message ?? '';
  const code = (err as { responseStatus?: string; responseCode?: number })?.responseStatus ?? '';
  return /AUTHENTICATIONFAILED|invalid_grant|invalid credentials|authentication failed|5\.7\.\d+|535/i.test(`${msg} ${code}`);
}
