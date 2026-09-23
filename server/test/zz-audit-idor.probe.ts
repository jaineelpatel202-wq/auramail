import express from 'express';
import cookieParser from 'cookie-parser';
import http from 'node:http';
import { api } from '../src/routes';
import { csrfGuard, loadSession } from '../src/auth/sessions';
import { errorMiddleware } from '../src/lib/http';
import { db } from '../src/db';
import { resetThrottleForTests } from '../src/auth/throttle';
import { createUser } from '../src/services/users';
import { addAccount, addMail, makeUser } from './fixtures';
import { createLabel } from '../src/services/labels';
import { createFilter } from '../src/services/rules';
import { createDraft, createSignature, saveUpload } from '../src/services/outbound';
import { createContact } from '../src/services/contacts';
import { getMessageRow } from '../src/services/store';

process.env.AURAMAIL_DISABLE_BREACH_CHECK = '1';

const app = express();
app.set('trust proxy', 'loopback');
app.use(cookieParser());
app.use(express.json());
app.use('/api', loadSession, csrfGuard, api);
app.use(errorMiddleware);
const server = http.createServer(app).listen(0);
await new Promise((r) => server.once('listening', r));
const port = (server.address() as { port: number }).port;
const base = `http://127.0.0.1:${port}`;

/* ── Victim with real data ── */
const victim = await makeUser('victim@example.com');
db.prepare("UPDATE users SET login_hash = ? WHERE id = ?").run('victim-login-hash', victim.userId);
const inserted = addMail(victim, { subject: 'TOP SECRET MERGER', from: 'boss@corp.test', date: Date.now(), text: 'confidential body' });
const vMsg = getMessageRow(victim.userId, inserted.id)!;
const vLabel = createLabel(victim.userId, { name: 'Private', color: 'blue' } as never);
const vFilter = createFilter(victim.userId, { name: 'f', accountId: null, matchType: 'all', conditions: [{ field: 'from', operator: 'contains', value: 'a' }], actions: [{ type: 'flag' }] } as never);
const vDraft = createDraft(victim.userId, victim.accountId, { subject: 'draft secret', to: [], cc: [], bcc: [], html: 'secret' } as never);
const vSig = createSignature(victim.userId, { accountId: null, name: 'sig', html: '<b>secret</b>' } as never);
const vContact = createContact(victim.userId, { email: 'friend@corp.test', name: 'Friend' });
const vUpload = saveUpload(victim.userId, { originalname: 'secret.txt', mimetype: 'text/plain', size: 5, buffer: Buffer.from('hello') } as never);
const secondAcct = addAccount(victim.userId, 'second@example.com');

/* ── Attacker ── */
await createUser({ name: 'Mallory', email: 'mal@x.test', password: 'Correct-Horse-9', role: 'user' });

let cookie = '';
async function call(method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { 'Content-Type': 'application/json', 'X-AuraMail': '1' };
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
  for (const sc of res.headers.getSetCookie()) if (sc.startsWith('am_session=')) cookie = sc.split(';')[0];
  const text = await res.text();
  return { status: res.status, body: text.slice(0, 200) };
}

resetThrottleForTests();
await call('POST', '/api/auth/login', { email: 'mal@x.test', password: 'Correct-Horse-9' });

