/**
 * OWNER: Agent D (platform). OAuth 2.0 (authorization code + PKCE) for Google and Microsoft, token refresh, and
 * authenticated REST helpers shared by calendar & cloud integrations. Plain `fetch`, no SDKs.
 */
import crypto from 'node:crypto';
import { config } from '../../config';
import { getMasterKey, hkdf } from '../../crypto/keys';
import { HttpError } from '../../lib/http';
import {
  deleteIntegration,
  getIntegration,
  getOAuthClientConfig,
  saveIntegration,
  type IntegrationProvider,
  type IntegrationTokens,
  type OAuthClientConfig,
  type OAuthProvider,
} from './store';

export const PROVIDER_LABEL: Record<IntegrationProvider, string> = {
  google: 'Google',
  microsoft: 'Microsoft',
  dropbox: 'Dropbox',
};

export const GOOGLE_SCOPES = [
  'openid',
  'email',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/drive.file',
];
export const MICROSOFT_SCOPES = ['offline_access', 'User.Read', 'Calendars.ReadWrite', 'Files.ReadWrite'];

/**
 * Mailbox sign-in scopes (IMAP/SMTP over XOAUTH2). Kept apart from the calendar/cloud scopes above so a mailbox's
 * tokens are independent of the account-wide integration — and so each linked mailbox has its own consent.
 * Google's https://mail.google.com/ is a *restricted* scope: the instance's own OAuth client must request it.
 */
export const GOOGLE_MAIL_SCOPES = ['openid', 'email', 'https://mail.google.com/'];
export const MICROSOFT_MAIL_SCOPES = [
  'offline_access',
  'openid',
  'email',
  'https://outlook.office.com/IMAP.AccessAsUser.All',
  'https://outlook.office.com/SMTP.Send',
];

export type OAuthIntent = 'integration' | 'mailbox';

export function scopesFor(provider: OAuthProvider, intent: OAuthIntent): string[] {
  if (intent === 'mailbox') return provider === 'google' ? GOOGLE_MAIL_SCOPES : MICROSOFT_MAIL_SCOPES;
  return provider === 'google' ? GOOGLE_SCOPES : MICROSOFT_SCOPES;
}

const STATE_TTL_MS = 10 * 60_000;
const b64url = (buf: Buffer) => buf.toString('base64url');

function tenantOf(cfg: OAuthClientConfig) {
  const t = cfg.tenant?.trim() || 'common';
  return /^[A-Za-z0-9.-]{1,100}$/.test(t) ? t : 'common';
}

