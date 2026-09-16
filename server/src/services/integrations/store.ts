/** OWNER: Agent D (platform). Integration credentials: instance OAuth clients (app_config) + per-user tokens (integrations). */
import { db } from '../../db';
import { encryptJson, tryDecryptJson } from '../../crypto/cipher';
import { deleteAppConfig, getAppConfig, setAppConfig } from '../platform/appConfig';

export type OAuthProvider = 'google' | 'microsoft';
export type IntegrationProvider = OAuthProvider | 'dropbox';

export interface OAuthClientConfig {
  clientId: string;
  clientSecret: string;
  /** Microsoft only: tenant id or 'common' */
  tenant?: string;
}

export interface IntegrationTokens {
  accessToken: string;
  refreshToken?: string;
  /** Epoch ms; undefined = unknown / non-expiring */
  expiresAt?: number;
  email?: string;
  scopes: string[];
  connectedAt: number;
}

const configKey = (provider: OAuthProvider) => `${provider}_oauth`;

/** Instance OAuth client config: admin-saved value, falling back to env (GOOGLE_CLIENT_ID/SECRET, MICROSOFT_CLIENT_ID/SECRET/TENANT). */
export function getOAuthClientConfig(provider: OAuthProvider): OAuthClientConfig | null {
  const stored = getAppConfig<OAuthClientConfig>(configKey(provider));
  if (stored?.clientId && stored.clientSecret) return stored;
  const prefix = provider === 'google' ? 'GOOGLE' : 'MICROSOFT';
  const clientId = process.env[`${prefix}_CLIENT_ID`];
  const clientSecret = process.env[`${prefix}_CLIENT_SECRET`];
  if (clientId && clientSecret) return { clientId, clientSecret, tenant: process.env.MICROSOFT_TENANT || undefined };
  return null;
}

export function setOAuthClientConfig(provider: OAuthProvider, value: OAuthClientConfig) {
  setAppConfig(configKey(provider), value);
}

export function deleteOAuthClientConfig(provider: OAuthProvider) {
  deleteAppConfig(configKey(provider));
}

export function getIntegration(userId: string, provider: IntegrationProvider): IntegrationTokens | null {
  const row = db
    .prepare<[string, string], { data_enc: string }>('SELECT data_enc FROM integrations WHERE user_id = ? AND provider = ?')
    .get(userId, provider);
  if (!row) return null;
  const data = tryDecryptJson<IntegrationTokens | null>(userId, row.data_enc, null);
  return data?.accessToken ? data : null;
}

export function saveIntegration(userId: string, provider: IntegrationProvider, tokens: IntegrationTokens) {
  const ts = Date.now();
  db.prepare(
    `INSERT INTO integrations (user_id, provider, data_enc, created_at, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id, provider) DO UPDATE SET data_enc = excluded.data_enc, updated_at = excluded.updated_at`,
  ).run(userId, provider, encryptJson(userId, tokens), ts, ts);
}

export function deleteIntegration(userId: string, provider: IntegrationProvider): boolean {
  return db.prepare('DELETE FROM integrations WHERE user_id = ? AND provider = ?').run(userId, provider).changes > 0;
}
