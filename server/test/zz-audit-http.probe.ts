import express from 'express';
import cookieParser from 'cookie-parser';
import http from 'node:http';
import { api } from '../src/routes';
import { csrfGuard, loadSession } from '../src/auth/sessions';
import { errorMiddleware } from '../src/lib/http';
import { db } from '../src/db';
import { resetThrottleForTests } from '../src/auth/throttle';

process.env.AURAMAIL_DISABLE_BREACH_CHECK = '1';

const app = express();
app.set('trust proxy', 'loopback');
app.use(cookieParser());
app.use(express.json({ limit: '30mb' }));
app.use('/api', loadSession, csrfGuard, api);
app.use(errorMiddleware);
const server = http.createServer(app).listen(0);
await new Promise((r) => server.once('listening', r));
const port = (server.address() as { port: number }).port;
const base = `http://127.0.0.1:${port}`;

let cookieJar: Record<string, string> = {};
async function call(method: string, path: string, opts: { body?: unknown; header?: boolean; cookies?: boolean; extraHeaders?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...(opts.extraHeaders ?? {}) };
  if (opts.header !== false) headers['X-AuraMail'] = '1';
  if (opts.cookies !== false) {
    const c = Object.entries(cookieJar).map(([k, v]) => `${k}=${v}`).join('; ');
    if (c) headers.Cookie = c;
  }
  const res = await fetch(base + path, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body), redirect: 'manual' });
  for (const sc of res.headers.getSetCookie()) {
    const [pair] = sc.split(';');
    const i = pair.indexOf('=');
    cookieJar[pair.slice(0, i)] = pair.slice(i + 1);
  }
  const text = await res.text();
  let json: unknown; try { json = JSON.parse(text); } catch { json = text.slice(0, 120); }
  return { status: res.status, json, setCookie: res.headers.getSetCookie() };
}

const log = (...a: unknown[]) => console.log(...a);

/* setup: first user becomes admin */
log('A) setup ->', await call('POST', '/api/auth/setup', { body: { name: 'Admin', email: 'admin@x.test', password: 'Correct-Horse-9' } }));
log('A) session cookie flags ->', (await call('POST', '/api/auth/logout')).setCookie);

/* CSRF: state-changing without the header */
cookieJar = {};
log('B) login WITHOUT X-AuraMail ->', await call('POST', '/api/auth/login', { body: { email: 'admin@x.test', password: 'Correct-Horse-9' }, header: false }));
const login = await call('POST', '/api/auth/login', { body: { email: 'admin@x.test', password: 'Correct-Horse-9' } });
log('B) login WITH header ->', login.status, login.setCookie);

/* auth required everywhere below /api (spot check) */
const noCookie = { cookies: false as const };
for (const [m, p] of [['GET', '/api/messages'], ['GET', '/api/users'], ['GET', '/api/settings'], ['GET', '/api/events'], ['POST', '/api/data/flush'], ['GET', '/api/accounts'], ['GET', '/api/integrations'], ['GET', '/api/dashboard/overview'], ['GET', '/api/push/public-key'], ['GET', '/api/ai/aura']] as const) {
  const r = await call(m, p, { ...noCookie, body: m === 'POST' ? {} : undefined });
  log(`C) ${m} ${p} unauthenticated -> ${r.status}`);
}