function endpoints(provider: OAuthProvider, cfg: OAuthClientConfig) {
  if (provider === 'google') {
    return { authorize: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token' };
  }
  const base = `https://login.microsoftonline.com/${tenantOf(cfg)}/oauth2/v2.0`;
  return { authorize: `${base}/authorize`, token: `${base}/token` };
}

export function redirectUri(provider: OAuthProvider): string {
  return `${config.publicUrl.replace(/\/+$/, '')}/api/integrations/${provider}/callback`;
}

export function requireClientConfig(provider: OAuthProvider): OAuthClientConfig {
  const cfg = getOAuthClientConfig(provider);
  if (!cfg) {
    throw new HttpError(400, `${PROVIDER_LABEL[provider]} integration is not configured. An administrator must add the OAuth client ID and secret first.`);
  }
  return cfg;
}

/* ───────────── Signed state (CSRF) + PKCE ───────────── */

let stateKey: Buffer | null = null;
const key = () => (stateKey ??= hkdf(getMasterKey(), 'auramail/oauth-state'));
const hmac = (data: string) => crypto.createHmac('sha256', key()).update(data).digest();

interface StatePayload {
  u: string;
  p: OAuthProvider;
  n: string;
  e: number;
  /** what the consent is for; absent = 'integration' (states issued before mailbox sign-in existed) */
  k?: OAuthIntent;
}

const usedNonces = new Map<string, number>();

export function createState(userId: string, provider: OAuthProvider, intent: OAuthIntent = 'integration'): { state: string; verifier: string } {
  const payload: StatePayload = { u: userId, p: provider, n: b64url(crypto.randomBytes(16)), e: Date.now() + STATE_TTL_MS, k: intent };
  const body = b64url(Buffer.from(JSON.stringify(payload)));
  const sig = b64url(hmac(`state|${body}`));
  return { state: `${body}.${sig}`, verifier: b64url(hmac(`pkce|${body}`)) };
}

/** The intent a state was created for, without verifying it (the callback needs to know which flow to run). */
export function stateIntent(state: string): OAuthIntent {
  try {
    const payload = JSON.parse(Buffer.from((state.split('.')[0] ?? ''), 'base64url').toString('utf8')) as StatePayload;
    return payload.k === 'mailbox' ? 'mailbox' : 'integration';
  } catch {
    return 'integration';
  }
}

/**
 * The user a state belongs to, after checking its signature, expiry and provider — without consuming it.
 * The callback uses this when the browser that finishes the sign-in has no AuraMail session of its own: the native
 * apps open the provider in the system browser, which the user may never have logged into. The state is unguessable
 * (HMAC over the master key), short-lived and single-use, which is exactly what it exists to prove.
 */
export function stateOwner(state: string, provider: OAuthProvider): string {
  const payload = parseState(state, provider);
  return payload.u;
}

/** Verify signature, expiry, provider, owner and single use. Returns the PKCE verifier bound to this state. */
export function verifyState(state: string, userId: string, provider: OAuthProvider, intent: OAuthIntent = 'integration'): string {
  const { payload, body } = parseStateFull(state, provider);
  if ((payload.k ?? 'integration') !== intent) throw new HttpError(400, 'OAuth state does not match this sign-in');
  if (payload.u !== userId) throw new HttpError(403, 'This authorization was started by a different AuraMail user');
  const ts = Date.now();
  for (const [n, exp] of usedNonces) if (exp < ts) usedNonces.delete(n);
  if (usedNonces.has(payload.n)) throw new HttpError(400, 'This authorization response was already used');
  usedNonces.set(payload.n, payload.e);
  return b64url(hmac(`pkce|${body}`));
}

function parseState(state: string, provider: OAuthProvider): StatePayload {
  return parseStateFull(state, provider).payload;
}

/** Signature, expiry and provider checks shared by verifyState and stateOwner. */
function parseStateFull(state: string, provider: OAuthProvider): { payload: StatePayload; body: string } {
  const [body, sig] = state.split('.');
  if (!body || !sig) throw new HttpError(400, 'Invalid OAuth state');
  const expected = hmac(`state|${body}`);
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) throw new HttpError(400, 'Invalid OAuth state');
  let payload: StatePayload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as StatePayload;
  } catch {
    throw new HttpError(400, 'Invalid OAuth state');
  }
  if (payload.p !== provider) throw new HttpError(400, 'OAuth state does not match this provider');
  if (typeof payload.e !== 'number' || payload.e < Date.now()) throw new HttpError(400, 'The sign-in link expired. Please try connecting again.');
  if (typeof payload.u !== 'string' || !payload.u) throw new HttpError(400, 'Invalid OAuth state');
  return { payload, body };
}

export function buildConsentUrl(userId: string, provider: OAuthProvider, intent: OAuthIntent = 'integration'): string {
  const cfg = requireClientConfig(provider);
  const { state, verifier } = createState(userId, provider, intent);
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const params = new URLSearchParams({
    client_id: cfg.clientId,
    redirect_uri: redirectUri(provider),
    response_type: 'code',
    scope: scopesFor(provider, intent).join(' '),
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  });
  if (provider === 'google') {
    params.set('access_type', 'offline');
    params.set('prompt', 'consent');
    // Mailbox consent stays self-contained: no scopes carried over from the calendar/cloud connection
    if (intent === 'integration') params.set('include_granted_scopes', 'true');
  } else {
    params.set('response_mode', 'query');
    params.set('prompt', 'select_account');
  }
  return `${endpoints(provider, cfg).authorize}?${params.toString()}`;
}

/* ───────────── Token endpoint ───────────── */

interface TokenResponse {
  access_token: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  id_token?: string;
  token_type?: string;
}

export class OAuthTokenError extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

async function tokenRequest(provider: OAuthProvider, cfg: OAuthClientConfig, params: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(endpoints(provider, cfg).token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...params }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as Partial<TokenResponse> & { error?: string; error_description?: string };
  if (!res.ok || !json.access_token) {
    throw new OAuthTokenError(json.error ?? `http_${res.status}`, json.error_description?.split('\r\n')[0] || json.error || `Token request failed (${res.status})`);
  }
  return json as TokenResponse;
}

export interface OAuthGrant {
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  scopes: string[];
  email?: string;
}

/** Exchange a mailbox authorization code. Tokens are returned, not stored: they live with the account. */
export async function exchangeMailboxCode(provider: OAuthProvider, code: string, verifier: string): Promise<OAuthGrant> {
  const cfg = requireClientConfig(provider);
  const scopes = scopesFor(provider, 'mailbox');
  let token: TokenResponse;
  try {
    token = await tokenRequest(provider, cfg, {
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri(provider),
      code_verifier: verifier,
      ...(provider === 'microsoft' ? { scope: scopes.join(' ') } : {}),
    });
  } catch (err) {
    throw new HttpError(400, `${PROVIDER_LABEL[provider]} sign-in failed: ${(err as Error).message}`);
  }
  return {
    accessToken: token.access_token,
    refreshToken: token.refresh_token,
    expiresAt: token.expires_in ? Date.now() + token.expires_in * 1000 : undefined,
    scopes: (token.scope ?? scopes.join(' ')).split(/\s+/).filter(Boolean),
    email: emailFromIdToken(token.id_token) ?? (await fetchAccountEmail(provider, token.access_token)),
  };
}

