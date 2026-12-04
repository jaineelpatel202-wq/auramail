/**
 * AuraMail shared API contract.
 * Types only — imported by both server (`@shared/types`) and client (`@shared/types`).
 * Every REST payload and realtime event shape lives here. Change with care: both sides depend on it.
 */

export type ID = string;
/** Epoch milliseconds */
export type Millis = number;

/* ────────────────────────────── Auth & users ────────────────────────────── */

export type Role = 'admin' | 'user';

export interface User {
  id: ID;
  name: string;
  email: string;
  role: Role;
  disabled: boolean;
  createdAt: Millis;
  lastLoginAt: Millis | null;
}

/** A user as the admin panel sees them: the account, what it holds, and how well protected it is. */
export interface AdminUser extends User {
  /** Why the account was suspended, and by whom. */
  suspension?: { at: Millis; by: ID | null; reason: string | null };
  /** Second factors enrolled, and whether one is required. */
  mfa: { factors: number; required: boolean; recoveryCodes: number };
  /** What this user holds. Counts only — no subject, address or body is ever read for this. */
  usage: { accounts: number; messages: number; storageBytes: number };
  /** Devices currently signed in. */
  sessions: number;
}

export interface AuthState {
  setupRequired: boolean;
  user: User | null;
}

export interface LoginRequest { email: string; password: string }
export interface SetupRequest { name: string; email: string; password: string }
export interface ChangePasswordRequest { currentPassword: string; newPassword: string }
export interface UserInput { name: string; email: string; password: string; role: Role }
export interface UserPatch { name?: string; email?: string; password?: string; role?: Role; disabled?: boolean }

/* ────────────────────────────── Settings ────────────────────────────── */

export type ThemeMode = 'light' | 'dark' | 'system';
export type AccentColor =
  | 'blue' | 'indigo' | 'violet' | 'pink' | 'rose' | 'orange' | 'amber' | 'emerald' | 'teal' | 'cyan' | 'graphite';
export type Backdrop = 'aurora' | 'ocean' | 'sunset' | 'forest' | 'mono';
/** The app's whole identity: palette, type, shapes and mark. 'classic' is the original liquid-glass look. */
export type Brand = 'halo' | 'obsidian' | 'fold' | 'classic';
export const BRANDS: readonly Brand[] = ['halo', 'obsidian', 'fold', 'classic'];

export interface UserSettings {
  appearance: {
    brand: Brand;
    mode: ThemeMode;
    accent: AccentColor;
    backdrop: Backdrop;
    glass: 'subtle' | 'standard' | 'strong';
    /** 'glass' is the frosted look; 'solid' is a flat, high-contrast theme with plain panels and no blur */
    surface: 'glass' | 'solid';
    density: 'comfortable' | 'compact';
    fontSize: 'small' | 'medium' | 'large';
    reduceMotion: boolean;
    /** 'paper' renders email bodies on a light sheet even in dark mode (always readable); 'adaptive' re-colors them */
    emailBodyTheme: 'paper' | 'adaptive';
  };
  reading: {
    /** Default false — opening an email does NOT mark it read */
    markAsReadOnOpen: boolean;
    markAsReadDelaySeconds: number;
    conversationView: boolean;
    showFollowUpTags: boolean;
    blockRemoteImages: boolean;
    /** 'split' shows the email beside the list; 'fullscreen' replaces the list with the email */
    openMode: 'split' | 'fullscreen';
    /** Where the reading pane sits in split mode: beside the list (Outlook's default), under it, or off */
    readingPane: 'right' | 'bottom' | 'off';
    /** Outlook's Focused / Other tabs on the inbox */
    focusedInbox: boolean;
    /** which end of a conversation comes first: 'newest' puts the latest reply at the top */
    threadOrder: 'newest' | 'oldest';
  };
  sidebar: {
    /** Pinned entries at the top of the mail side panel, in display order */
    favorites: FavoriteItem[];
    /** Favourites folded away to a single header line (Outlook's "hide Favourites") */
    favoritesCollapsed: boolean;
  };
  sending: {
    /** Seconds an outgoing email is held so it can be cancelled (0 = send immediately) */
    undoSendSeconds: number;
    defaultAccountId: ID | null;
    defaultReply: 'reply' | 'replyAll';
    encryptByDefault: boolean;
  };
  notifications: {
    enabled: boolean;
    push: boolean;
    sound: boolean;
    inboxOnly: boolean;
    showPreview: boolean;
    /** Show system (macOS/Windows) alerts even while AuraMail is the focused tab */
    showWhileOpen: boolean;
    calendarSuggestions: boolean;
  };
  ai: {
    provider: 'local' | 'gemma' | 'ollama' | 'openai_compatible';
    /** Private Gemma model that runs inside this server (provider 'gemma') */
    gemmaModel: 'gemma3-1b' | 'gemma4-e2b';
    ollamaUrl: string;
    ollamaModel: string;
    compatibleUrl: string;
    compatibleModel: string;
    compatibleApiKey: string;
    tone: 'professional' | 'friendly' | 'concise' | 'formal';
    learnFromSent: boolean;
    /** Match past emails by meaning with EmbeddingGemma (falls back to keywords when it isn't downloaded) */
    semanticMemory: boolean;
    /** AuraAI: bring your notes and what it knows about the sender into every AI feature */
    auraMemory: boolean;
    /** AuraAI: learn from AI drafts you actually send (teacher → student) */
    auraLessons: boolean;
    smartSuggestions: boolean;
    writingAssist: boolean;
    cacheResponses: boolean;
    includeAttachments: boolean;
  };
  spam: {
    enabled: boolean;
    sensitivity: 'low' | 'medium' | 'high';
    moveToJunk: boolean;
  };
  sync: {
    initialDays: number;
    pollMinutes: number;
  };
  /**
   * The reader's IANA time zone, e.g. 'Europe/London'.
   *
   * A time written in an email is a wall-clock time in somebody's day, not an instant. Without knowing whose
   * day, a server in UTC reads "11:00" as 11:00 UTC and a reader in London sees it as 12:00. The browser sets
   * this from its own zone; it is stored because new-mail notifications run when no browser is there to ask.
   * Empty means nothing has told us yet, and the server's own zone is used until something does.
   */
  timeZone: string;
  calendar: {
    /** Read incoming mail for appointments ("your appointment is on Tuesday at 10:30") and add them to the calendar */
    autoAddAppointments: boolean;
  };
  /** The "What's new" popup: the release this user last pressed "I understand" on, and when */
  whatsNew: {
    acknowledged: string;
    acknowledgedAt: number | null;
  };
  /** Out-of-office: answer new mail automatically */
  autoReply: AutoReplySettings;
  /** Reusable email bodies ("My templates") */
  templates: MailTemplate[];
  /** One-click multi-step actions */
  quickSteps: QuickStep[];
  /** Named lists of recipients, expanded when picked in To/Cc/Bcc */
  contactGroups: ContactGroup[];
  /** Addresses (a@b.com) or whole domains (@b.com) whose mail goes straight to Junk */
  blockedSenders: string[];
  /** Where "Report phishing" forwards the email; empty = only mark it as junk and block the sender */
  phishingReportAddress: string;
}

