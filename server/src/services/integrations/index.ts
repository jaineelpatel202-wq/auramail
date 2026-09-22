/** OWNER: Agent D (platform). Integrations facade: state, connect/disconnect, Dropbox token. */
import type { IntegrationsState } from '@shared/types';
import { HttpError } from '../../lib/http';
import { deleteIntegration, getIntegration, getOAuthClientConfig, saveIntegration, type IntegrationProvider } from './store';
import { revokeTokens } from './oauth';

export * from './store';
export {
  buildConsentUrl,
  verifyState,
  stateIntent,
  stateOwner,
  completeAuthorization,
  exchangeMailboxCode,
  refreshMailboxToken,
  redirectUri,
  GOOGLE_SCOPES,
  MICROSOFT_SCOPES,
  GOOGLE_MAIL_SCOPES,
  MICROSOFT_MAIL_SCOPES,
  scopesFor,
  type OAuthIntent,
} from './oauth';
export { createCalendarEvent, buildIcs, icsFilename, googleTemplateUrl, outlookTemplateUrl, type CalendarProvider } from './calendar';
export { listCloudFiles, saveAttachmentToCloud, attachFromCloud, type CloudProvider } from './cloud';

export function getIntegrationsState(userId: string): IntegrationsState {
  const google = getIntegration(userId, 'google');
  const microsoft = getIntegration(userId, 'microsoft');
  const dropbox = getIntegration(userId, 'dropbox');
  return {
    google: {
      configured: !!getOAuthClientConfig('google'),
      connected: !!google,
      ...(google?.email ? { email: google.email } : {}),
      scopes: google?.scopes ?? [],
    },
    microsoft: {
      configured: !!getOAuthClientConfig('microsoft'),
      connected: !!microsoft,
      ...(microsoft?.email ? { email: microsoft.email } : {}),
    },
    dropbox: {
      connected: !!dropbox,
      ...(dropbox?.email ? { email: dropbox.email } : {}),
    },
  };
}

export async function disconnectIntegration(userId: string, provider: IntegrationProvider) {
  const tokens = getIntegration(userId, provider);
  deleteIntegration(userId, provider);
  await revokeTokens(provider, tokens);
}

/** Validate a Dropbox access token (users/get_current_account) and store it. */
export async function connectDropbox(userId: string, accessToken: string): Promise<{ email?: string }> {
  let res: Response;
  try {
    res = await fetch('https://api.dropboxapi.com/2/users/get_current_account', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new HttpError(502, `Could not reach Dropbox: ${(err as Error).message}`);
  }
  if (res.status === 401 || res.status === 400) throw new HttpError(400, 'Dropbox rejected this access token. Check that it is valid and not expired.');
  if (!res.ok) throw new HttpError(502, `Dropbox returned ${res.status}`);
  const json = (await res.json().catch(() => ({}))) as { email?: string };
  saveIntegration(userId, 'dropbox', { accessToken, email: json.email, scopes: [], connectedAt: Date.now() });
  return { email: json.email };
}
