/**
 * Build a demo mailbox out of invented mail, for screenshots and for showing the app to someone.
 *
 * Every name, address and message in here is fabricated. This exists so that nobody ever has to point a camera at
 * a real mailbox to produce a screenshot — the mail in this app belongs to the person who received it, and a
 * marketing page is not a reason to publish it.
 *
 *   AURAMAIL_DATA_DIR=/tmp/auramail-demo npm run seed:demo -w server
 *   AURAMAIL_DATA_DIR=/tmp/auramail-demo npm run seed:demo -w server -- --remove
 *
 * It refuses to run against a database that already has users, because the default data directory is a real
 * instance's and running this without AURAMAIL_DATA_DIR would drop a demo account into someone's live mailbox
 * list. Pass --force if you really do mean that one.
 */
import { db } from '../db';
import { createAccount } from '../services/accounts';
import { folderPathHash, insertMessage, refreshFolderCounts, type StoredMeta } from '../services/store';
import { createUser, deleteUser, findUserRowByEmail } from '../services/users';
import { config } from '../config';
import { encryptJson } from '../crypto/cipher';
import { newId } from '../lib/ids';
import type { Address, MailCategory } from '@shared/types';

const arg = (name: string, fallback?: string) => {
  const i = process.argv.indexOf(`--${name}`);
  const v = i >= 0 ? process.argv[i + 1] : undefined;
  if (v === undefined && fallback === undefined) throw new Error(`Missing --${name}`);
  return v ?? fallback!;
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const addr = (name: string, address: string): Address => ({ name, address });

/** Invented people at invented organisations. Nothing here resolves to anyone real. */
const PEOPLE = {
  me: addr('Alex Morgan', 'alex.morgan@demo.auramail.app'),
  rota: addr('Priya Raman', 'p.raman@northgate-demo.example'),
  brokerage: addr('Brokerage Team', 'brokerage@westvale-demo.example'),
  cqc: addr('Standards Team', 'standards@carequality-demo.example'),
  supplier: addr('Tom Fielding', 't.fielding@meadowsupplies-demo.example'),
  hr: addr('People Team', 'people@northgate-demo.example'),
  finance: addr('Finance', 'finance@northgate-demo.example'),
  newsletter: addr('Care Sector Weekly', 'news@sectorweekly-demo.example'),
};

interface Seed {
  from: Address;
  to?: Address[];
  subject: string;
  body: string;
  ageHours: number;
  seen?: boolean;
  flagged?: boolean;
  outgoing?: boolean;
  category?: MailCategory;
  folder?: 'inbox' | 'sent';
}

const MAIL: Seed[] = [
  {
    from: PEOPLE.rota,
    subject: 'Ward round handover — Thursday',
    ageHours: 2,
    category: 'work',
    flagged: true,
    body: `Hi Alex,\n\nCould you take the Thursday handover this week? Jo is on leave and I am covering the afternoon clinic.\n\nIt would be 8:30 to 9:15 in the small meeting room. Let me know either way and I will update the rota.\n\nThanks,\nPriya`,
  },
  {
    from: PEOPLE.brokerage,
    subject: '602499 — placement request, LE4 2ET',
    ageHours: 5,
    category: 'work',
    body: `Dear Provider,\n\nPlease find attached a package briefing for the above person. The request is for a residential placement with nursing, starting within fourteen days.\n\nCould you confirm by Friday whether you are able to offer a bed, and at what weekly rate.\n\nRegards,\nBrokerage Team`,
  },
  {
    from: PEOPLE.cqc,
    subject: 'Annual declaration is due on 14 November',
    ageHours: 26,
    category: 'updates',
    body: `Your annual provider information return is due on 14 November.\n\nYou can complete it in the provider portal. Nothing further is needed if you submitted after 1 September.`,
  },
  {
    from: PEOPLE.supplier,
    subject: 'Re: Quarterly order — revised pricing',
    ageHours: 30,
    seen: true,
    category: 'finance',
    body: `Morning Alex,\n\nThe revised sheet is attached. Two lines have moved: gloves are down slightly and the wipes have gone up with the new carton size.\n\nHappy to hold the old price until the end of the month if that helps you plan.\n\nTom`,
  },
  {
    from: PEOPLE.me,
    to: [PEOPLE.supplier],
    subject: 'Re: Quarterly order — revised pricing',
    ageHours: 28,
    seen: true,
    outgoing: true,
    folder: 'sent',
    category: 'finance',
    body: `Hi Tom,\n\nThanks for sending that through. Holding the old price to month end would help, yes — I will get the order over to you before then.\n\nOne question on the wipes: is the carton change permanent, or a supply issue this quarter?\n\nMany thanks,\nAlex`,
  },
  {
    from: PEOPLE.hr,
    subject: 'Annual leave reminder',
    ageHours: 52,
    seen: true,
    category: 'work',
    body: `A reminder that leave not booked by 31 December cannot be carried into the new year.\n\nYou currently have 6 days remaining.`,
  },
  {
    from: PEOPLE.finance,
    subject: 'October invoices ready for approval',
    ageHours: 74,
    category: 'finance',
    body: `Eleven invoices are waiting for approval in the finance system.\n\nThe oldest has been waiting nine days.`,
  },
  {
    from: PEOPLE.newsletter,
    subject: 'Finalists revealed: the care teams making a difference',
    ageHours: 96,
    seen: true,
    category: 'promotions',
    body: `Meet the teams shortlisted for Care Team of the Year, and find out who is in the running in your region.`,
  },
];

function removeDemo(email: string): void {
  const row = findUserRowByEmail(email.trim().toLowerCase());
  if (!row) {
    console.log(`No demo user for ${email} in ${config.dataDir} — nothing to remove.`);
    return;
  }
  const counts = ['accounts', 'folders', 'messages'].map(
    (t) => `${(db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE user_id = ?`).get(row.id) as { n: number }).n} ${t}`,
  );
  deleteUser(row.id);
  console.log(`Removed the demo user ${email} (${counts.join(', ')}). No other account was touched.`);
}

async function main() {
  const email = arg('email', 'demo@auramail.app');
  const password = arg('password', 'Demo-Passw0rd-2026');
  const name = arg('name', 'Alex Morgan');

  if (process.argv.includes('--remove')) {
    removeDemo(email);
    return;
  }

  // The default data directory belongs to a real instance. Seeding into it puts a demo mailbox in someone's
  // account list, which is a confusing way to find out you forgot an environment variable.
  const existing = (db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
  if (existing > 0 && !process.argv.includes('--force')) {
    console.error(
      `${config.dataDir} already holds ${existing} user${existing === 1 ? '' : 's'}.\n\n` +
        `Seed somewhere of its own instead:\n` +
        `  AURAMAIL_DATA_DIR=/tmp/auramail-demo npm run seed:demo -w server\n\n` +
        `Pass --force only if you really do want a demo mailbox in this database.`,
    );
    process.exit(1);
  }

  if (findUserRowByEmail(email.trim().toLowerCase())) {
    console.error(`A user already exists for ${email}. Remove it with --remove, or seed into a different AURAMAIL_DATA_DIR.`);
    process.exit(1);
  }

  const user = await createUser({ name, email, password, role: 'user' });
  const endpoint = { host: 'imap.demo.invalid', port: 993, secure: true, user: PEOPLE.me.address, password: 'demo' };
  const account = createAccount(user.id, {
    email: PEOPLE.me.address,
    displayName: 'Northgate Care',
    color: '#5B4BF5',
    // Nothing should ever try to reach a mail server for this account.
    syncEnabled: false,
    imap: endpoint,
    smtp: { ...endpoint, port: 465 },
  });

  const folders: Record<string, string> = {};
  for (const [special, label] of [['inbox', 'Inbox'], ['sent', 'Sent'], ['archive', 'Archive'], ['trash', 'Trash']] as const) {
    const id = newId();
    db.prepare(
      'INSERT INTO folders (id, user_id, account_id, path_hash, data_enc, special_use, depth, sort_order, selectable, last_synced_at, backfill_done) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 1, ?, 1)',
    ).run(id, user.id, account.id, folderPathHash(user.id, label.toUpperCase()), encryptJson(user.id, { path: label.toUpperCase(), name: label, delimiter: '/' }), special, Date.now());
    folders[special] = id;
  }

  const now = Date.now();
  for (const m of MAIL) {
    const body = { html: `<p>${m.body.replace(/\n\n/g, '</p><p>').replace(/\n/g, '<br>')}</p>`, text: m.body };
    const meta: StoredMeta = {
      subject: m.subject,
      from: m.from,
      to: m.to ?? [PEOPLE.me],
      cc: [],
      bcc: [],
      replyTo: [],
      snippet: m.body.replace(/\s+/g, ' ').slice(0, 160),
      messageId: `<${newId()}@demo.auramail.app>`,
      inReplyTo: null,
      references: [],
      attachments: [],
      headers: {},
    };
    insertMessage(user.id, {
      accountId: account.id,
      folderId: folders[m.folder ?? 'inbox'],
      uid: null,
      date: now - m.ageHours * HOUR,
      size: m.body.length + 400,
      seen: m.seen ?? false,
      flagged: m.flagged ?? false,
      answered: false,
      isDraft: false,
      isOutgoing: m.outgoing ?? false,
      isSpam: false,
      spamScore: 0,
      category: m.category ?? 'primary',
      isEncrypted: false,
      meta,
      body,
    });
  }
  refreshFolderCounts(Object.values(folders));

  // A few appointments, so the calendar has something to show. Same invented people.
  const at = (dayOffset: number, hour: number, minutes = 60) => {
    const d = new Date();
    d.setHours(hour, 0, 0, 0);
    const start = d.getTime() + dayOffset * DAY;
    return { start, end: start + minutes * 60_000 };
  };
  const EVENTS: { title: string; when: { start: number; end: number }; organizer: Address; location?: string; allDay?: boolean; rsvp?: string }[] = [
    { title: 'Ward round handover', when: at(0, 8, 45), organizer: PEOPLE.rota, location: 'Small meeting room', rsvp: 'accepted' },
    { title: 'Placement review — 602499', when: at(0, 14, 60), organizer: PEOPLE.brokerage, location: 'Microsoft Teams' },
    { title: 'Supplier call — quarterly order', when: at(1, 11, 30), organizer: PEOPLE.supplier, location: 'Phone' },
    { title: 'Team meeting', when: at(2, 9, 90), organizer: PEOPLE.hr, location: 'Boardroom', rsvp: 'accepted' },
    { title: 'CQC preparation', when: at(4, 13, 120), organizer: PEOPLE.cqc, location: 'Microsoft Teams' },
    { title: 'Finance review', when: at(7, 10, 60), organizer: PEOPLE.finance, location: 'Boardroom' },
    { title: 'Training day', when: at(11, 0, 0), organizer: PEOPLE.hr, allDay: true },
  ];
  for (const e of EVENTS) {
    const id = newId();
    const ts = Date.now();
    db.prepare(
      `INSERT INTO calendar_events (id, user_id, account_id, message_id, uid, sequence, starts_at, ends_at, all_day, status, data_enc, created_at, updated_at)
       VALUES (?, ?, ?, NULL, ?, 0, ?, ?, ?, 'confirmed', ?, ?, ?)`,
    ).run(
      id,
      user.id,
      account.id,
      `${newId()}@demo.auramail.app`,
      e.when.start,
      e.allDay ? e.when.start + DAY : e.when.end,
      e.allDay ? 1 : 0,
      encryptJson(user.id, {
        summary: e.title,
        ...(e.location ? { location: e.location } : {}),
        organizer: { email: e.organizer.address, name: e.organizer.name },
        attendees: [
          { email: e.organizer.address, name: e.organizer.name, status: 'accepted' },
          { email: PEOPLE.me.address, name: PEOPLE.me.name, status: e.rsvp ?? 'needs-action' },
        ],
        recurring: false,
        ...(e.rsvp ? { rsvp: e.rsvp } : {}),
        me: PEOPLE.me.address,
      }),
      ts,
      ts,
    );
  }

  console.log(`Demo mailbox ready.\n  sign in: ${email}\n  password: ${password}\n  ${MAIL.length} invented messages and ${EVENTS.length} appointments, sync disabled, nothing points at a real server.`);
  console.log(`\nEvery name and address above is fabricated (*.demo.auramail.app / *-demo.example). Safe to screenshot.`);
  console.log(`Older mail spans ${Math.round(Math.max(...MAIL.map((m) => m.ageHours)) / 24)} days.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