const probes: [string, string, unknown?][] = [
  ['GET', `/api/messages/${vMsg.id}`],
  ['GET', `/api/threads/${vMsg.thread_id}`],
  ['GET', `/api/attachments/${vMsg.id}/1`],
  ['GET', `/api/attachments/${vMsg.id}/1/preview`],
  ['POST', '/api/messages/actions', { messageIds: [vMsg.id], action: 'trash' }],
  ['POST', '/api/messages/actions', { messageIds: [vMsg.id], action: 'read' }],
  ['GET', `/api/messages?view=account&accountId=${victim.accountId}`],
  ['GET', `/api/messages?view=folder&folderId=${victim.folderId}`],
  ['GET', `/api/messages?view=label&labelId=${vLabel.id}`],
  ['GET', `/api/folders?accountId=${victim.accountId}`],
  ['PATCH', `/api/folders/${victim.folderId}`, { name: 'pwned' }],
  ['DELETE', `/api/folders/${victim.folderId}`],
  ['PATCH', `/api/accounts/${victim.accountId}`, { color: '#000000' }],
  ['DELETE', `/api/accounts/${victim.accountId}`],
  ['POST', `/api/accounts/${victim.accountId}/sync`],
  ['POST', `/api/accounts/${victim.accountId}/reconnect`],
  ['POST', `/api/accounts/test`, { accountId: victim.accountId }],
  ['POST', `/api/status/${victim.accountId}/check`],
  ['GET', `/api/drafts/${vDraft.id}`],
  ['PUT', `/api/drafts/${vDraft.id}`, { request: { subject: 'pwned' } }],
  ['DELETE', `/api/drafts/${vDraft.id}`],
  ['PATCH', `/api/signatures/${vSig.id}`, { name: 'pwned' }],
  ['DELETE', `/api/signatures/${vSig.id}`],
  ['PATCH', `/api/contacts/${vContact.id}`, { name: 'pwned' }],
  ['DELETE', `/api/contacts/${vContact.id}`],
  ['PATCH', `/api/labels/${vLabel.id}`, { name: 'pwned' }],
  ['DELETE', `/api/labels/${vLabel.id}`],
  ['PATCH', `/api/filters/${vFilter.id}`, { name: 'pwned' }],
  ['DELETE', `/api/filters/${vFilter.id}`],
  ['POST', `/api/filters/${vFilter.id}/run`, {}],
  ['POST', '/api/filters/reorder', { ids: [vFilter.id] }],
  ['DELETE', `/api/uploads/${vUpload.id}`],
  ['GET', `/api/search?q=SECRET&scope=account&accountId=${victim.accountId}`],
  ['GET', `/api/search?q=SECRET&scope=folder&folderId=${victim.folderId}`],
  ['GET', `/api/search?q=SECRET`],
  ['GET', `/api/dashboard/overview?accountId=${victim.accountId}`],
  ['POST', '/api/ai/summarize', { messageId: vMsg.id }],
  ['POST', '/api/ai/summarize', { threadId: vMsg.thread_id }],
  ['POST', '/api/ai/suggestions', { messageId: vMsg.id }],
  ['POST', '/api/ai/extract-event', { messageId: vMsg.id }],
  ['POST', '/api/ai/draft', { mode: 'reply', messageId: vMsg.id }],
  ['POST', '/api/send', { accountId: victim.accountId, to: [{ name: '', address: 'x@y.test' }], subject: 'x', html: 'x' }],
  ['POST', '/api/calendar/meetings', { accountId: victim.accountId, title: 't', start: new Date().toISOString(), attendees: ['a@b.test'] }],
  ['GET', `/api/cloud/files?provider=dropbox`],
  ['POST', '/api/cloud/save-attachment', { provider: 'dropbox', messageId: vMsg.id, attachmentId: '1' }],
  ['GET', `/api/ai/conversations/${vDraft.id}`],
  ['DELETE', `/api/ai/aura/notes/abc`],
];

const leaks: string[] = [];
for (const [m, p, b] of probes) {
  const r = await call(m, p, b);
  const suspicious = r.status < 400 && /SECRET|secret|pwned|confidential|victim@example|second@example/.test(r.body);
  console.log(`${suspicious ? 'LEAK!! ' : '       '}${m} ${p} -> ${r.status} ${r.body.replace(/\s+/g, ' ').slice(0, 110)}`);
  if (suspicious) leaks.push(`${m} ${p}`);
}
console.log('\n--- victim data still intact ---');
console.log('message still present:', !!getMessageRow(victim.userId, vMsg.id));
console.log('accounts:', db.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM accounts WHERE user_id = ?').get(victim.userId)!.n);
console.log('labels:', db.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM labels WHERE user_id = ?').get(victim.userId)!.n);
console.log('drafts:', db.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM drafts WHERE user_id = ?').get(victim.userId)!.n);
console.log('filters:', db.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM filters WHERE user_id = ?').get(victim.userId)!.n);
console.log('signatures:', db.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM signatures WHERE user_id = ?').get(victim.userId)!.n);
console.log('contacts:', db.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM contacts WHERE user_id = ?').get(victim.userId)!.n);
console.log('uploads:', db.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM uploads WHERE user_id = ?').get(victim.userId)!.n);
console.log('folders:', db.prepare<[string], { n: number }>('SELECT COUNT(*) AS n FROM folders WHERE user_id = ?').get(victim.userId)!.n);
console.log('\nLEAKS:', leaks.length ? leaks : 'none');
server.close();
process.exit(0);
