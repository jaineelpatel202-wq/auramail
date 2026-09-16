import { createUser } from '../users';
import { createAccount } from '../accounts';
import { db, tx } from '../../db';
import { encryptJson } from '../../crypto/cipher';
import { newId } from '../../lib/ids';
import { folderPathHash, insertMessage } from '../store';
import { backfillIndex } from './indexer';
import { searchMessages } from './query';
import { ask } from '../ai/ask';

const WORDS = 'project budget meeting invoice schedule review design report update contract renewal client proposal timeline launch marketing sales finance quarterly planning roadmap feedback customer support release sprint deadline approval travel flight hotel booking lunch team hiring interview onboarding security audit compliance vendor partnership analytics dashboard metrics revenue forecast strategy'.split(' ');
const PEOPLE = ['Priya Shah:priya@acme-corp.com', 'Jordan Lee:jordan@globex.io', 'Nina Patel:nina@northwind.co.uk', 'Billing:billing@cloudnine-hosting.com', 'Sam Carter:sam@example.org', 'Maria Garcia:maria@initech.com', 'Chen Wei:chen@umbrella.cn', 'Olu Ade:olu@wayne.ng'];
const rnd = (n: number) => Math.floor(Math.random() * n);
const pick = <T,>(a: T[]) => a[rnd(a.length)];
const N = Number(process.env.N ?? 50000);

async function main() {
  const user = await createUser({ name: 'Perf', email: `perf${Date.now()}@x.test`, password: 'password123', role: 'user' });
  const uid = user.id;
  const acc = createAccount(uid, { email: 'perf@x.test', displayName: 'Perf', imap: { host: 'h', port: 1, secure: false, user: 'u', password: 'p' }, smtp: { host: 'h', port: 1, secure: false, user: 'u', password: 'p' } });
  const fid = newId();
  db.prepare('INSERT INTO folders (id, user_id, account_id, path_hash, data_enc, special_use, depth, sort_order, selectable) VALUES (?,?,?,?,?,?,0,0,1)').run(fid, uid, acc.id, folderPathHash(uid, 'INBOX'), encryptJson(uid, { path: 'INBOX', name: 'INBOX', delimiter: '/' }), 'inbox');
  let t = Date.now();
  const now = Date.now();
  tx(() => {
    for (let i = 0; i < N; i++) {
      const [name, address] = pick(PEOPLE).split(':');
      const subject = `${pick(WORDS)} ${pick(WORDS)} ${pick(WORDS)} #${i}`;
      const body = Array.from({ length: 80 }, () => pick(WORDS)).join(' ') + ` unique${i} code${rnd(1000)}`;
      insertMessage(uid, { accountId: acc.id, folderId: fid, uid: i + 1, date: now - rnd(365) * 86400000, size: 1000, seen: Math.random() > 0.3, flagged: Math.random() > 0.95, answered: false, isDraft: false, isOutgoing: false, isSpam: false, spamScore: 0, category: 'primary', isEncrypted: false,
        meta: { subject, from: { name, address }, to: [{ name: 'Perf', address: 'perf@x.test' }], cc: [], bcc: [], replyTo: [], snippet: body.slice(0, 100), messageId: `<m${i}@x>`, inReplyTo: null, references: [], attachments: Math.random() > 0.9 ? [{ id: 'a', filename: `${pick(WORDS)}.pdf`, contentType: 'application/pdf', size: 1, inline: false }] : [], headers: {} },
        body: { text: body, html: null }, thread: { threadId: newId(), isFollowUp: false } });
    }
  });
  console.log(`inserted ${N} in ${Date.now() - t}ms`);
  t = Date.now();
  const n = await backfillIndex();
  const rows = (db.prepare('SELECT COUNT(*) n FROM search_index WHERE user_id = ?').get(uid) as { n: number }).n;
  console.log(`indexed ${n} in ${Date.now() - t}ms (${((Date.now() - t) / n).toFixed(2)}ms/msg), rows=${rows}, db=${(db.prepare('PRAGMA page_count').get() as any).page_count * 4096 / 1e6}MB`);
  const Q = (q: string, extra: object = {}) => {
    const runs = [0, 1, 2].map(() => { const s = performance.now(); const r = searchMessages(uid, { q, scope: 'all', ...extra }); return { ms: performance.now() - s, total: r.total }; });
    console.log(`  ${JSON.stringify(q).padEnd(40)} total=${String(runs[0].total).padStart(6)}  cold=${runs[0].ms.toFixed(1)}ms warm=${runs[2].ms.toFixed(1)}ms`);
  };
  Q('budget'); Q('budget meeting'); Q('unique4242'); Q('from:priya'); Q('from:pri budget'); Q('from:cloudnine invoice flight'); Q('"budget meeting"'); Q('has:attachment'); Q('is:unread from:jordan'); Q('', { unread: true, hasAttachment: true }); Q('code7 after:2026-06-01'); Q('bud'); Q('project budget meeting invoice schedule');
  for (const q of ['how many emails from priya?', 'when did I receive an email from cloudnine?', 'what did jordan say about the budget?']) {
    const s = performance.now(); const r = await ask(uid, { question: q }); console.log(`  ASK ${q} → ${(performance.now() - s).toFixed(0)}ms: ${r.answer.slice(0, 140)}`);
  }
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
