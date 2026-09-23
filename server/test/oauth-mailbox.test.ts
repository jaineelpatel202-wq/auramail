import assert from 'node:assert/strict';
import { test } from 'node:test';
import { db } from '../src/db';
import { getAccountWithSecret, linkOAuthMailbox, listAccounts, PROVIDER_PRESETS, saveMailboxOAuth } from '../src/services/accounts';
import { setOAuthClientConfig } from '../src/services/integrations/store';
import { createState, scopesFor, stateIntent, verifyState } from '../src/services/integrations/oauth';
import { accessTokenFor, credentialsFor, isAuthFailure, markNeedsReconnect } from '../src/services/mail/oauthAuth';
import { makeUser } from './fixtures';

const grant = (over: Partial<Parameters<typeof saveMailboxOAuth>[2]> = {}) => ({
  provider: 'google' as const,
  refreshToken: 'refresh-1',
  accessToken: 'access-1',
  expiresAt: Date.now() + 3_600_000,
  scopes: ['https://mail.google.com/'],
  connectedAt: Date.now(),
  ...over,
});

/** Replace global fetch for one call (the token endpoint). */
async function withFetch<T>(handler: (url: string, init: RequestInit) => Response | Promise<Response>, fn: () => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  globalThis.fetch = ((url: string | URL | Request, init: RequestInit = {}) => Promise.resolve(handler(String(url), init))) as typeof fetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
  }
}

const tokenJson = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('mailbox sign-in states are bound to the mailbox flow and cannot be replayed as an integration', async () => {
  const { userId } = await makeUser();
  const { state } = createState(userId, 'google', 'mailbox');
  assert.equal(stateIntent(state), 'mailbox');
  assert.throws(() => verifyState(state, userId, 'google', 'integration'), /does not match this sign-in/);
  assert.ok(verifyState(state, userId, 'google', 'mailbox'));
  // single use
  assert.throws(() => verifyState(state, userId, 'google', 'mailbox'), /already used/);
});

test('mailbox scopes are the IMAP/SMTP ones, separate from calendar and cloud', () => {
  assert.deepEqual(scopesFor('google', 'mailbox'), ['openid', 'email', 'https://mail.google.com/']);
  assert.ok(scopesFor('microsoft', 'mailbox').includes('https://outlook.office.com/IMAP.AccessAsUser.All'));
  assert.ok(scopesFor('microsoft', 'mailbox').includes('https://outlook.office.com/SMTP.Send'));
  assert.ok(!scopesFor('google', 'mailbox').some((s) => s.includes('calendar') || s.includes('drive')));
});

test('signing in links a mailbox with the right servers; nhs.net uses the NHSmail preset', async () => {
  const { userId } = await makeUser('owner@example.com');
  const { account, relinked } = linkOAuthMailbox(userId, { email: 'someone@gmail.com', provider: 'google', oauth: grant() });
  assert.equal(relinked, false);
  assert.equal(account.oauthProvider, 'google');
  assert.equal(account.imap.host, 'imap.gmail.com');
  assert.equal(account.smtp.host, 'smtp.gmail.com');
  assert.equal(account.imap.user, 'someone@gmail.com');

  const nhs = linkOAuthMailbox(userId, { email: 'A.Clinician@nhs.net', provider: 'microsoft', oauth: grant({ provider: 'microsoft' }) }).account;
  assert.equal(nhs.provider, 'nhsmail');
  assert.equal(nhs.imap.host, 'outlook.office365.com');
  assert.equal(nhs.smtp.host, 'smtp.office365.com');
  assert.equal(nhs.smtp.secure, false, 'port 587 uses STARTTLS');
  assert.ok(PROVIDER_PRESETS.some((p) => p.id === 'nhsmail'));

  // no passwords are stored for an OAuth mailbox, and the tokens are encrypted at rest
  const secret = getAccountWithSecret(userId, account.id)!.secret;
  assert.equal(secret.imap.password, '');
  assert.equal(secret.oauth?.refreshToken, 'refresh-1');
  const raw = db.prepare<[string], { data_enc: string }>('SELECT data_enc FROM accounts WHERE id = ?').get(account.id)!.data_enc;
  assert.ok(!raw.includes('refresh-1'), 'refresh token must not be stored in plaintext');
});

