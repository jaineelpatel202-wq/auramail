/**
 * Local IMAP + SMTP sandbox for development & QA - no real mailbox needed.
 *
 *   npm run dev:mail -w server
 *
 * Mailbox 1  alex@aura.test   IMAP 127.0.0.1:1143  SMTP 127.0.0.1:2525  (classic folders + nested Clients/*, Projects/*)
 * Mailbox 2  sam@aura.test    IMAP 127.0.0.1:1144  SMTP 127.0.0.1:2526  (Gmail-style [Gmail]/* folders)
 * Login: user = the address above (or "testuser"), password = "testpass". No TLS (secure=false, STARTTLS not offered).
 *
 * Mail sent through either SMTP port is delivered to whichever local mailbox is a recipient.
 * Inject a new random email:  curl -X POST 'http://127.0.0.1:2580/inject?to=alex'   (or to=sam)
 * State is in-memory and resets on restart.
 */
import { createRequire } from 'node:module';
import http from 'node:http';
import crypto from 'node:crypto';
import { SMTPServer } from 'smtp-server';

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-require-imports
const hoodiecrow = require('hoodiecrow-imap') as (opts: unknown) => {
  listen: (port: number, host: string, cb: () => void) => void;
  appendMessage: (mailbox: string, flags: string[], internaldate: Date | string, raw: string) => void;
  users: Record<string, { password: string; xoauth2?: unknown }>;
};

const PLUGINS = ['ID', 'IDLE', 'NAMESPACE', 'ENABLE', 'CONDSTORE', 'LITERALPLUS', 'UNSELECT', 'SPECIAL-USE', 'CREATE-SPECIAL-USE', 'UIDPLUS', 'MOVE', 'AUTH-PLAIN', 'SASL-IR'];

const day = 86_400_000;
const rfcDate = (msAgo: number) => new Date(Date.now() - msAgo).toUTCString().replace('GMT', '+0000');
const mid = (tag: string) => `<${tag}.${crypto.randomBytes(4).toString('hex')}@aura.test>`;

interface SeedMsg {
  from: string;
  to: string;
  subject: string;
  body: string;
  html?: string;
  ago: number;
  seen?: boolean;
  messageId?: string;
  inReplyTo?: string;
  references?: string;
  attachment?: { filename: string; contentType: string; content: string };
  extraHeaders?: string;
}

function build(m: SeedMsg): string {
  const headers = [
    `From: ${m.from}`,
    `To: ${m.to}`,
    `Subject: ${m.subject}`,
    `Date: ${rfcDate(m.ago)}`,
    `Message-ID: ${m.messageId ?? mid('seed')}`,
    'MIME-Version: 1.0',
  ];
  if (m.inReplyTo) headers.push(`In-Reply-To: ${m.inReplyTo}`);
  if (m.references) headers.push(`References: ${m.references}`);
  if (m.extraHeaders) headers.push(m.extraHeaders);
  const alt = crypto.randomBytes(6).toString('hex');
  const altPart = [
    `Content-Type: multipart/alternative; boundary="alt-${alt}"`,
    '',
    `--alt-${alt}`,
    'Content-Type: text/plain; charset=utf-8',
    '',
    m.body,
    `--alt-${alt}`,
    'Content-Type: text/html; charset=utf-8',
    '',
    m.html ?? `<div style="font-family:-apple-system,Segoe UI,sans-serif;font-size:14px;line-height:1.5">${m.body.split('\n').map((l) => (l ? `<p style="margin:0 0 8px">${l}</p>` : '')).join('')}</div>`,
    `--alt-${alt}--`,
  ].join('\r\n');
  if (!m.attachment) return [...headers, altPart].join('\r\n');
  const mixed = crypto.randomBytes(6).toString('hex');
  return [
    ...headers,
    `Content-Type: multipart/mixed; boundary="mix-${mixed}"`,
    '',
    `--mix-${mixed}`,
    altPart,
    `--mix-${mixed}`,
    `Content-Type: ${m.attachment.contentType}; name="${m.attachment.filename}"`,
    `Content-Disposition: attachment; filename="${m.attachment.filename}"`,
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(m.attachment.content).toString('base64').replace(/.{76}/g, '$&\r\n'),
    `--mix-${mixed}--`,
  ].join('\r\n');
}

