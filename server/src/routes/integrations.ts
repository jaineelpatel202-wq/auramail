import { Router, type Response } from 'express';
import { z } from 'zod';
import { HttpError, parse, route } from '../lib/http';
import { requireAdmin, uid } from '../auth/sessions';
import {
  buildConsentUrl,
  completeAuthorization,
  exchangeMailboxCode,
  stateIntent,
  scopesFor,
  connectDropbox,
  deleteOAuthClientConfig,
  disconnectIntegration,
  getIntegrationsState,
  getOAuthClientConfig,
  GOOGLE_SCOPES,
  MICROSOFT_SCOPES,
  redirectUri,
  setOAuthClientConfig,
  verifyState,
  type OAuthProvider,
} from '../services/integrations';
import { linkOAuthMailbox } from '../services/accounts';

/** OWNER: Agent D (platform). Google / Microsoft OAuth, Dropbox token, integration state. */
export const integrationsRouter = Router();

/**
 * OAuth callbacks. Mounted behind requireAuth like everything else: the state proves that *an* AuraMail user began a
 * sign-in, never that this browser belongs to them, so identifying the user from the state alone would let an
 * attacker hand their own consent link to a victim and have the victim's mailbox linked into the attacker's account.
 * The browser that finishes the sign-in must therefore be signed in to AuraMail (the native apps open the system
 * browser, where the user signs in to AuraMail once).
 */
export const oauthCallbackRouter = Router();

integrationsRouter.get(
  '/',
  route((req, res) => {
    res.json(getIntegrationsState(uid(req)));
  }),
);

/** Where the browser lands after an OAuth round-trip (relative → same origin as the callback, i.e. PUBLIC_URL). */
function finish(res: Response, provider: OAuthProvider, error?: string) {
  const params = new URLSearchParams({ integration: provider, status: error ? 'error' : 'connected' });
  if (error) params.set('message', error.slice(0, 300));
  res.redirect(302, `/mail?${params.toString()}`);
}

/** Same, for the "sign in to a mailbox" flow (the client shows this in Settings → Linked accounts). */
function finishMailbox(res: Response, provider: OAuthProvider, result: { email?: string; relinked?: boolean; error?: string }) {
  const params = new URLSearchParams({ mailbox: provider, status: result.error ? 'error' : result.relinked ? 'reconnected' : 'connected' });
  if (result.error) params.set('message', result.error.slice(0, 300));
  if (result.email) params.set('email', result.email);
  res.redirect(302, `/mail?${params.toString()}`);
}