test('signing in again to a linked mailbox reconnects it instead of duplicating, and keeps the old refresh token', async () => {
  const { userId } = await makeUser('owner2@example.com');
  const first = linkOAuthMailbox(userId, { email: 'dup@gmail.com', provider: 'google', oauth: grant() }).account;
  saveMailboxOAuth(userId, first.id, { ...grant(), needsReconnect: true, lastError: 'invalid_grant' });

  // Google omits the refresh token on a repeat consent
  const again = linkOAuthMailbox(userId, { email: 'dup@gmail.com', provider: 'google', oauth: grant({ refreshToken: undefined, accessToken: 'access-2' }) });
  assert.equal(again.relinked, true);
  assert.equal(again.account.id, first.id);
  assert.equal(listAccounts(userId).filter((a) => a.email === 'dup@gmail.com').length, 1);
  const secret = getAccountWithSecret(userId, first.id)!.secret;
  assert.equal(secret.oauth?.refreshToken, 'refresh-1', 'kept the refresh token from the first consent');
  assert.equal(secret.oauth?.needsReconnect, undefined);
  assert.equal(again.account.needsReconnect, undefined);
  // clients confirm a reconnect happened by watching this move
  assert.ok((again.account.oauthConnectedAt ?? 0) >= (first.oauthConnectedAt ?? 0));
});

test('IMAP/SMTP use a token that is refreshed before it expires, and saved', async () => {
  const { userId } = await makeUser('owner3@example.com');
  setOAuthClientConfig('google', { clientId: 'cid', clientSecret: 'secret' });
  const account = linkOAuthMailbox(userId, { email: 'fresh@gmail.com', provider: 'google', oauth: grant({ expiresAt: Date.now() + 10_000 }) }).account;
  const withSecret = getAccountWithSecret(userId, account.id)!;

  let calls = 0;
  const creds = await withFetch(
    (url, init) => {
      calls++;
      assert.match(url, /oauth2\.googleapis\.com\/token/);
      assert.match(String(init.body), /grant_type=refresh_token&refresh_token=refresh-1/);
      return tokenJson({ access_token: 'access-fresh', expires_in: 3600, token_type: 'Bearer' });
    },
    () => credentialsFor(userId, withSecret, 'imap'),
  );
  assert.equal(calls, 1);
  assert.equal(creds.accessToken, 'access-fresh');
  assert.equal(creds.host, 'imap.gmail.com');
  assert.equal(getAccountWithSecret(userId, account.id)!.secret.oauth?.accessToken, 'access-fresh');

  // a token with time left is reused without another round trip
  const again = await withFetch(() => tokenJson({ error: 'should_not_be_called' }, 500), () => credentialsFor(userId, getAccountWithSecret(userId, account.id)!, 'smtp'));
  assert.equal(again.accessToken, 'access-fresh');
  assert.equal(again.port, 465);
});