const msg = (m: SeedMsg, flags: string[] = []) => ({ raw: build(m), flags: m.seen ? ['\\Seen', ...flags] : flags, internaldate: new Date(Date.now() - m.ago) });

/* ───────── Mailbox 1: alex@aura.test ───────── */
const ALEX = 'Alex Rivera <alex@aura.test>';
const kickoffId = mid('kickoff');
const kickoffReplyId = mid('kickoff-reply');
const invoiceId = mid('invoice');

const alexStorage = {
  INBOX: {
    messages: [
      msg({ from: 'Priya Shah <priya@acme-corp.com>', to: ALEX, subject: 'Q3 project kickoff - agenda', ago: 5 * day, seen: true, messageId: kickoffId,
        body: 'Hi Alex,\n\nSharing the agenda for the Q3 kickoff. Could we meet next Tuesday at 3pm to walk through scope and budget?\n\nThanks,\nPriya' }),
      msg({ from: 'Priya Shah <priya@acme-corp.com>', to: ALEX, subject: 'Re: Q3 project kickoff - agenda', ago: 3 * day, messageId: mid('kickoff-followup'), inReplyTo: kickoffReplyId, references: `${kickoffId} ${kickoffReplyId}`,
        body: 'Perfect, Tuesday 3pm works. I have attached the draft budget so you can review before we meet.\n\nPriya',
        attachment: { filename: 'q3-budget.csv', contentType: 'text/csv', content: 'Item,Owner,Amount (USD)\nDesign sprint,Priya,12000\nBackend build,Alex,28000\nQA & rollout,Jordan,9500\nContingency,-,4500\nTotal,,54000\n' } }),
      msg({ from: 'Billing <billing@cloudnine-hosting.com>', to: ALEX, subject: 'Invoice #INV-20931 for September', ago: 2 * day, messageId: invoiceId,
        body: 'Hello,\n\nYour invoice INV-20931 for $249.00 is now available. Payment is due by 30 September.\n\nThank you for choosing CloudNine Hosting.',
        attachment: { filename: 'INV-20931.txt', contentType: 'text/plain', content: 'INVOICE INV-20931\nCloudNine Hosting\nPlan: Business VPS x2\nPeriod: 1–30 September\nAmount due: $249.00\nDue date: 30 September\n' } }),
      msg({ from: 'Jordan Lee <jordan@globex.io>', to: ALEX, subject: 'Contract renewal questions', ago: 1 * day,
        body: 'Hey Alex,\n\nBefore we renew, can you confirm the SLA stays at 99.9% and that support hours include weekends?\nWe would like to sign by Friday.\n\nBest,\nJordan' }),
      msg({ from: 'LinkedIn <notifications@linkedin.com>', to: ALEX, subject: 'You appeared in 12 searches this week', ago: 20 * 3_600_000, seen: true,
        body: 'See who is looking at your profile. Grow your network today.', extraHeaders: 'List-Unsubscribe: <https://linkedin.com/unsub>' }),
      msg({ from: 'MegaDeals <promo@mega-deals-now.biz>', to: ALEX, subject: 'CONGRATULATIONS!!! You WON a FREE iPhone - claim NOW', ago: 10 * 3_600_000,
        body: 'Dear winner, click here immediately to claim your prize!!! Limited time offer, act now, 100% free, no credit card required. Wire a small processing fee to claim.' }),
      msg({ from: 'Skyline Airways <no-reply@skyline-air.com>', to: ALEX, subject: 'Your flight SK482 to Berlin is confirmed', ago: 6 * 3_600_000,
        body: 'Booking reference: QX7P2L\nFlight SK482 departs 14 October at 08:40 from London Heathrow, Terminal 5.\nCheck-in opens 24 hours before departure.' }),
      msg({ from: 'Priya Shah <priya@acme-corp.com>', to: ALEX, subject: 'Design review notes', ago: 2 * 3_600_000,
        body: 'Alex, notes from today are below. Main action items: finalise the onboarding flow by Thursday and share the API spec with Jordan.\n\nPriya' }),
    ],
  },
  '': {
    separator: '/',
    folders: {
      Sent: { 'special-use': '\\Sent', messages: [
        msg({ from: ALEX, to: 'Priya Shah <priya@acme-corp.com>', subject: 'Re: Q3 project kickoff - agenda', ago: 4 * day, seen: true, messageId: kickoffReplyId, inReplyTo: kickoffId, references: kickoffId,
          body: 'Hi Priya,\n\nThanks for sending this over. Tuesday at 3pm works for me - I will book a room.\n\nBest regards,\nAlex' }),
        msg({ from: ALEX, to: 'Jordan Lee <jordan@globex.io>', subject: 'Re: Timeline update', ago: 9 * day, seen: true,
          body: 'Hi Jordan,\n\nThanks for the update. That timeline works on our side; I will confirm with the team and get back to you by end of day.\n\nBest regards,\nAlex' }),
      ] },
      Drafts: { 'special-use': '\\Drafts', messages: [] },
      Trash: { 'special-use': '\\Trash', messages: [] },
      Junk: { 'special-use': '\\Junk', messages: [] },
      Archive: { 'special-use': '\\Archive', messages: [
        msg({ from: 'HR Team <hr@aura.test>', to: ALEX, subject: 'Holiday calendar 2026', ago: 40 * day, seen: true, body: 'Please find the holiday calendar for 2026 on the intranet.' }),
      ] },
      Clients: { flags: ['\\Noselect'], folders: {
        Acme: { messages: [
          msg({ from: 'Priya Shah <priya@acme-corp.com>', to: ALEX, subject: 'Signed SOW', ago: 20 * day, seen: true, body: 'Attached is the signed statement of work. Looking forward to working together.' }),
        ] },
        Globex: { messages: [] },
      } },
      Projects: { folders: { '2026': { messages: [] } } },
    },
  },
};