export interface AutoReplySettings {
  enabled: boolean;
  /** Only between startAt and endAt (otherwise whenever enabled) */
  scheduled: boolean;
  startAt: Millis | null;
  endAt: Millis | null;
  subject: string;
  html: string;
  /** Linked accounts that answer; empty = every account */
  accountIds: ID[];
  /** Only answer people in the contact book */
  contactsOnly: boolean;
}

export interface MailTemplate { id: ID; name: string; subject: string; html: string }

export type QuickStepAction =
  | { type: 'read' | 'unread' | 'flag' | 'unflag' | 'archive' | 'trash' | 'pin' | 'spam' }
  | { type: 'move'; folderId: ID }
  | { type: 'categorize'; category: MailCategory }
  | { type: 'label'; labelId: ID }
  | { type: 'snooze'; hours: number }
  | { type: 'reply' | 'replyAll' }
  | { type: 'forward'; to: string };

export interface QuickStep { id: ID; name: string; actions: QuickStepAction[] }

export interface ContactGroup { id: ID; name: string; members: Address[] }

/** Per-conversation Outlook-style state (pinned, snoozed, ignored, flag due date) */
export interface ThreadState {
  pinned: boolean;
  snoozedUntil: Millis | null;
  ignored: boolean;
  dueAt: Millis | null;
  reminderAt: Millis | null;
}

export interface ThreadStatePatch {
  threadIds: ID[];
  pinned?: boolean;
  snoozedUntil?: Millis | null;
  ignored?: boolean;
  dueAt?: Millis | null;
  reminderAt?: Millis | null;
}

export interface SweepRequest {
  messageId: ID;
  action: 'trash' | 'archive' | 'move';
  folderId?: ID;
  /** Keep the newest email from this sender and sweep the rest */
  keepLatest?: boolean;
  /** Also do this to future email from the sender (creates a filter) */
  always?: boolean;
}

export interface UnsubscribeResult {
  method: 'one-click' | 'email' | 'link' | 'none';
  /** For method 'link': the page to open */
  url?: string;
}

export interface MailTask {
  id: ID;
  title: string;
  notes: string;
  dueAt: Millis | null;
  done: boolean;
  doneAt: Millis | null;
  important: boolean;
  /** The email this task came from */
  messageId: ID | null;
  threadId: ID | null;
  createdAt: Millis;
}

export interface MailTaskInput {
  title: string;
  notes?: string;
  dueAt?: Millis | null;
  important?: boolean;
  messageId?: ID | null;
  threadId?: ID | null;
}

export type MailTaskPatch = Partial<Omit<MailTaskInput, 'messageId' | 'threadId'>> & { done?: boolean };

export interface TranslateResponse { text: string; language: string; cached: boolean }

export type FavoriteItem =
  | { kind: 'mailbox'; mailbox: UnifiedMailbox }
  | { kind: 'folder'; folderId: ID }
  | { kind: 'label'; labelId: ID };

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

/* ────────────────────────────── Accounts & folders ────────────────────────────── */

export interface ServerEndpoint {
  host: string;
  port: number;
  /** true = implicit TLS (993/465); false = STARTTLS upgrade (143/587) */
  secure: boolean;
  user: string;
}