test('a revoked grant flags the mailbox for reconnect; a network blip does not', async () => {
  const { userId } = await makeUser('owner4@example.com');
  setOAuthClientConfig('google', { clientId: 'cid', clientSecret: 'secret' });
  const account = linkOAuthMailbox(userId, { email: 'revoked@gmail.com', provider: 'google', oauth: grant({ expiresAt: 0 }) }).account;

  await withFetch(
    () => tokenJson({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, 400),
    async () => {
      await assert.rejects(accessTokenFor(userId, getAccountWithSecret(userId, account.id)!), /needs to be reconnected/);
    },
  );
  assert.equal(getAccountWithSecret(userId, account.id)!.secret.oauth?.needsReconnect, true);
  assert.equal(listAccounts(userId).find((a) => a.id === account.id)?.needsReconnect, true);
  // it stays flagged (and stops retrying) until the user signs in again
  await assert.rejects(accessTokenFor(userId, getAccountWithSecret(userId, account.id)!), /needs to be reconnected/);

  const other = linkOAuthMailbox(userId, { email: 'blip@gmail.com', provider: 'google', oauth: grant({ expiresAt: 0 }) }).account;
  await withFetch(
    () => tokenJson({ error: 'temporarily_unavailable' }, 503),
    async () => {
      await assert.rejects(accessTokenFor(userId, getAccountWithSecret(userId, other.id)!), /Could not refresh/);
    },
  );
  assert.equal(getAccountWithSecret(userId, other.id)!.secret.oauth?.needsReconnect, undefined, 'a 5xx must not force a re-login');
});

test('password mailboxes are untouched by the OAuth path', async () => {
  const ctx = await makeUser('plain@example.com');
  const account = getAccountWithSecret(ctx.userId, ctx.accountId)!;
  const creds = await credentialsFor(ctx.userId, account, 'imap');
  assert.equal(creds.accessToken, undefined);
  assert.equal(creds.password, 'x');
  assert.equal(markNeedsReconnect(ctx.userId, account, 'nope'), false);
  assert.equal(listAccounts(ctx.userId).find((a) => a.id === ctx.accountId)?.oauthProvider, undefined);
});

test('permanent IMAP/SMTP auth errors are told apart from ordinary failures', () => {
  assert.ok(isAuthFailure(new Error('Invalid credentials (Failure)')));
  assert.ok(isAuthFailure(Object.assign(new Error('nope'), { responseStatus: 'AUTHENTICATIONFAILED' })));
  assert.ok(isAuthFailure(new Error('535 5.7.3 Authentication unsuccessful')));
  assert.ok(!isAuthFailure(new Error('Connection timed out')));
  assert.ok(!isAuthFailure(new Error('450 4.7.1 Try again later')));
});

test('a state rejected for the wrong user is burned, so it cannot be replayed elsewhere', async () => {
  const owner = await makeUser('owner-of-state@example.com');
  const other = await makeUser('someone-else@example.com');
  const { state } = createState(owner.userId, 'google', 'mailbox');
  // An attacker who gets hold of a state cannot use it in another session…
  assert.throws(() => verifyState(state, other.userId, 'google', 'mailbox'), /started by a different AuraMail user/);
  // …and the rejected attempt consumes it, so it is no good to its owner either.
  assert.throws(() => verifyState(state, owner.userId, 'google', 'mailbox'), /already used/);
});

test('editing a mailbox never throws away its sign-in', async () => {
  const { userId } = await makeUser('keeps-token@example.com');
  const account = linkOAuthMailbox(userId, { email: 'keep@gmail.com', provider: 'google', oauth: grant() }).account;
  const { updateAccount } = await import('../src/services/accounts');

  // the ordinary edits the UI makes: colour, sync toggle, display name, sync window, save-to-sent
  updateAccount(userId, account.id, { color: '#123456' });
  updateAccount(userId, account.id, { syncEnabled: false });
  updateAccount(userId, account.id, { displayName: 'Work' });
  updateAccount(userId, account.id, { syncDays: 30 });
  const after = updateAccount(userId, account.id, { saveCopyToSent: 'never' });

  const secret = getAccountWithSecret(userId, account.id)!.secret;
  assert.equal(secret.oauth?.refreshToken, 'refresh-1', 'the refresh token must survive an edit');
  assert.equal(secret.oauth?.provider, 'google');
  assert.equal(after.oauthProvider, 'google', 'and the mailbox still reports as signed in');
  assert.equal(after.displayName, 'Work');
});