/* ───────── Mailbox 2: sam@aura.test (Gmail-style) ───────── */
const SAM = 'Sam Carter <sam@aura.test>';
const samStorage = {
  INBOX: {
    messages: [
      msg({ from: 'Nina Patel <nina@northwind.co.uk>', to: SAM, subject: 'Partnership proposal', ago: 4 * day, seen: true,
        body: 'Hi Sam,\n\nNorthwind would love to explore a partnership. Are you free for a call on Thursday at 11am?\n\nKind regards,\nNina' }),
      msg({ from: 'Alex Rivera <alex@aura.test>', to: SAM, subject: 'Lunch on Friday?', ago: 26 * 3_600_000, body: 'Want to grab lunch on Friday at 12:30? New ramen place opened nearby.' }),
      msg({ from: 'GitHub <noreply@github.com>', to: SAM, subject: '[aura/app] PR #142: Improve sync performance', ago: 8 * 3_600_000,
        body: 'jordan-lee requested your review on PR #142.', extraHeaders: 'List-Id: aura/app <app.aura.github.com>' }),
      msg({ from: 'Bank of Example <alerts@bankofexample.com>', to: SAM, subject: 'Your statement is ready', ago: 3 * 3_600_000, body: 'Your monthly statement for account ending 4821 is ready to view in online banking.' }),
    ],
  },
  '': {
    separator: '/',
    folders: {
      '[Gmail]': {
        flags: ['\\Noselect'],
        folders: {
          'All Mail': { 'special-use': '\\All' },
          Drafts: { 'special-use': '\\Drafts' },
          'Sent Mail': { 'special-use': '\\Sent', messages: [] },
          Spam: { 'special-use': '\\Junk' },
          Starred: { 'special-use': '\\Flagged' },
          Trash: { 'special-use': '\\Trash' },
        },
      },
      Receipts: { messages: [] },
    },
  },
};