for (const provider of ['google', 'microsoft'] as const) {
  integrationsRouter.put(
    `/${provider}/config`,
    requireAdmin,
    route((req, res) => {
      const body = parse(
        z.object({
          clientId: z.string().trim().min(1).max(500),
          clientSecret: z.string().trim().min(1).max(500),
          tenant: z
            .string()
            .trim()
            .max(100)
            .regex(/^[A-Za-z0-9.-]*$/, 'Invalid tenant')
            .optional(),
        }),
        req.body,
      );
      setOAuthClientConfig(provider, {
        clientId: body.clientId,
        clientSecret: body.clientSecret,
        ...(provider === 'microsoft' && body.tenant ? { tenant: body.tenant } : {}),
      });
      res.json({ ok: true });
    }),
  );

  /** Admin helper for the settings UI: which redirect URI to register with the provider (secret never returned). */
  integrationsRouter.get(
    `/${provider}/config`,
    requireAdmin,
    route((_req, res) => {
      const cfg = getOAuthClientConfig(provider);
      res.json({
        configured: !!cfg,
        clientId: cfg?.clientId ?? null,
        ...(provider === 'microsoft' ? { tenant: cfg?.tenant ?? 'common' } : {}),
        redirectUri: redirectUri(provider),
        scopes: provider === 'google' ? GOOGLE_SCOPES : MICROSOFT_SCOPES,
        // Also register these: they are what "Continue with Google/Microsoft" asks for when linking a mailbox
        mailScopes: scopesFor(provider, 'mailbox'),
      });
    }),
  );

  integrationsRouter.delete(
    `/${provider}/config`,
    requireAdmin,
    route((_req, res) => {
      deleteOAuthClientConfig(provider);
      res.json({ ok: true });
    }),
  );

  /** 302 to the provider's consent screen. `?format=json` returns `{ url }` instead (for fetch-based clients). */
  integrationsRouter.get(
    `/${provider}/connect`,
    route((req, res) => {
      const wantsJson = req.query.format === 'json';
      try {
        const url = buildConsentUrl(uid(req), provider);
        if (wantsJson) res.json({ url });
        else res.redirect(302, url);
      } catch (err) {
        if (wantsJson || !(err instanceof HttpError)) throw err;
        finish(res, provider, err.message);
      }
    }),
  );

  oauthCallbackRouter.get(
    `/${provider}/callback`,
    route(async (req, res) => {
      const q = req.query as Record<string, unknown>;
      const str = (v: unknown) => (typeof v === 'string' ? v : '');
      const owner = (_state: string) => uid(req);
      try {
        if (str(q.error)) {
          const reason = str(q.error) === 'access_denied' ? 'Access was not granted' : str(q.error_description) || str(q.error);
          const mailbox = str(q.state) ? stateIntent(str(q.state)) === 'mailbox' : false;
          // Still validate state so a forged request can't make us show arbitrary text for another flow.
          if (str(q.state)) verifyState(str(q.state), owner(str(q.state)), provider, mailbox ? 'mailbox' : 'integration');
          return mailbox ? finishMailbox(res, provider, { error: reason }) : finish(res, provider, reason);
        }
        const code = str(q.code);
        const state = str(q.state);
        if (!code || !state) throw new HttpError(400, 'Missing authorization code');
        // A mailbox sign-in uses the same redirect URI; the signed state says which flow this is.
        if (stateIntent(state) === 'mailbox') {
          const userId = owner(state);
          const verifier = verifyState(state, userId, provider, 'mailbox');
          try {
            const grant = await exchangeMailboxCode(provider, code, verifier);
            if (!grant.email) throw new HttpError(400, `${provider === 'google' ? 'Google' : 'Microsoft'} did not return the mailbox address`);
            if (!grant.refreshToken) {
              throw new HttpError(
                400,
                'No refresh token was returned, so AuraMail could not stay signed in. Remove AuraMail from your account’s third-party access and try again.',
              );
            }
            const { account, relinked } = linkOAuthMailbox(userId, {
              email: grant.email,
              provider,
              oauth: { provider, refreshToken: grant.refreshToken, accessToken: grant.accessToken, expiresAt: grant.expiresAt, scopes: grant.scopes, connectedAt: Date.now() },
            });
            return finishMailbox(res, provider, { email: account.email, relinked });
          } catch (err) {
            return finishMailbox(res, provider, { error: err instanceof HttpError ? err.message : 'Sign-in failed' });
          }
        }
        const userId = owner(state);
        const verifier = verifyState(state, userId, provider);
        await completeAuthorization(userId, provider, code, verifier);
        finish(res, provider);
      } catch (err) {
        const message = err instanceof HttpError ? err.message : 'Connection failed';
        if (!(err instanceof HttpError)) console.error(`[integrations] ${provider} callback failed`, err);
        finish(res, provider, message);
      }
    }),
  );

  integrationsRouter.delete(
    `/${provider}`,
    route(async (req, res) => {
      await disconnectIntegration(uid(req), provider);
      res.json({ ok: true });
    }),
  );
}

integrationsRouter.put(
  '/dropbox',
  route(async (req, res) => {
    const body = parse(z.object({ accessToken: z.string().trim().min(10).max(4000) }), req.body);
    await connectDropbox(uid(req), body.accessToken);
    res.json({ ok: true });
  }),
);

integrationsRouter.delete(
  '/dropbox',
  route(async (req, res) => {
    await disconnectIntegration(uid(req), 'dropbox');
    res.json({ ok: true });
  }),
);
