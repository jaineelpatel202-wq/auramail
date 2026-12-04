import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Request, Response } from 'express';
import { db } from '../src/db';
import { beginLoginAttempt, LOGIN_LIMITS, resetThrottleForTests } from '../src/auth/throttle';
import { breachCount, checkNewPassword } from '../src/auth/passwords';
import { encryptJson } from '../src/crypto/cipher';
import { newId } from '../src/lib/ids';
import { BlockedHostError, isPrivateAddress, resolvePublicHost } from '../src/lib/netguard';
import { contentSecurityPolicy, inlineScriptHashes } from '../src/lib/securityHeaders';
import { sseHandler } from '../src/realtime/hub';
import { isLocalEndpoint } from '../src/services/ai/providers/net';
import { mergeEndpoint } from '../src/services/accounts';
import { sanitizeEmailHtml } from '../src/services/mail/parse';
import { assertSafeEndpoint } from '../src/services/notifications/push';
import { assertSettingsPatchAllowed } from '../src/services/settings';
import { countUsers, createUser, updateUser } from '../src/services/users';
import { makeUser } from './fixtures';

// Runs first: needs an empty users table.
test('two concurrent first-run setups create only one administrator', async () => {
  assert.equal(countUsers(), 0);
  const attempt = (email: string) => createUser({ name: 'Admin', email, password: 'Correct-Horse-9', role: 'admin' }, { onlyIfNoUsers: true });
  const results = await Promise.allSettled([attempt('first@example.com'), attempt('second@example.com')]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.match(String((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason), /Setup already completed/);
  assert.equal(countUsers(), 1);
});

test('private, loopback, link-local and reserved addresses are recognised', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.20.0.1', '192.168.1.10', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '64:ff9b::a00:1']) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ['8.8.8.8', '142.250.72.14', '2606:4700:4700::1111']) assert.equal(isPrivateAddress(ip), false, ip);
});

test('IPv6 forms that embed a private IPv4 address are refused, whichever way they are written', () => {
  // The URL parser rewrites [::ffff:127.0.0.1] as [::ffff:7f00:1], which the dotted-only check let through.
  assert.equal(new URL('https://[::ffff:127.0.0.1]/').hostname, '[::ffff:7f00:1]');
  for (const ip of ['::ffff:7f00:1', '::ffff:a9fe:a9fe', '0:0:0:0:0:ffff:7f00:1', '::ffff:0:7f00:1', '::7f00:1', '::127.0.0.1', '2002:7f00:1::', '2002:c0a8:101::1', '2001::1', 'fec0::1', '64:ff9b:1::1', 'fe80::1%eth0']) {
    assert.equal(isPrivateAddress(ip), true, ip);
  }
  for (const ip of ['::ffff:808:808', '2002:808:808::1', '2a00:1450:4009:81f::200e']) assert.equal(isPrivateAddress(ip), false, ip);
});

test('mail hosts on private networks are refused and pinned to the checked address', async () => {
  await assert.rejects(resolvePublicHost('127.0.0.1', { allowPrivate: false }), BlockedHostError);
  await assert.rejects(resolvePublicHost('169.254.169.254', { allowPrivate: false }), BlockedHostError);
  await assert.rejects(resolvePublicHost('localhost', { allowPrivate: false }), BlockedHostError);
  assert.deepEqual(await resolvePublicHost('8.8.8.8', { allowPrivate: false }), { address: '8.8.8.8', servername: false });
  assert.equal((await resolvePublicHost('localhost', { allowPrivate: true })).servername, 'localhost');
});

test('saved mail passwords are never sent to a different server without re-entering them', () => {
  const base = { host: 'imap.gmail.com', port: 993, secure: true, user: 'me@gmail.com', password: 'stored-secret' };
  assert.deepEqual(mergeEndpoint(base, { host: 'IMAP.gmail.com' }, 'IMAP').password, 'stored-secret');
  assert.throws(() => mergeEndpoint(base, { host: 'attacker.example' }, 'IMAP'), /password again/);
  assert.throws(() => mergeEndpoint(base, { port: 143 }, 'IMAP'), /password again/);
  assert.throws(() => mergeEndpoint(base, { secure: false }, 'IMAP'), /password again/);
  assert.throws(() => mergeEndpoint(base, { user: 'other' }, 'IMAP'), /password again/);
  assert.equal(mergeEndpoint(base, { host: 'imap.other.example', password: 'new-secret' }, 'IMAP').password, 'new-secret');
});

test('push notifications only go to browser push services', () => {
  assert.doesNotThrow(() => assertSafeEndpoint('https://fcm.googleapis.com/fcm/send/abc'));
  assert.doesNotThrow(() => assertSafeEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc'));
  assert.doesNotThrow(() => assertSafeEndpoint('https://web.push.apple.com/abc'));
  for (const bad of ['https://127.0.0.1.nip.io/x', 'http://fcm.googleapis.com/x', 'https://fcm.googleapis.com:8443/x', 'https://evilfcm.googleapis.com.attacker.io/x', 'https://u:p@fcm.googleapis.com/x']) {
    assert.throws(() => assertSafeEndpoint(bad), /push service/, bad);
  }
});

test('AI endpoints must be private, without metadata addresses or path tricks', async () => {
  assert.equal(await isLocalEndpoint('http://127.0.0.1:11434'), true);
  assert.equal(await isLocalEndpoint('http://192.168.1.20:1234/v1'), true);
  assert.equal(await isLocalEndpoint('http://169.254.169.254'), false);
  assert.equal(await isLocalEndpoint('http://0.0.0.0:11434'), false);
  assert.equal(await isLocalEndpoint('http://127.0.0.1:8080/admin#'), false);
  assert.equal(await isLocalEndpoint('http://127.0.0.1:8080/admin?x=1'), false);
  assert.equal(await isLocalEndpoint('http://user:pass@127.0.0.1:11434'), false);
});

test('only administrators can change AI server addresses', async () => {
  const { userId } = await makeUser();
  const user = { id: userId, role: 'user' as const };
  assert.throws(() => assertSettingsPatchAllowed(user, { ai: { ollamaUrl: 'http://10.0.0.5:8080' } }), /administrator/);
  assert.throws(() => assertSettingsPatchAllowed(user, { ai: { compatibleUrl: 'http://10.0.0.5:8080' } }), /administrator/);
  assert.doesNotThrow(() => assertSettingsPatchAllowed(user, { ai: { ollamaUrl: 'http://127.0.0.1:11434', provider: 'ollama' } }));
  assert.doesNotThrow(() => assertSettingsPatchAllowed({ id: userId, role: 'admin' }, { ai: { ollamaUrl: 'http://10.0.0.5:11434' } }));
});

test('login attempts are limited per IP+account and per account, counted before the password check', () => {
  resetThrottleForTests();
  const t = Date.now();
  // A burst of parallel requests: every call counts immediately.
  for (let i = 0; i < LOGIN_LIMITS.perIpAndAccount; i++) beginLoginAttempt('1.1.1.1', 'Victim@example.com', t);
  assert.throws(() => beginLoginAttempt('1.1.1.1', 'victim@example.com', t), /Too many attempts/);
  // Rotating IPs hits the per-account cap.
  let ip = 0;
  assert.throws(() => {
    for (;;) beginLoginAttempt(`2.2.2.${ip++}`, 'victim@example.com', t);
  }, /Too many attempts/);
  assert.equal(ip, LOGIN_LIMITS.perAccount - LOGIN_LIMITS.perIpAndAccount + 1);
  // Limits expire.
  assert.doesNotThrow(() => beginLoginAttempt('1.1.1.1', 'victim@example.com', t + 16 * 60_000));
  resetThrottleForTests();
});

test('one address spraying a password across many accounts is stopped', () => {
  resetThrottleForTests();
  const t = Date.now();
  let n = 0;
  assert.throws(() => {
    for (;;) beginLoginAttempt('3.3.3.3', `user${n++}@example.com`, t);
  }, /Too many attempts/);
  assert.equal(n, LOGIN_LIMITS.perIp + 1);
  // Another address is unaffected.
  assert.doesNotThrow(() => beginLoginAttempt('4.4.4.4', 'user1@example.com', t));
  resetThrottleForTests();
});

test('revoking access closes live event streams and removes push subscriptions', async () => {
  const { userId } = await makeUser();
  db.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)').run(newId(), userId, Date.now(), Date.now() + 1e9, Date.now());
  db.prepare('INSERT INTO push_subscriptions (id, user_id, endpoint_hash, data_enc, created_at) VALUES (?, ?, ?, ?, ?)').run(newId(), userId, newId(), encryptJson(userId, {}), Date.now());
  let ended = false;
  const req = { user: { id: userId }, on: () => undefined } as unknown as Request;
  const res = { set: () => undefined, flushHeaders: () => undefined, write: () => true, end: () => (ended = true) } as unknown as Response;
  sseHandler(req, res);

  await updateUser(userId, { password: 'Another-Horse-42' });

  assert.equal(ended, true);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?').get(userId) as { n: number }).n, 0);
  assert.equal((db.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').get(userId) as { n: number }).n, 0);
});

test('breached passwords are rejected; the check fails open when the service is unreachable', async () => {
  const realFetch = globalThis.fetch;
  try {
    // SHA-1("Password123") = B2E98AD6F6EB8508DD6A14CFA704BAD7F05F6FB1
    globalThis.fetch = (async (url: string) => {
      assert.match(String(url), /\/range\/B2E98$/);
      return new Response('0000000000000000000000000000000000:0\r\nAD6F6EB8508DD6A14CFA704BAD7F05F6FB1:125084\r\n', { status: 200 });
    }) as typeof fetch;
    assert.equal(await breachCount('Password123'), 125084);
    assert.match((await checkNewPassword('Password123')) ?? '', /125,084 known data breaches/);

    globalThis.fetch = (async () => new Response('ABCDEF:3\r\n', { status: 200 })) as typeof fetch;
    assert.equal(await checkNewPassword('Unusual-Walrus-Lamp-77'), null);

    globalThis.fetch = (async () => {
      throw new Error('network down');
    }) as typeof fetch;
    assert.equal(await checkNewPassword('Unusual-Walrus-Lamp-77'), null);
    assert.equal(await checkNewPassword('short1'), 'Password must be at least 8 characters');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('style blocks cannot be turned into markup by the CSS scrubber', () => {
  const out = sanitizeEmailHtml('<style>a{}</sty@importle><img src=x onerror=alert(document.cookie)></style><p style="width: expr@importession(1)">hi</p>');
  assert.doesNotMatch(out, /<img/i);
  assert.doesNotMatch(out, /expression\s*\(/i);
  assert.match(out, /<p/);
});

test('CSP allows the inline theme script by hash and blocks everything else', () => {
  const html = '<html><head><script>console.log(1)</script><script type="module" src="/assets/app.js"></script></head></html>';
  const hashes = inlineScriptHashes(html);
  assert.equal(hashes.length, 1);
  const csp = contentSecurityPolicy(hashes);
  assert.match(csp, /script-src 'self' 'sha256-[A-Za-z0-9+/=]+'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-ancestors 'self'/);
});
