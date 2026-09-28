import type { Address, SpecialUse } from '@shared/types';
import { db } from '../src/db';
import { encryptJson } from '../src/crypto/cipher';
import { newId } from '../src/lib/ids';
import { createAccount } from '../src/services/accounts';
import { folderPathHash, insertMessage, type StoredMeta } from '../src/services/store';
import { createUser } from '../src/services/users';

const DAY = 86_400_000;
export const days = (n: number) => n * DAY;

export async function makeUser(ownEmail = 'me@example.com') {
  const user = await createUser({ name: 'Test', email: `${newId()}@login.test`, password: 'Correct-Horse-9', role: 'user' });
  const endpoint = { host: '127.0.0.1', port: 993, secure: true, user: ownEmail, password: 'x' };
  const account = createAccount(user.id, { email: ownEmail, displayName: 'Me', imap: endpoint, smtp: { ...endpoint, port: 465 } });
  const folderId = newId();
  db.prepare(
    'INSERT INTO folders (id, user_id, account_id, path_hash, data_enc, special_use, depth, sort_order, selectable) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 1)',
  ).run(folderId, user.id, account.id, folderPathHash(user.id, 'INBOX'), encryptJson(user.id, { path: 'INBOX', name: 'Inbox', delimiter: '/' }), 'inbox');
  return { userId: user.id, accountId: account.id, folderId };
}

/** A second linked mailbox (with its own Inbox) for an existing test user. */
export function addAccount(userId: string, email: string) {
  const endpoint = { host: '127.0.0.1', port: 993, secure: true, user: email, password: 'x' };
  const account = createAccount(userId, { email, displayName: email, imap: endpoint, smtp: { ...endpoint, port: 465 } });
  const folderId = newId();
  db.prepare(
    'INSERT INTO folders (id, user_id, account_id, path_hash, data_enc, special_use, depth, sort_order, selectable) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 1)',
  ).run(folderId, userId, account.id, folderPathHash(userId, `INBOX-${account.id}`), encryptJson(userId, { path: 'INBOX', name: 'Inbox', delimiter: '/' }), 'inbox');
  return { userId, accountId: account.id, folderId };
}

/** Another mailbox on an existing account — Sent, Archive, Trash, Gmail's All Mail. */
export function addFolder(ctx: { userId: string; accountId: string }, specialUse: SpecialUse, name = specialUse) {
  const folderId = newId();
  db.prepare(
    'INSERT INTO folders (id, user_id, account_id, path_hash, data_enc, special_use, depth, sort_order, selectable) VALUES (?, ?, ?, ?, ?, ?, 0, 1, 1)',
  ).run(
    folderId,
    ctx.userId,
    ctx.accountId,
    folderPathHash(ctx.userId, `${name}-${ctx.accountId}`),
    encryptJson(ctx.userId, { path: name, name, delimiter: '/' }),
    specialUse,
  );
  return folderId;
}

const addr = (address: string): Address => ({ name: '', address });

export function addMail(
  ctx: { userId: string; accountId: string; folderId: string },
  opts: { subject: string; from: string; to?: string[]; date: number; messageId?: string; inReplyTo?: string; outgoing?: boolean; text?: string; folderId?: string },
) {
  const meta: StoredMeta = {
    subject: opts.subject,
    from: addr(opts.from),
    to: (opts.to ?? ['me@example.com']).map(addr),
    cc: [],
    bcc: [],
    replyTo: [],
    snippet: '',
    messageId: opts.messageId ?? `<${newId()}@test>`,
    inReplyTo: opts.inReplyTo ?? null,
    references: opts.inReplyTo ? [opts.inReplyTo] : [],
    attachments: [],
    headers: {},
  };
  return insertMessage(ctx.userId, {
    accountId: ctx.accountId,
    folderId: opts.folderId ?? ctx.folderId,
    uid: null,
    date: opts.date,
    size: 100,
    seen: false,
    flagged: false,
    answered: false,
    isDraft: false,
    isOutgoing: !!opts.outgoing,
    isSpam: false,
    spamScore: 0,
    category: 'primary',
    isEncrypted: false,
    meta,
    body: { html: null, text: opts.text ?? 'hi' },
  });
}
