import type { Account, Folder, Label, MailCategory, MessageListQuery, SpecialUse, UnifiedMailbox } from '@shared/types';

/**
 * Mail routes (ARCHITECTURE §7):
 *   /mail/unified/:mailbox · /mail/account/:accountId/:mailbox · /mail/folder/:folderId · /mail/label/:labelId
 *   ?thread=<threadId> selects a conversation; ?message=<id> focuses a message within it.
 *   E1 extras: ?category=<MailCategory> · ?unread=1
 */
export type MailRoute =
  | { kind: 'unified'; mailbox: UnifiedMailbox }
  | { kind: 'account'; accountId: string; mailbox: UnifiedMailbox }
  | { kind: 'folder'; folderId: string }
  | { kind: 'label'; labelId: string };

export const MAILBOXES: readonly UnifiedMailbox[] = ['inbox', 'sent', 'drafts', 'flagged', 'unread', 'junk', 'archive', 'trash', 'all', 'snoozed'];

export const MAILBOX_LABEL: Record<UnifiedMailbox, string> = {
  inbox: 'Inbox',
  sent: 'Sent',
  drafts: 'Drafts',
  flagged: 'Flagged',
  unread: 'Unread',
  junk: 'Junk',
  archive: 'Archive',
  trash: 'Trash',
  all: 'All mail',
  snoozed: 'Snoozed',
};

export const SPECIAL_LABEL: Record<SpecialUse, string> = {
  inbox: 'Inbox',
  sent: 'Sent',
  drafts: 'Drafts',
  trash: 'Trash',
  junk: 'Junk',
  archive: 'Archive',
  all: 'All mail',
  flagged: 'Flagged',
};

/** Mailboxes that map 1:1 to a special-use folder of an account. */
const ACCOUNT_MAILBOX_SPECIALS: readonly UnifiedMailbox[] = ['inbox', 'sent', 'drafts', 'junk', 'archive', 'trash'];

export const CATEGORIES: readonly MailCategory[] = ['primary', 'work', 'finance', 'social', 'promotions', 'updates', 'travel', 'personal', 'forums'];

export function isMailbox(v: string | undefined): v is UnifiedMailbox {
  return !!v && (MAILBOXES as readonly string[]).includes(v);
}

export function isCategory(v: string | null | undefined): v is MailCategory {
  return !!v && (CATEGORIES as readonly string[]).includes(v);
}

export function parseMailPath(pathname: string): MailRoute | null {
  const parts = pathname
    .split('/')
    .filter(Boolean)
    .map((p) => {
      try {
        return decodeURIComponent(p);
      } catch {
        return p;
      }
    });
  if (parts[0] !== 'mail') return null;
  if (parts[1] === 'unified' && isMailbox(parts[2]) && parts.length === 3) return { kind: 'unified', mailbox: parts[2] };
  if (parts[1] === 'account' && parts[2]) {
    const mailbox = parts[3] ?? 'inbox';
    if (isMailbox(mailbox)) return { kind: 'account', accountId: parts[2], mailbox };
    return null;
  }
  if (parts[1] === 'folder' && parts[2]) return { kind: 'folder', folderId: parts[2] };
  if (parts[1] === 'label' && parts[2]) return { kind: 'label', labelId: parts[2] };
  return null;
}

export function mailPath(route: MailRoute): string {
  switch (route.kind) {
    case 'unified':
      return `/mail/unified/${route.mailbox}`;
    case 'account':
      return `/mail/account/${encodeURIComponent(route.accountId)}/${route.mailbox}`;
    case 'folder':
      return `/mail/folder/${encodeURIComponent(route.folderId)}`;
    case 'label':
      return `/mail/label/${encodeURIComponent(route.labelId)}`;
  }
}

export function routeKey(route: MailRoute): string {
  return mailPath(route);
}

/** Best route for a folder row: special-use mailboxes use the account/mailbox route, everything else the folder route. */
export function folderRoute(folder: Folder): MailRoute {
  if (folder.specialUse && (ACCOUNT_MAILBOX_SPECIALS as readonly string[]).includes(folder.specialUse)) {
    return { kind: 'account', accountId: folder.accountId, mailbox: folder.specialUse as UnifiedMailbox };
  }
  return { kind: 'folder', folderId: folder.id };
}

export function findSpecialFolder(folders: Folder[] | undefined, accountId: string, special: SpecialUse): Folder | undefined {
  return folders?.find((f) => f.accountId === accountId && f.specialUse === special);
}