export interface ServerEndpointInput extends ServerEndpoint {
  /** Write-only. Omit on update to keep the stored password. */
  password?: string;
}

export type SaveToSentMode = 'auto' | 'always' | 'never';

/** A mailbox signed in with Google/Microsoft instead of a password (IMAP & SMTP over XOAUTH2) */
export interface MailboxOAuth {
  provider: 'google' | 'microsoft';
  refreshToken?: string;
  accessToken?: string;
  expiresAt?: Millis;
  scopes: string[];
  connectedAt: Millis;
  /** the grant was revoked or expired: the user must sign in again */
  needsReconnect?: boolean;
  lastError?: string;
}

export interface Account {
  id: ID;
  email: string;
  displayName: string;
  color: string;
  provider: string;
  syncEnabled: boolean;
  /** How far back to download mail, in days. 0 means everything on the server. */
  syncDays: number;
  sortOrder: number;
  /** set when the mailbox is signed in with Google/Microsoft rather than a password */
  oauthProvider?: 'google' | 'microsoft';
  /** the OAuth grant expired or was revoked — offer a Reconnect button */
  needsReconnect?: boolean;
  /** when the mailbox was last signed in: lets a client confirm that a reconnect actually happened */
  oauthConnectedAt?: Millis;
  saveCopyToSent: SaveToSentMode;
  imap: ServerEndpoint;
  smtp: ServerEndpoint;
  createdAt: Millis;
  lastSyncAt: Millis | null;
}

export interface AccountInput {
  email: string;
  displayName: string;
  color?: string;
  provider?: string;
  syncEnabled?: boolean;
  syncDays?: number;
  saveCopyToSent?: SaveToSentMode;
  imap: ServerEndpointInput;
  smtp: ServerEndpointInput;
}

export type AccountPatch = Partial<Omit<AccountInput, 'imap' | 'smtp'>> & {
  imap?: Partial<ServerEndpointInput>;
  smtp?: Partial<ServerEndpointInput>;
  sortOrder?: number;
};

export interface ProviderPreset {
  id: string;
  name: string;
  imap: Omit<ServerEndpoint, 'user'>;
  smtp: Omit<ServerEndpoint, 'user'>;
  note?: string;
}

export interface ConnectionTestResult {
  imap: { ok: boolean; error?: string; latencyMs?: number; folderCount?: number };
  smtp: { ok: boolean; error?: string; latencyMs?: number };
}

export type SpecialUse = 'inbox' | 'sent' | 'drafts' | 'trash' | 'junk' | 'archive' | 'all' | 'flagged';

export interface Folder {
  id: ID;
  accountId: ID;
  name: string;
  path: string;
  delimiter: string;
  parentId: ID | null;
  depth: number;
  specialUse: SpecialUse | null;
  unreadCount: number;
  totalCount: number;
  selectable: boolean;
}

/**
 * What an action did, and the counts it changed.
 *
 * The folder counts ride back with the result so the client does not have to go and ask. An action used to cost
 * four round trips — the action itself, then refetches of the list, the folder badges and the open conversation
 * — because the response said only how many rows were touched, and the client had no way to learn the rest.
 */
export interface MessageActionResult {
  affected: number;
  /** Every folder of this user, with its counts as they now stand. Small, and read from maintained columns. */
  folders: { id: ID; unreadCount: number; totalCount: number }[];
}

/* ────────────────────────────── Messages & threads ────────────────────────────── */

export interface Address { name: string; address: string }

export type MailCategory =
  | 'primary' | 'work' | 'finance' | 'social' | 'promotions' | 'updates' | 'travel' | 'personal' | 'forums';

export interface AttachmentMeta {
  id: string;
  filename: string;
  contentType: string;
  size: number;
  contentId?: string;
  inline: boolean;
}

export interface MessageSummary {
  id: ID;
  accountId: ID;
  folderId: ID;
  threadId: ID;
  uid: number | null;
  subject: string;
  from: Address;
  to: Address[];
  cc: Address[];
  snippet: string;
  date: Millis;
  seen: boolean;
  flagged: boolean;
  answered: boolean;
  isDraft: boolean;
  /** Sent by one of the user's own accounts */
  isOutgoing: boolean;
  /** Part of an existing conversation (reply / follow-up) */
  isFollowUp: boolean;
  isSpam: boolean;
  spamScore: number;
  category: MailCategory;
  hasAttachments: boolean;
  attachments: AttachmentMeta[];
  isEncrypted: boolean;
  /** Custom labels on this email */
  labelIds: ID[];
  /** Importance the sender set (absent = normal) */
  importance?: 'high' | 'low';
  /** The sender asked for a read receipt */
  wantsReadReceipt?: boolean;
  /** Conversation state (pinned, snoozed, flag due date) */
  state?: ThreadState;
}

export type PgpState = 'none' | 'encrypted' | 'decrypted' | 'signed' | 'failed';

export interface MessageDetail extends MessageSummary {
  bcc: Address[];
  replyTo: Address[];
  messageId: string | null;
  inReplyTo: string | null;
  references: string[];
  /** Sanitized HTML (scripts/handlers stripped server-side; client sanitizes again) */
  html: string | null;
  text: string | null;
  /** The body has not been downloaded yet — ask for it with GET /messages/:id when you need to show it. */
  bodyPending?: boolean;
  headers: Record<string, string>;
  security: { pgp: PgpState; signatureValid?: boolean; signedBy?: string };
}

