import assert from 'node:assert/strict';
import { db } from '../src/db';
import { makeUser } from './fixtures';
import { getAccountWithSecret, updateAccount, linkOAuthMailbox, listAccounts } from '../src/services/accounts';
import { getSettings, updateSettings, assertSettingsPatchAllowed } from '../src/services/settings';
import { blindHash, encryptString, decryptString } from '../src/crypto/cipher';
import { createState, verifyState, stateOwner, stateIntent } from '../src/services/integrations/oauth';

const log = (...a: unknown[]) => console.log(...a);

const a = await makeUser('a@example.com');
const b = await makeUser('b@example.com');

/* ---------- 1. PATCH account drops OAuth tokens ---------- */
const { account } = linkOAuthMailbox(a.userId, {
  email: 'oauth@gmail.com',
  provider: 'google',
  oauth: { provider: 'google', refreshToken: 'RT-SECRET', accessToken: 'AT', expiresAt: Date.now() + 3600e3, scopes: ['x'], connectedAt: Date.now() },
});
const before = getAccountWithSecret(a.userId, account.id)!;
log('1) before PATCH  oauth present:', !!before.secret.oauth, 'refresh:', before.secret.oauth?.refreshToken);
updateAccount(a.userId, account.id, { color: '#ffffff' } as never);
const after = getAccountWithSecret(a.userId, account.id)!;
log('1) after  PATCH  oauth present:', !!after.secret.oauth, 'refresh:', after.secret.oauth?.refreshToken);
log('1) client-visible oauthProvider after patch:', listAccounts(a.userId).find((x) => x.id === account.id)?.oauthProvider);

/* ---------- 2. Cross-user crypto separation ---------- */
const tok = encryptString(a.userId, 'secret-for-a');
let crossOk = false;
try { decryptString(b.userId, tok); crossOk = true; } catch { /* expected */ }
log('2) B could decrypt A ciphertext:', crossOk);
log('2) blindHash same value differs per user:', blindHash(a.userId, 'x@y.z', 'addr') !== blindHash(b.userId, 'x@y.z', 'addr'));
log('2) blindHash deterministic:', blindHash(a.userId, 'x@y.z', 'addr') === blindHash(a.userId, 'x@y.z', 'addr'));
log('2) purpose/value separator collision:', blindHash(a.userId, 'b|c', 'eq') === blindHash(a.userId, 'c', 'eq|b'));

/* ---------- 3. settings: non-admin host gate + shape confusion ---------- */
let blocked = false;
try { assertSettingsPatchAllowed({ id: a.userId, role: 'user' }, { ai: { ollamaUrl: 'http://169.254.169.254' } } as never); } catch { blocked = true; }
log('3) non-admin ollamaUrl change blocked:', blocked);
let blockedKey = false;
try { assertSettingsPatchAllowed({ id: a.userId, role: 'user' }, { ai: { compatibleApiKey: 'k', provider: 'openai_compatible' } } as never); } catch { blockedKey = true; }
log('3) non-admin provider/apiKey change blocked:', blockedKey);
// shape confusion: a non-object for a known section
try {
  updateSettings(a.userId, { notifications: [] } as never);
  const s = getSettings(a.userId);
  log('3) after {notifications: []} ->', JSON.stringify(s.notifications), 'enabled =', (s.notifications as never as { enabled?: unknown }).enabled);
  // force a reload from the DB
  (await import('../src/services/settings')).forgetSettings(a.userId);
  const s2 = getSettings(a.userId);
  log('3) persisted across reload ->', JSON.stringify(s2.notifications));
} catch (e) { log('3) threw:', (e as Error).message); }

/* ---------- 4. OAuth state: who can complete a mailbox flow ---------- */
const { state } = createState(a.userId, 'google', 'mailbox');
log('4) intent readable without verification:', stateIntent(state));
log('4) stateOwner(state) === A:', stateOwner(state, 'google') === a.userId);
let bBlocked = false;
try { verifyState(state, b.userId, 'google', 'mailbox'); } catch (e) { bBlocked = true; log('4) B using A state ->', (e as Error).message); }
log('4) state bound to its creator:', bBlocked);
// single use
const { state: s2 } = createState(a.userId, 'google', 'mailbox');
verifyState(s2, a.userId, 'google', 'mailbox');
let replay = false;
try { verifyState(s2, a.userId, 'google', 'mailbox'); replay = true; } catch { /* expected */ }
log('4) replay of a used state accepted:', replay);
// wrong provider / expiry / tamper
let tampered = false;
try { verifyState(state.split('.')[0] + '.' + 'AAAA', a.userId, 'google', 'mailbox'); tampered = true; } catch { /* expected */ }
log('4) forged signature accepted:', tampered);

/* ---------- 5. sanity: no rows leak across users ---------- */
const counts = db.prepare<[], { n: number }>('SELECT COUNT(*) AS n FROM accounts').get()!;
log('5) total accounts in db:', counts.n, '| A sees', listAccounts(a.userId).length, '| B sees', listAccounts(b.userId).length);
log('5) getAccountWithSecret(B, A-account):', getAccountWithSecret(b.userId, account.id));
assert.ok(true);