/* create a normal user, check admin gating */
const created = await call('POST', '/api/users', { body: { name: 'Bob', email: 'bob@x.test', password: 'Correct-Horse-9', role: 'user' } });
log('D) admin created user ->', created.status);
const adminCookie = { ...cookieJar };
cookieJar = {};
const bobLogin = await call('POST', '/api/auth/login', { body: { email: 'bob@x.test', password: 'Correct-Horse-9' } });
log('D) bob login ->', bobLogin.status);
for (const [m, p, b] of [
  ['GET', '/api/users', undefined],
  ['POST', '/api/users', { name: 'X', email: 'x@x.test', password: 'Correct-Horse-9', role: 'admin' }],
  ['PUT', '/api/integrations/google/config', { clientId: 'a', clientSecret: 'b' }],
  ['GET', '/api/integrations/google/config', undefined],
  ['DELETE', '/api/integrations/google/config', undefined],
  ['PUT', '/api/push/fcm/config', { serviceAccountJson: 'x'.repeat(60) }],
  ['DELETE', '/api/push/fcm/config', undefined],
  ['POST', '/api/ai/gemma/download', { model: 'gemma3-1b' }],
  ['DELETE', '/api/ai/gemma/models/gemma3-1b', undefined],
  ['PUT', '/api/settings', { ai: { ollamaUrl: 'http://169.254.169.254' } }],
  ['PUT', '/api/settings', { ai: { compatibleApiKey: 'stolen', provider: 'openai_compatible' } }],
] as const) {
  const r = await call(m, p, { body: b });
  log(`E) non-admin ${m} ${p} -> ${r.status} ${JSON.stringify(r.json).slice(0, 90)}`);
}

/* bob tries to read the admin's stuff */
const adminUserId = (db.prepare("SELECT id FROM users WHERE role='admin'").get() as { id: string }).id;
const adminSessionRow = db.prepare<[string], { id: string }>('SELECT id FROM sessions WHERE user_id = ?').get(adminUserId)!;
log('F) bob DELETE admin session prefix ->', await call('DELETE', `/api/auth/sessions/${adminSessionRow.id.slice(0, 24)}`));
log('F) bob sessions list ->', JSON.stringify((await call('GET', '/api/auth/sessions')).json));

/* login throttling */
resetThrottleForTests();
let last = 0; let n = 0;
for (let i = 0; i < 40; i++) {
  const r = await call('POST', '/api/auth/login', { body: { email: 'bob@x.test', password: 'wrong-password-1' }, cookies: false });
  last = r.status; if (r.status === 429) { n = i + 1; break; }
}
log('G) login attempts before 429:', n, 'status', last);
resetThrottleForTests();
// enumeration: unknown vs known account
const t0 = Date.now(); const unknown = await call('POST', '/api/auth/login', { body: { email: 'nobody@x.test', password: 'zzz' }, cookies: false }); const t1 = Date.now();
const known = await call('POST', '/api/auth/login', { body: { email: 'bob@x.test', password: 'zzz' }, cookies: false }); const t2 = Date.now();
log('G) unknown ->', unknown.status, JSON.stringify(unknown.json), `${t1 - t0}ms`, '| known ->', known.status, JSON.stringify(known.json), `${t2 - t1}ms`);

/* password change rotates the cookie and kills other sessions */
resetThrottleForTests();
cookieJar = {};
await call('POST', '/api/auth/login', { body: { email: 'bob@x.test', password: 'Correct-Horse-9' } });
const bobSess1 = { ...cookieJar };
cookieJar = {};
await call('POST', '/api/auth/login', { body: { email: 'bob@x.test', password: 'Correct-Horse-9' } });
const cp = await call('POST', '/api/auth/change-password', { body: { currentPassword: 'Correct-Horse-9', newPassword: 'Another-Horse-9' } });
log('H) change-password ->', cp.status, 'new cookie issued:', cp.setCookie.length > 0, 'rotated:', cp.setCookie.length > 0 && !cp.setCookie[0].includes(bobSess1.am_session ?? 'NONE'));
const oldSessProbe = await (async () => { const save = cookieJar; cookieJar = bobSess1; const r = await call('GET', '/api/auth/me'); cookieJar = save; return r; })();
log('H) old session after password change ->', oldSessProbe.status, JSON.stringify(oldSessProbe.json));

/* GET-based mutation check: does any GET change state without the header? */
log('I) GET /api/events with cookie (no header) ->', (await call('GET', '/api/events', { header: false })).status);

server.close();
process.exit(0);