/**
 * One message of a conversation, as the reading pane will list it.
 *
 * Enough to draw the row — who, when, read, flagged, attachment, which mailbox — and nothing that costs
 * anything to produce: no subject, no snippet, no body. It exists so that clicking a conversation can draw
 * the real conversation immediately, instead of a grey skeleton, while the bodies are fetched.
 *
 * These are exactly the messages GET /threads/:id will return, in the same order (oldest first) and through
 * the same de-duplication, so nothing appears, disappears or moves when the real data lands.
 */
export interface ThreadOutlineEntry {
  id: ID;
  accountId: ID;
  folderId: ID;
  from: Address;
  date: Millis;
  seen: boolean;
  flagged: boolean;
  isOutgoing: boolean;
  isDraft: boolean;
  isSpam: boolean;
  hasAttachments: boolean;
  category: MailCategory;
  labelIds: ID[];
}

export interface ThreadSummary {
  threadId: ID;
  latest: MessageSummary;
  messageCount: number;
  unreadCount: number;
  hasAttachments: boolean;
  flagged: boolean;
  participants: Address[];
  isFollowUp: boolean;
  /** Conversation contains at least one message sent by the user */
  hasOutgoing: boolean;
  accountIds: ID[];
  lastDate: Millis;
  /** Custom labels on any email in the conversation */
  labelIds: ID[];
  /** The conversation's messages, for an instant first paint. Absent for very large threads. */
  outline?: ThreadOutlineEntry[];
  /** Pinned, snoozed, flag due date… */
  state?: ThreadState;
}

export interface ThreadDetail {
  threadId: ID;
  subject: string;
  /** Chronological (oldest first). Includes messages from Sent and every other folder. */
  messages: MessageDetail[];
}

export type UnifiedMailbox = 'inbox' | 'sent' | 'drafts' | 'flagged' | 'unread' | 'junk' | 'archive' | 'trash' | 'all' | 'snoozed';

/**
 * GET /api/messages query:
 *   view=unified&mailbox=inbox            (all accounts)
 *   view=account&accountId=..&mailbox=inbox
 *   view=folder&folderId=..
 *   view=label&labelId=..                 (every account; excludes Trash/Junk)
 *   + category?, unreadOnly?, threaded? (default true), cursor?, limit? (default 50)
 */
export interface MessageListQuery {
  view: 'unified' | 'account' | 'folder' | 'label';
  mailbox?: UnifiedMailbox;
  accountId?: ID;
  folderId?: ID;
  labelId?: ID;
  category?: MailCategory;
  unreadOnly?: boolean;
  /** Inbox Focused / Other tab */
  focus?: 'focused' | 'other';
  threaded?: boolean;
  cursor?: string;
  limit?: number;
}

export interface Paginated<T> {
  items: T[];
  nextCursor: string | null;
  total?: number;
}

/** When threaded=true the list endpoint returns ThreadSummary items, otherwise MessageSummary items. */
export type MessageListResponse = Paginated<ThreadSummary> | Paginated<MessageSummary>;

export type MessageAction =
  | 'read' | 'unread' | 'flag' | 'unflag' | 'archive' | 'trash' | 'delete' | 'spam' | 'not_spam' | 'move' | 'categorize' | 'label' | 'unlabel';

export interface MessageActionRequest {
  messageIds?: ID[];
  /** Convenience: applies to every message in these threads that is visible in `scopeFolderId` (or all if omitted) */
  threadIds?: ID[];
  scopeFolderId?: ID;
  action: MessageAction;
  folderId?: ID;
  category?: MailCategory;
  /** For label / unlabel */
  labelId?: ID;
}

/* ────────────────────────────── Labels ────────────────────────────── */

export interface Label {
  id: ID;
  name: string;
  color: AccentColor;
  sortOrder: number;
  /** Unread emails carrying the label (Trash/Junk excluded) */
  unreadCount: number;
}

export interface LabelInput { name: string; color: AccentColor }
export interface LabelPatch { name?: string; color?: AccentColor; sortOrder?: number }

/* ────────────────────────────── Attachments ────────────────────────────── */

export interface AttachmentPreview {
  kind: 'image' | 'pdf' | 'html' | 'text' | 'table' | 'unsupported';
  filename: string;
  contentType: string;
  size: number;
  /** For kind=html (docx etc.) — sanitized */
  html?: string;
  /** For kind=text */
  text?: string;
  /** For kind=table (csv/xlsx) */
  sheets?: { name: string; rows: string[][] }[];
  truncated?: boolean;
}

/* ────────────────────────────── Compose & send ────────────────────────────── */

export type ComposeMode = 'new' | 'reply' | 'replyAll' | 'forward';

export type ComposeAttachmentRef =
  | { kind: 'upload'; uploadId: ID }
  | { kind: 'forward'; messageId: ID; attachmentId: string };