function startImap(port: number, address: string, storage: unknown) {
  const server = hoodiecrow({ plugins: PLUGINS, id: { name: 'aura-dev-imap', version: '1.0' }, storage });
  server.users = { testuser: { password: 'testpass' }, [address]: { password: 'testpass' } };
  server.listen(port, '127.0.0.1', () => console.log(`[dev-mail] IMAP ${address} on 127.0.0.1:${port}`));
  return server;
}

const mailboxes = {
  'alex@aura.test': startImap(1143, 'alex@aura.test', alexStorage),
  'sam@aura.test': startImap(1144, 'sam@aura.test', samStorage),
};

function deliver(raw: string, recipients: string[]) {
  let delivered = 0;
  for (const rcpt of recipients) {
    const box = mailboxes[rcpt.toLowerCase() as keyof typeof mailboxes];
    if (box) {
      box.appendMessage('INBOX', [], new Date(), raw);
      delivered++;
    }
  }
  return delivered;
}

function startSmtp(port: number) {
  const server = new SMTPServer({
    name: 'aura-dev-smtp',
    banner: 'AuraMail dev SMTP',
    authOptional: true,
    disabledCommands: ['STARTTLS'],
    allowInsecureAuth: true,
    onAuth(auth, _session, cb) {
      if (auth.password === 'testpass') return cb(null, { user: auth.username });
      cb(new Error('Invalid username or password'));
    },
    onData(stream, session, cb) {
      const chunks: Buffer[] = [];
      stream.on('data', (c: Buffer) => chunks.push(c));
      stream.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        const rcpts = session.envelope.rcptTo.map((r) => r.address);
        const n = deliver(raw, rcpts);
        console.log(`[dev-mail] SMTP:${port} accepted message for ${rcpts.join(', ')} (${n} local deliveries)`);
        cb();
      });
    },
  });
  server.listen(port, '127.0.0.1', () => console.log(`[dev-mail] SMTP on 127.0.0.1:${port}`));
}

startSmtp(2525);
startSmtp(2526);

const RANDOM = [
  { from: 'Priya Shah <priya@acme-corp.com>', subject: 'Quick question about the API spec', body: 'Hi, can you confirm whether the export endpoint supports CSV? Need it for tomorrow at 10am.' },
  { from: 'Jordan Lee <jordan@globex.io>', subject: 'Re: Contract renewal questions', body: 'Following up on my earlier email - any update on the SLA question?' },
  { from: 'Nina Patel <nina@northwind.co.uk>', subject: 'Meeting moved to Monday 2pm', body: 'Apologies, we need to move our call to Monday at 2pm. Does that still work?' },
  { from: 'Deals Daily <offers@deals-daily.shop>', subject: 'Flash sale: 70% off everything', body: 'Huge savings today only! Click now, limited stock, free shipping.' },
];

http
  .createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'POST' && url.pathname === '/inject') {
      const who = url.searchParams.get('to') === 'sam' ? 'sam@aura.test' : 'alex@aura.test';
      const pick = RANDOM[Math.floor(Math.random() * RANDOM.length)];
      const raw = build({ ...pick, to: who, ago: 0, subject: url.searchParams.get('subject') ?? pick.subject });
      deliver(raw, [who]);
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, to: who, subject: pick.subject }));
      return;
    }
    res.writeHead(404).end();
  })
  .listen(2580, '127.0.0.1', () => console.log('[dev-mail] inject endpoint: POST http://127.0.0.1:2580/inject?to=alex|sam'));