/** Refresh a mailbox access token. Throws OAuthTokenError('invalid_grant') when the user must sign in again. */
export async function refreshMailboxToken(provider: OAuthProvider, refreshToken: string): Promise<OAuthGrant> {
  const cfg = requireClientConfig(provider);
  const scopes = scopesFor(provider, 'mailbox');
  const token = await tokenRequest(provider, cfg, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    ...(provider === 'microsoft' ? { scope: scopes.join(' ') } : {}),
  });
  return {
    accessToken: token.access_token,
    refreshToken: token.refresh_token ?? refreshToken,
    expiresAt: token.expires_in ? Date.now() + token.expires_in * 1000 : undefined,
    scopes: (token.scope ?? scopes.join(' ')).split(/\s+/).filter(Boolean),
  };
}

/** The signed-in address, read from the id_token (no extra request). Signature isn't checked: it came from the token endpoint over TLS. */
export function emailFromIdToken(idToken: string | undefined): string | undefined {
  if (!idToken) return undefined;
  try {
    const claims = JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8')) as {
      email?: string;
      preferred_username?: string;
      upn?: string;
    };
    const email = claims.email ?? claims.preferred_username ?? claims.upn;
    return email && /^[^\s@]+@[^\s@]+$/.test(email) ? email : undefined;
  } catch {
    return undefined;
  }
}

async function fetchAccountEmail(provider: OAuthProvider, accessToken: string): Promise<string | undefined> {
  try {
    const url = provider === 'google' ? 'https://openidconnect.googleapis.com/v1/userinfo' : 'https://graph.microsoft.com/v1.0/me?$select=mail,userPrincipalName';
    const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return undefined;
    const json = (await res.json()) as { email?: string; mail?: string | null; userPrincipalName?: string };
    return json.email ?? json.mail ?? json.userPrincipalName ?? undefined;
  } catch {
    return undefined;
  }
}

/** Exchange the authorization code (after verifyState) and persist the tokens. */
export async function completeAuthorization(userId: string, provider: OAuthProvider, code: string, verifier: string): Promise<IntegrationTokens> {
  const cfg = requireClientConfig(provider);
  let token: TokenResponse;
  try {
    token = await tokenRequest(provider, cfg, {
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri(provider),
      code_verifier: verifier,
      ...(provider === 'microsoft' ? { scope: MICROSOFT_SCOPES.join(' ') } : {}),
    });
  } catch (err) {
    throw new HttpError(400, `${PROVIDER_LABEL[provider]} sign-in failed: ${(err as Error).message}`);
  }
  const previous = getIntegration(userId, provider);
  const tokens: IntegrationTokens = {
    accessToken: token.access_token,
    refreshToken: token.refresh_token ?? previous?.refreshToken,
    expiresAt: token.expires_in ? Date.now() + token.expires_in * 1000 : undefined,
    email: await fetchAccountEmail(provider, token.access_token),
    scopes: (token.scope ?? (provider === 'google' ? GOOGLE_SCOPES : MICROSOFT_SCOPES).join(' ')).split(/\s+/).filter(Boolean),
    connectedAt: Date.now(),
  };
  saveIntegration(userId, provider, tokens);
  return tokens;
}

const refreshing = new Map<string, Promise<IntegrationTokens>>();

async function refreshTokens(userId: string, provider: OAuthProvider, current: IntegrationTokens): Promise<IntegrationTokens> {
  const k = `${userId}|${provider}`;
  const inflight = refreshing.get(k);
  if (inflight) return inflight;
  const p = (async () => {
    if (!current.refreshToken) {
      throw new HttpError(400, `Your ${PROVIDER_LABEL[provider]} session expired. Reconnect ${PROVIDER_LABEL[provider]} in Settings → Integrations.`);
    }
    const cfg = requireClientConfig(provider);
    try {
      const token = await tokenRequest(provider, cfg, {
        grant_type: 'refresh_token',
        refresh_token: current.refreshToken,
        ...(provider === 'microsoft' ? { scope: MICROSOFT_SCOPES.join(' ') } : {}),
      });
      const next: IntegrationTokens = {
        ...current,
        accessToken: token.access_token,
        refreshToken: token.refresh_token ?? current.refreshToken,
        expiresAt: token.expires_in ? Date.now() + token.expires_in * 1000 : undefined,
        scopes: token.scope ? token.scope.split(/\s+/).filter(Boolean) : current.scopes,
      };
      saveIntegration(userId, provider, next);
      return next;
    } catch (err) {
      if (err instanceof OAuthTokenError && err.code === 'invalid_grant') {
        deleteIntegration(userId, provider);
        throw new HttpError(400, `${PROVIDER_LABEL[provider]} access was revoked or expired. Reconnect ${PROVIDER_LABEL[provider]} in Settings → Integrations.`);
      }
      if (err instanceof OAuthTokenError && (err.code === 'invalid_client' || err.code === 'unauthorized_client')) {
        throw new HttpError(400, `${PROVIDER_LABEL[provider]} rejected the OAuth client configuration (${err.message}). An administrator should check the client ID and secret.`);
      }
      throw new HttpError(502, `Could not refresh ${PROVIDER_LABEL[provider]} access: ${(err as Error).message}`);
    }
  })();
  refreshing.set(k, p);
  try {
    return await p;
  } finally {
    refreshing.delete(k);
  }
}