export interface SendRequest {
  accountId: ID;
  to: Address[];
  cc: Address[];
  bcc: Address[];
  subject: string;
  html: string;
  text?: string;
  mode: ComposeMode;
  /** The message being replied to / forwarded */
  relatedMessageId?: ID | null;
  attachments: ComposeAttachmentRef[];
  encrypt?: boolean;
  sign?: boolean;
  draftId?: ID | null;
  /** A draft stored on the mail server that this send supersedes ("Continue editing"); removed from Drafts after sending */
  replacesMessageId?: ID | null;
  /** Calendar payload carried by this message: an invitation, its cancellation, or an attendee's reply */
  invite?: { ics: string; method: 'REQUEST' | 'CANCEL' | 'REPLY' };
  /** Schedule send: deliver at this time instead of now */
  sendAt?: Millis | null;
  importance?: 'high' | 'normal' | 'low';
  /** Ask the recipient's mail app to send a read receipt */
  readReceipt?: boolean;
}

export interface SendResponse {
  outboxId: ID;
  sendAt: Millis;
  undoSeconds: number;
}

export type OutboxStatus = 'queued' | 'sending' | 'sent' | 'failed' | 'cancelled';

export interface OutboxItem {
  id: ID;
  accountId: ID;
  status: OutboxStatus;
  sendAt: Millis;
  subject: string;
  to: Address[];
  error?: string;
  createdAt: Millis;
  /** Scheduled for later by the user (not just the undo window) */
  scheduled?: boolean;
}

export interface CancelSendResponse {
  ok: boolean;
  /** Returned so the composer can be reopened with the exact content */
  request?: SendRequest;
  reason?: string;
}

export interface UploadedFile { id: ID; filename: string; contentType: string; size: number }

export interface Draft {
  id: ID;
  accountId: ID | null;
  request: Partial<SendRequest>;
  updatedAt: Millis;
}

/* ────────────────────────────── Signatures ────────────────────────────── */

export interface Signature {
  id: ID;
  /** null = available for every account */
  accountId: ID | null;
  name: string;
  /** Raw (sanitized) HTML — users may paste HTML code directly */
  html: string;
  isDefaultNew: boolean;
  isDefaultReply: boolean;
  createdAt: Millis;
  updatedAt: Millis;
}

export type SignatureInput = Pick<Signature, 'accountId' | 'name' | 'html'> &
  Partial<Pick<Signature, 'isDefaultNew' | 'isDefaultReply'>>;

/* ────────────────────────────── Automated filters ────────────────────────────── */

export type FilterField =
  | 'from' | 'to' | 'cc' | 'any_recipient' | 'subject' | 'body' | 'sender_domain' | 'has_attachment';

export type FilterOperator =
  | 'contains' | 'not_contains' | 'equals' | 'starts_with' | 'ends_with' | 'matches_regex' | 'is_true' | 'is_false';

export interface FilterCondition { field: FilterField; operator: FilterOperator; value: string }

export type FilterAction =
  | { type: 'move'; folderId: ID }
  | { type: 'mark_read' }
  | { type: 'flag' }
  | { type: 'categorize'; category: MailCategory }
  | { type: 'mark_spam' }
  | { type: 'trash' }
  | { type: 'no_notify' }
  /** Divert: forward every matching new arrival to this address (from the account it arrived in). Logged in the divert log. */
  | { type: 'forward'; to: string };

export interface MailFilter {
  id: ID;
  name: string;
  /** null = applies to every account */
  accountId: ID | null;
  enabled: boolean;
  priority: number;
  matchType: 'all' | 'any';
  conditions: FilterCondition[];
  actions: FilterAction[];
  stopProcessing: boolean;
  matchCount: number;
  lastMatchedAt: Millis | null;
  createdAt: Millis;
  updatedAt: Millis;
}

export type FilterInput = Pick<MailFilter, 'name' | 'accountId' | 'matchType' | 'conditions' | 'actions'> &
  Partial<Pick<MailFilter, 'enabled' | 'priority' | 'stopProcessing'>>;

export type DivertStatus = 'queued' | 'sending' | 'sent' | 'failed' | 'cancelled' | 'skipped';

/** One diverted (auto-forwarded) email. GET /api/filters/diverts */
export interface DivertLogEntry {
  id: ID;
  filterId: ID | null;
  filterName: string;
  /** The original email (null once it has been deleted) */
  messageId: ID | null;
  threadId: ID | null;
  accountId: ID;
  from: Address;
  subject: string;
  forwardedTo: string;
  status: DivertStatus;
  error?: string;
  createdAt: Millis;
  sentAt: Millis | null;
}

/* ────────────────────────────── Contacts ────────────────────────────── */

export interface Contact {
  id: ID;
  email: string;
  name: string;
  /** e.g. "acme.co.uk" */
  domain: string;
  /** e.g. ".uk" / ".com" */
  tld: string;
  receivedCount: number;
  sentCount: number;
  firstSeenAt: Millis;
  lastSeenAt: Millis;
  isFavorite: boolean;
  accountIds: ID[];
  notes: string;
  source: 'auto' | 'manual';
  /** Phone numbers: found in the contact's email signatures, or added by hand */
  phones: ContactPhone[];
}

export type ContactPhoneType = 'mobile' | 'work' | 'other';