/** What kind of mailbox is being viewed — drives "To:" display, empty states, delete semantics. */
export type MailboxKind = UnifiedMailbox | 'folder';

export interface MailScope {
  route: MailRoute;
  accountId: string | null;
  folderId: string | null;
  mailbox: UnifiedMailbox | null;
  folder: Folder | null;
  account: Account | null;
  kind: MailboxKind;
  title: string;
  subtitle: string;
  unified: boolean;
}

export function resolveScope(route: MailRoute, folders: Folder[] | undefined, accounts: Account[] | undefined, labels?: Label[]): MailScope {
  if (route.kind === 'label') {
    const label = labels?.find((l) => l.id === route.labelId);
    return {
      route,
      accountId: null,
      folderId: null,
      mailbox: null,
      folder: null,
      account: null,
      kind: 'all',
      title: label?.name ?? 'Label',
      subtitle: 'Label · every account',
      unified: true,
    };
  }
  if (route.kind === 'unified') {
    return {
      route,
      accountId: null,
      folderId: null,
      mailbox: route.mailbox,
      folder: null,
      account: null,
      kind: route.mailbox,
      title: route.mailbox === 'inbox' ? 'All inboxes' : MAILBOX_LABEL[route.mailbox],
      subtitle: accounts && accounts.length > 1 ? `${accounts.length} accounts` : (accounts?.[0]?.email ?? 'All accounts'),
      unified: true,
    };
  }
  if (route.kind === 'account') {
    const account = accounts?.find((a) => a.id === route.accountId) ?? null;
    const special = route.mailbox === 'unread' ? 'inbox' : route.mailbox;
    const folder = folders?.find((f) => f.accountId === route.accountId && f.specialUse === special) ?? null;
    return {
      route,
      accountId: route.accountId,
      folderId: folder?.id ?? null,
      mailbox: route.mailbox,
      folder,
      account,
      kind: route.mailbox,
      title: MAILBOX_LABEL[route.mailbox],
      subtitle: account ? `${account.displayName || account.email} · ${account.email}` : '',
      unified: false,
    };
  }
  const folder = folders?.find((f) => f.id === route.folderId) ?? null;
  const account = folder ? (accounts?.find((a) => a.id === folder.accountId) ?? null) : null;
  const kind: MailboxKind =
    folder?.specialUse && isMailbox(folder.specialUse) ? folder.specialUse : 'folder';
  return {
    route,
    accountId: folder?.accountId ?? null,
    folderId: route.folderId,
    mailbox: null,
    folder,
    account,
    kind,
    title: folder ? folderDisplayName(folder) : 'Folder',
    subtitle: folder && account ? `${account.email} · ${folder.path}` : '',
    unified: false,
  };
}

export function folderDisplayName(folder: Folder): string {
  if (folder.specialUse === 'inbox') return 'Inbox';
  return folder.name || folder.path.split(folder.delimiter || '/').pop() || folder.path;
}

export function routeToListQuery(
  route: MailRoute,
  opts: { category?: MailCategory | null; unreadOnly?: boolean; threaded: boolean; focus?: 'focused' | 'other' | null },
): MessageListQuery {
  const base: MessageListQuery =
    route.kind === 'unified'
      ? { view: 'unified', mailbox: route.mailbox }
      : route.kind === 'account'
        ? { view: 'account', accountId: route.accountId, mailbox: route.mailbox }
        : route.kind === 'label'
          ? { view: 'label', labelId: route.labelId }
          : { view: 'folder', folderId: route.folderId };
  if (opts.category) base.category = opts.category;
  if (opts.unreadOnly) base.unreadOnly = true;
  if (opts.focus) base.focus = opts.focus;
  base.threaded = opts.threaded;
  base.limit = 50;
  return base;
}

/** Mailbox kinds where recipients (not the sender) identify a row. */
export function isRecipientMailbox(kind: MailboxKind): boolean {
  return kind === 'sent' || kind === 'drafts';
}

/** Category chips make sense for received mail only. */
export function showsCategories(kind: MailboxKind): boolean {
  return kind !== 'sent' && kind !== 'drafts' && kind !== 'trash' && kind !== 'junk';
}

/** Link that opens a message inside the mail workspace. */
export function messageHref(m: { folderId: string; threadId: string; id: string }): string {
  return `/mail/folder/${encodeURIComponent(m.folderId)}?thread=${encodeURIComponent(m.threadId)}&message=${encodeURIComponent(m.id)}`;
}