/** Current tokens, refreshed when expiring within a minute. Throws a friendly 400 when not connected. */
export async function getFreshTokens(userId: string, provider: OAuthProvider, force = false): Promise<IntegrationTokens> {
  const current = getIntegration(userId, provider);
  if (!current) throw notConnected(provider);
  if (!force && (!current.expiresAt || current.expiresAt - 60_000 > Date.now())) return current;
  return refreshTokens(userId, provider, current);
}

export function notConnected(provider: IntegrationProvider, what?: string): HttpError {
  const label = what ?? PROVIDER_LABEL[provider];
  return new HttpError(400, `${label} is not connected. Connect ${PROVIDER_LABEL[provider]} in Settings → Integrations first.`);
}

/* ───────────── Authenticated REST ───────────── */

/** fetch with the user's bearer token; on 401 refreshes once (OAuth providers) and retries. */
export async function providerFetch(
  userId: string,
  provider: IntegrationProvider,
  url: string,
  init: RequestInit & { timeoutMs?: number } = {},
): Promise<Response> {
  const { timeoutMs = 20_000, ...rest } = init;
  const run = (token: string) =>
    fetch(url, {
      ...rest,
      headers: { ...(rest.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeoutMs),
    });
  try {
    if (provider === 'dropbox') {
      const tokens = getIntegration(userId, 'dropbox');
      if (!tokens) throw notConnected('dropbox');
      const res = await run(tokens.accessToken);
      if (res.status === 401) {
        throw new HttpError(400, 'Your Dropbox access token is invalid or expired. Reconnect Dropbox in Settings → Integrations.');
      }
      return res;
    }
    let tokens = await getFreshTokens(userId, provider);
    let res = await run(tokens.accessToken);
    if (res.status === 401 && tokens.refreshToken) {
      tokens = await getFreshTokens(userId, provider, true);
      res = await run(tokens.accessToken);
    }
    if (res.status === 401) {
      throw new HttpError(400, `${PROVIDER_LABEL[provider]} rejected the stored credentials. Reconnect ${PROVIDER_LABEL[provider]} in Settings → Integrations.`);
    }
    return res;
  } catch (err) {
    if (err instanceof HttpError) throw err;
    const name = (err as Error).name;
    if (name === 'TimeoutError' || name === 'AbortError') throw new HttpError(504, `${PROVIDER_LABEL[provider]} did not respond in time`);
    throw new HttpError(502, `Could not reach ${PROVIDER_LABEL[provider]}: ${(err as Error).message}`);
  }
}

/** Throw a 502 with the provider's error message when the response is not OK. */
export async function ensureOk(res: Response, label: string): Promise<Response> {
  if (res.ok) return res;
  let message = `${res.status} ${res.statusText}`.trim();
  try {
    const text = await res.text();
    try {
      const json = JSON.parse(text) as { error?: { message?: string } | string; error_summary?: string; error_description?: string };
      if (typeof json.error === 'object' && json.error?.message) message = json.error.message;
      else if (json.error_summary) message = json.error_summary;
      else if (json.error_description) message = json.error_description;
      else if (typeof json.error === 'string') message = json.error;
    } catch {
      if (text) message = text.slice(0, 200);
    }
  } catch {
    /* ignore */
  }
  const status = res.status === 404 ? 404 : res.status === 403 ? 403 : res.status === 429 ? 429 : 502;
  throw new HttpError(status, `${label}: ${message}`);
}

/** Best-effort token revocation on disconnect. */
export async function revokeTokens(provider: IntegrationProvider, tokens: IntegrationTokens | null) {
  if (!tokens) return;
  try {
    if (provider === 'google') {
      await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token: tokens.refreshToken ?? tokens.accessToken }),
        signal: AbortSignal.timeout(5000),
      });
    }
    // Microsoft has no revocation endpoint for delegated tokens. Dropbox tokens are user-generated (App Console) and may be
    // used elsewhere, so they are only forgotten locally.
  } catch {
    /* ignore */
  }
}