export interface ContactPhone {
  /** As written, e.g. "0116 454 1004" or "+44 7700 900123 ext 12" */
  number: string;
  type: ContactPhoneType;
  /** 'signature' = picked up from a received email's signature; 'manual' = saved or typed by the user */
  source: 'signature' | 'manual';
  /** Last time this number was seen in a signature (or when it was saved) */
  seenAt: Millis;
}

/** Phone numbers in the sender's signature of one message (GET /contacts/signature). */
export interface SignaturePhones {
  email: string;
  name: string;
  /** The sender's contact, when there is one */
  contactId: ID | null;
  phones: (ContactPhone & { saved: boolean })[];
}

export interface ContactsResponse {
  contacts: Contact[];
  domains: { domain: string; count: number }[];
  tlds: { tld: string; count: number }[];
  total: number;
}

/* ────────────────────────────── Search ────────────────────────────── */

export type SearchScope = 'all' | 'account' | 'folder';

export interface SearchQuery {
  q: string;
  scope: SearchScope;
  accountId?: ID;
  folderId?: ID;
  from?: string;
  hasAttachment?: boolean;
  unread?: boolean;
  after?: string; // YYYY-MM-DD
  before?: string; // YYYY-MM-DD
  category?: MailCategory;
  limit?: number;
  cursor?: string;
}

export interface SearchResponse {
  items: MessageSummary[];
  total: number;
  nextCursor: string | null;
  tookMs: number;
}

/* ────────────────────────────── Dashboard ────────────────────────────── */

/**
 * GET /api/dashboard/overview?weekStart=YYYY-MM-DD&tzOffset=<minutes, Date#getTimezoneOffset()>
 *     &accountId=&category=&sender=&domain=
 */
export interface DashboardOverview {
  range: { start: Millis; end: Millis; label: string };
  totals: { received: number; sent: number; unread: number; spam: number; withAttachments: number; followUps: number; accounts: number };
  previousTotals: { received: number; sent: number };
  byDay: { date: string; received: number; sent: number }[];
  bySender: { address: string; name: string; domain: string; count: number; lastDate: Millis; accountIds: ID[] }[];
  byDomain: { domain: string; count: number }[];
  byAccount: { accountId: ID; email: string; displayName: string; color: string; received: number; sent: number; unread: number }[];
  byCategory: { category: MailCategory; count: number }[];
  /** Heatmap: top senders × 7 days (index 0 = weekStart) */
  senderByDay: { address: string; name: string; counts: number[] }[];
}

/* ────────────────────────────── Live status ────────────────────────────── */

export type ImapState = 'connected' | 'idle' | 'syncing' | 'connecting' | 'disconnected' | 'error' | 'disabled';
export type SmtpState = 'ok' | 'error' | 'unknown' | 'checking';

export interface AccountStatus {
  accountId: ID;
  email: string;
  displayName: string;
  color: string;
  imap: {
    state: ImapState;
    host: string;
    lastConnectedAt: Millis | null;
    lastError: string | null;
    latencyMs: number | null;
    idleSupported: boolean;
    lastEventAt: Millis | null;
  };
  smtp: {
    state: SmtpState;
    host: string;
    lastCheckedAt: Millis | null;
    lastError: string | null;
    latencyMs: number | null;
  };
  sync: {
    lastSyncAt: Millis | null;
    nextSyncAt: Millis | null;
    inProgress: boolean;
    progress: { done: number; total: number; folder: string; phase?: 'new' | 'older' } | null;
    messagesStored: number;
    folderCount: number;
    /**
     * Older mail still to come: how many synced folders have not yet been walked back to the start of the sync
     * window. 0 means every message inside the window has been downloaded.
     */
    historyPending: number;
    /** true while a folder's older mail is actually being fetched right now */
    historyRunning: boolean;
  };
}

/* ────────────────────────────── AI ────────────────────────────── */

export interface AIStatus {
  provider: UserSettings['ai']['provider'];
  available: boolean;
  model: string;
  ollamaDetected: boolean;
  models: string[];
  cacheEntries: number;
  note?: string;
  gemma: GemmaStatus;
  aura: AuraStats;
}

export type GemmaModelId = UserSettings['ai']['gemmaModel'] | 'embeddinggemma-300m';

export interface GemmaModelInfo {
  id: GemmaModelId;
  label: string;
  kind: 'chat' | 'embed';
  sizeMB: number;
  ramMB: number;
  installed: boolean;
  /** false when this server doesn't have the memory to ever load it (or it's unavailable here) */
  fits: boolean;
  /** why this model can't be used on this server at all (e.g. no build for its OS) */
  unavailable?: string;
  download?: { state: 'downloading' | 'verifying' | 'done' | 'error'; received: number; total: number; error?: string };
}

export interface GemmaStatus {
  /** 'llama' = llama.cpp; 'onnx' = ONNX Runtime, used where llama.cpp's binaries can't load (glibc < 2.34) */
  backend?: 'llama' | 'onnx';
  /** the chat backend's package / transformers.js are installed on this server */
  runtimeInstalled: { chat: boolean; embed: boolean };
  models: GemmaModelInfo[];
  running: boolean;
  loaded: string[];
  totalMemoryMB: number;
  /** true on CloudLinux when the plan's memory limit is assumed (set AURAMAIL_MEMORY_MB to the real value) */
  memoryAssumed?: boolean;
  lastError?: string;
  cooldownMinutes: number;
}

export interface AuraStats {
  notes: number;
  lessons: number;
  /** past replies with a semantic (EmbeddingGemma) vector */
  embeddedReplies: number;
  replies: number;
}

export interface AuraNote {
  id: ID;
  text: string;
  /** null = applies to every account */
  accountId: ID | null;
  createdAt: Millis;
}

export interface AuraLesson {
  id: ID;
  accountId: ID;
  subject: string;
  from: string;
  /** what AuraAI learned to write (the version you actually sent) */
  text: string;
  model: string;
  createdAt: Millis;
}

export interface AIDraftRequest {
  mode: ComposeMode;
  messageId?: ID;
  accountId?: ID;
  instruction?: string;
  /** The instruction is the entire reply — don't also answer the questions in the message being replied to. */
  instructionOnly?: boolean;
  tone?: UserSettings['ai']['tone'];
  length?: 'short' | 'medium' | 'long';
  /** Attachment ids (of messageId) whose content should inform the draft */
  attachmentIds?: string[];
  /** Files the user attached to the draft */
  uploadIds?: ID[];
  currentDraft?: string;
}

export interface AIDraftResponse {
  subject?: string;
  html: string;
  text: string;
  provider: string;
  cached: boolean;
  usedAttachments: string[];
}

export interface ReplySuggestion {
  id: string;
  label: string;
  text: string;
  source: 'learned' | 'ai' | 'quick';
  similarity?: number;
  sourceMessageId?: ID;
}

export interface AISuggestionsResponse { suggestions: ReplySuggestion[]; cached: boolean }

/** What AuraAI has worked out about how one mailbox writes, so it can be seen and corrected. */
export interface StyleCardAccount {
  accountId: ID;
  accountName: string;
  /** How many sent messages this was learned from. 0 means nothing has been learned yet. */
  samples: number;
  greeting?: string;
  signoff?: string;
  signName?: string;
  formality?: 'casual' | 'neutral' | 'formal';
  avgWords?: number;
  /** Mean words per sentence — short and punchy, or long and subordinate. */
  avgSentenceWords?: number;
  topPhrases: string[];
  updatedAt: Millis;
}

export interface StyleCard {
  /** One entry per linked mailbox, plus an 'all accounts' entry first when there is more than one. */
  accounts: StyleCardAccount[];
  /** Replies it can quote back to you, and lessons learned from what you actually sent. */
  learnedFrom: { replies: number; lessons: number; notes: number };
  /** False when learning from sent mail is switched off in settings. */
  learning: boolean;
}

export type AIRewriteAction = 'improve' | 'shorten' | 'expand' | 'formal' | 'friendly' | 'fix_grammar' | 'continue';

export interface AIRewriteRequest { text: string; action: AIRewriteAction; html?: boolean }
export interface AIRewriteResponse { text: string; cached: boolean }

export interface WritingSuggestion {
  id: string;
  kind: 'spelling' | 'grammar' | 'clarity' | 'tone' | 'style';
  message: string;
  original: string;
  replacement: string;
  start: number;
  end: number;
}

export interface AISummary {
  summary: string;
  keyPoints: string[];
  actionItems: string[];
  cached: boolean;
}

export interface AskReference {
  messageId: ID;
  threadId: ID;
  accountId: ID;
  subject: string;
  from: Address;
  date: Millis;
  snippet: string;
}

export interface AskRequest {
  question: string;
  conversationId?: ID | null;
  accountId?: ID | null;
  /** The email the user is looking at, so "add this appointment to my calendar" knows which one */
  messageId?: ID | null;
}

export interface AskResponse {
  answer: string;
  references: AskReference[];
  conversationId: ID;
  cached: boolean;
  provider: string;
  /** Set when the question was a calendar command that added or changed a calendar entry */
  calendarEntry?: CalendarEntry;
}

/** "Add this appointment to my calendar, remind me twice, one day before" — from the reading pane's AI assist */
export interface CalendarCommandRequest {
  text: string;
  messageId?: ID | null;
  accountId?: ID | null;
  /** The entry an earlier command added, so "remind me an hour before too" changes it */
  entryId?: ID | null;
}

export interface CalendarCommandResponse {
  /** false when the text wasn't something the calendar could act on; `answer` says why */
  ok: boolean;
  answer: string;
  entry?: CalendarEntry;
  /** the email the appointment was read from */
  messageId?: ID;
}

export interface AskConversation {
  id: ID;
  title: string;
  messages: { role: 'user' | 'assistant'; content: string; references?: AskReference[]; createdAt: Millis }[];
  updatedAt: Millis;
}

export interface MeetingAttendee {
  email: string;
  name?: string;
  optional?: boolean;
}

export interface MeetingInput {
  accountId: ID;
  title: string;
  /** ISO 8601 */
  start: string;
  /** ISO 8601; defaults to start + durationMinutes (or 30) */
  end?: string;
  durationMinutes?: number;
  allDay?: boolean;
  location?: string;
  description?: string;
  /** typed, pasted or picked — anything the address parser understands */
  attendees: (MeetingAttendee | string)[];
  /** also create it in the calendar connected under Settings → Calendar & cloud */
  addToMyCalendar?: boolean;
}

export interface Meeting {
  id: ID;
  accountId: ID;
  uid: string;
  title: string;
  start: Millis;
  end: Millis;
  allDay: boolean;
  location?: string;
  description?: string;
  attendees: MeetingAttendee[];
  organizer: Address;
  status: 'confirmed' | 'cancelled';
  sequence: number;
  createdAt: Millis;
  updatedAt: Millis;
}

export interface MeetingResponse {
  meeting: Meeting;
  /** the invitation email queued to the attendees */
  outboxId?: ID;
  sendAt?: Millis;
  /** set when it was also added to a connected calendar */
  calendarLink?: string;
  calendarError?: string;
}

export type CalendarRsvp = 'accepted' | 'declined' | 'tentative';

/** One entry in the calendar: an invitation that arrived by email, or a meeting organised in AuraMail. */
export interface CalendarEntry {
  id: ID;
  /** invite: arrived as an .ics invitation · meeting: organised in AuraMail · detected: an appointment AuraMail found in an ordinary email */
  source: 'invite' | 'meeting' | 'detected';
  accountId: ID;
  /** iCalendar UID — stable across updates and cancellations */
  uid: string;
  title: string;
  start: Millis;
  end: Millis;
  allDay: boolean;
  location?: string;
  description?: string;
  organizer: Address;
  attendees: { email: string; name?: string; status?: 'accepted' | 'declined' | 'tentative' | 'needs-action' }[];
  status: 'confirmed' | 'cancelled';
  /** what this mailbox has answered, for invitations */
  rsvp?: CalendarRsvp;
  /** the email the invitation arrived in */
  messageId?: ID;
  /** the invitation repeats; AuraMail shows the first occurrence */
  recurring: boolean;
  canRsvp: boolean;
  /** Alerts, in minutes before the start, largest first (e.g. [1440, 60] = a day before and an hour before) */
  reminders?: number[];
  /** Put in the calendar because the user asked the AI assistant to */
  addedByAi?: boolean;
}

export interface CalendarEventDraft {
  title: string;
  /** ISO 8601 */
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  description?: string;
  sourceMessageId?: ID;
}

/* ────────────────────────────── Notifications, push, integrations ────────────────────────────── */

export interface AppNotification {
  id: ID;
  type: 'new_mail' | 'calendar' | 'system' | 'send_failed';
  title: string;
  body: string;
  messageId?: ID;
  threadId?: ID;
  accountId?: ID;
  event?: CalendarEventDraft | null;
  isRead: boolean;
  createdAt: Millis;
}

export interface IntegrationsState {
  google: { configured: boolean; connected: boolean; email?: string; scopes: string[] };
  microsoft: { configured: boolean; connected: boolean; email?: string };
  dropbox: { connected: boolean; email?: string };
}

export interface CloudFile {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  modifiedAt: Millis;
  provider: 'google_drive' | 'dropbox' | 'onedrive';
}

export interface CreateCalendarEventResponse {
  /** Created directly through the connected provider */
  created: boolean;
  htmlLink?: string;
  /** Fallback that always works: opens a pre-filled "new event" page */
  templateUrl: string;
  /** Present when direct creation was attempted but failed (client should fall back to templateUrl) */
  error?: string;
}

/* ────────────────────────────── Security (OpenPGP) ────────────────────────────── */

export interface PgpKey {
  id: ID;
  kind: 'own' | 'contact';
  email: string;
  name: string;
  fingerprint: string;
  algorithm: string;
  hasPrivate: boolean;
  accountId: ID | null;
  createdAt: Millis;
  expiresAt: Millis | null;
}

/* ────────────────────────────── Data management ────────────────────────────── */

export type FlushScope = 'everything' | 'mail' | 'ai' | 'contacts' | 'notifications';
export interface FlushRequest { scope: FlushScope; confirm: 'FLUSH' }

/* ────────────────────────────── Realtime (SSE: GET /api/events) ────────────────────────────── */

export interface NewMailPreview {
  messageId: ID;
  threadId: ID;
  accountId: ID;
  folderId: ID;
  from: Address;
  subject: string;
  snippet: string;
  date: Millis;
  isFollowUp: boolean;
}

export type RealtimeEvent =
  | { type: 'hello'; at: Millis }
  | { type: 'mail:new'; accountId: ID; folderId: ID; messages: NewMailPreview[] }
  | { type: 'mail:updated'; accountId?: ID; folderIds?: ID[]; messageIds?: ID[] }
  | { type: 'folders:updated'; accountId: ID }
  | { type: 'accounts:updated' }
  | { type: 'status:updated'; status: AccountStatus }
  | { type: 'sync:progress'; accountId: ID; done: number; total: number; folder: string; phase?: 'new' | 'older' }
  | { type: 'outbox:updated'; item: OutboxItem }
  | { type: 'notification:new'; notification: AppNotification }
  | { type: 'settings:updated'; settings: UserSettings }
  | { type: 'labels:updated' };

export interface ApiError { error: string; details?: unknown }
