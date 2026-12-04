import { Database } from './sqlite';
import { config } from '../config';
import { setWrappedDekLoader } from '../crypto/keys';

/**
 * SQLite (WAL) via Node's built-in node:sqlite (see ./sqlite.ts) — synchronous API.
 *
 * ENCRYPTION RULE: every column ending in `_enc` holds ciphertext from crypto/cipher.ts
 * (user-owned rows use the owner's key; `users.profile_enc` and `app_config.value_enc` use the instance key).
 * Plaintext columns are limited to ids, foreign keys, timestamps, counters, flags, enums and keyed hashes (`*_hash`).
 */

export const db = new Database(config.dbFile);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA synchronous = NORMAL');
db.exec('PRAGMA busy_timeout = 5000');

const MIGRATIONS: string[] = [
  /* v1 */ `
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    login_hash TEXT NOT NULL UNIQUE,          -- instanceHash(lowercased email)
    profile_enc TEXT NOT NULL,                -- instance-encrypted {name, email}
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('admin','user')),
    wrapped_dek TEXT NOT NULL,
    disabled INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_login_at INTEGER
  );

  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,                      -- sha256(token)
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
  );
  CREATE INDEX idx_sessions_user ON sessions(user_id);

  CREATE TABLE user_settings (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    data_enc TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE app_config (
    key TEXT PRIMARY KEY,
    value_enc TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email_hash TEXT NOT NULL,
    data_enc TEXT NOT NULL,                   -- AccountSecret JSON (see services/accounts.ts)
    color TEXT NOT NULL DEFAULT '#0A84FF',
    sort_order INTEGER NOT NULL DEFAULT 0,
    sync_enabled INTEGER NOT NULL DEFAULT 1,
    sync_days INTEGER NOT NULL DEFAULT 90,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_sync_at INTEGER,
    UNIQUE (user_id, email_hash)
  );

  CREATE TABLE folders (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    path_hash TEXT NOT NULL,
    data_enc TEXT NOT NULL,                   -- {path, name, delimiter}
    parent_id TEXT,
    special_use TEXT,
    depth INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    selectable INTEGER NOT NULL DEFAULT 1,
    uid_validity TEXT,
    uid_next INTEGER,
    highest_modseq TEXT,
    total_count INTEGER NOT NULL DEFAULT 0,
    unread_count INTEGER NOT NULL DEFAULT 0,
    last_synced_at INTEGER,
    UNIQUE (account_id, path_hash)
  );
  CREATE INDEX idx_folders_user ON folders(user_id, account_id);

  CREATE TABLE messages (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    folder_id TEXT NOT NULL REFERENCES folders(id) ON DELETE CASCADE,
    uid INTEGER,
    thread_id TEXT NOT NULL,
    message_id_hash TEXT,
    in_reply_to_hash TEXT,
    subject_hash TEXT,                        -- blindHash(normalized subject, 'subject')
    from_hash TEXT,                           -- blindHash(lowercase address, 'addr')
    from_domain_hash TEXT,                    -- blindHash(lowercase domain, 'domain')
    date INTEGER NOT NULL,
    size INTEGER NOT NULL DEFAULT 0,
    seen INTEGER NOT NULL DEFAULT 0,
    flagged INTEGER NOT NULL DEFAULT 0,
    answered INTEGER NOT NULL DEFAULT 0,
    is_draft INTEGER NOT NULL DEFAULT 0,
    is_outgoing INTEGER NOT NULL DEFAULT 0,
    is_followup INTEGER NOT NULL DEFAULT 0,
    is_spam INTEGER NOT NULL DEFAULT 0,
    spam_score REAL NOT NULL DEFAULT 0,
    category TEXT NOT NULL DEFAULT 'primary',
    has_attachments INTEGER NOT NULL DEFAULT 0,
    is_encrypted INTEGER NOT NULL DEFAULT 0,
    meta_enc TEXT NOT NULL,                   -- StoredMeta JSON
    body_enc TEXT,                            -- StoredBody JSON
    created_at INTEGER NOT NULL,
    UNIQUE (folder_id, uid)
  );
  CREATE INDEX idx_messages_folder_date ON messages(folder_id, date DESC);
  CREATE INDEX idx_messages_user_date ON messages(user_id, date DESC);
  CREATE INDEX idx_messages_thread ON messages(user_id, thread_id, date);
  CREATE INDEX idx_messages_msgid ON messages(user_id, message_id_hash);
  CREATE INDEX idx_messages_subject ON messages(user_id, subject_hash, date);
  CREATE INDEX idx_messages_from ON messages(user_id, from_hash, date);
  CREATE INDEX idx_messages_account ON messages(account_id, date DESC);

  CREATE TABLE message_refs (
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    ref_hash TEXT NOT NULL,
    PRIMARY KEY (message_id, ref_hash)
  );
  CREATE INDEX idx_message_refs_hash ON message_refs(user_id, ref_hash);

  CREATE TABLE search_index (
    user_id TEXT NOT NULL,
    token BLOB NOT NULL,
    message_id TEXT NOT NULL,
    PRIMARY KEY (user_id, token, message_id)
  ) WITHOUT ROWID;
  CREATE INDEX idx_search_message ON search_index(message_id);
  CREATE TRIGGER trg_messages_delete_search AFTER DELETE ON messages BEGIN
    DELETE FROM search_index WHERE message_id = OLD.id;
  END;

  CREATE TABLE attachment_cache (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    attachment_id TEXT NOT NULL,
    size INTEGER NOT NULL DEFAULT 0,
    has_blob INTEGER NOT NULL DEFAULT 0,
    text_enc TEXT,                            -- extracted text for AI
    created_at INTEGER NOT NULL,
    UNIQUE (message_id, attachment_id)
  );

  CREATE TABLE uploads (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data_enc TEXT NOT NULL,                   -- {filename, contentType, size}
    created_at INTEGER NOT NULL
  );

  CREATE TABLE contacts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    email_hash TEXT NOT NULL,
    domain_hash TEXT,
    data_enc TEXT NOT NULL,                   -- {email, name, domain, tld, notes, accountIds}
    received_count INTEGER NOT NULL DEFAULT 0,
    sent_count INTEGER NOT NULL DEFAULT 0,
    first_seen_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL,
    is_favorite INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'auto',
    UNIQUE (user_id, email_hash)
  );
  CREATE INDEX idx_contacts_domain ON contacts(user_id, domain_hash);

  CREATE TABLE signatures (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
    data_enc TEXT NOT NULL,                   -- {name, html}
    is_default_new INTEGER NOT NULL DEFAULT 0,
    is_default_reply INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE filters (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL DEFAULT 1,
    priority INTEGER NOT NULL DEFAULT 0,
    data_enc TEXT NOT NULL,                   -- {name, matchType, conditions, actions, stopProcessing}
    match_count INTEGER NOT NULL DEFAULT 0,
    last_matched_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE outbox (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    send_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    payload_enc TEXT NOT NULL,                -- SendRequest + resolved metadata
    error_enc TEXT,
    sent_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX idx_outbox_due ON outbox(status, send_at);

  CREATE TABLE drafts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    data_enc TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE ai_cache (
    user_id TEXT NOT NULL,
    cache_key TEXT NOT NULL,
    kind TEXT NOT NULL,
    value_enc TEXT NOT NULL,
    hits INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, cache_key)
  ) WITHOUT ROWID;

  CREATE TABLE ai_profiles (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope TEXT NOT NULL DEFAULT '',           -- '' = all accounts, else account id
    data_enc TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, scope)
  );

  CREATE TABLE ai_conversations (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data_enc TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE spam_models (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    data_enc TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    message_id TEXT,
    is_read INTEGER NOT NULL DEFAULT 0,
    data_enc TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_notifications_user ON notifications(user_id, created_at DESC);

  CREATE TABLE push_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint_hash TEXT NOT NULL UNIQUE,
    data_enc TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  );

  CREATE TABLE integrations (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    data_enc TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, provider)
  );

  CREATE TABLE pgp_keys (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    email_hash TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('own','contact')),
    fingerprint TEXT NOT NULL,
    data_enc TEXT NOT NULL,                   -- {email, name, publicKey, privateKey?, passphrase?, algorithm, expiresAt}
    created_at INTEGER NOT NULL,
    UNIQUE (user_id, fingerprint)
  );
  CREATE INDEX idx_pgp_email ON pgp_keys(user_id, email_hash);
  `,
  /* v2 — subject + participant conversation grouping, custom labels */ `
  -- blindHash(address, 'addr') of every From/To/Cc/Bcc address; only for subjects long enough to group on
  CREATE TABLE message_addresses (
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    addr_hash TEXT NOT NULL,
    PRIMARY KEY (message_id, addr_hash)
  ) WITHOUT ROWID;

  CREATE TABLE labels (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name_hash TEXT NOT NULL,                  -- blindHash(lowercased name, 'label')
    data_enc TEXT NOT NULL,                   -- {name, color}
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (user_id, name_hash)
  );

  -- msg_key = messages.message_id_hash, or 'id:' || messages.id when there is no Message-ID,
  -- so labels survive moves between folders and mail cache resyncs.
  CREATE TABLE message_labels (
    user_id TEXT NOT NULL,
    msg_key TEXT NOT NULL,
    label_id TEXT NOT NULL REFERENCES labels(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, msg_key, label_id)
  ) WITHOUT ROWID;
  CREATE INDEX idx_message_labels_label ON message_labels(label_id);
  `,
  /* v3 — divert (auto-forward) log, native-app push devices (Firebase Cloud Messaging) */ `
  CREATE TABLE diverts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL,
    filter_id TEXT,
    message_id TEXT,
    outbox_id TEXT,
    status TEXT NOT NULL,                     -- queued | sending | sent | failed | cancelled | skipped
    data_enc TEXT NOT NULL,                   -- {filterName, from, subject, forwardedTo, error?}
    created_at INTEGER NOT NULL,
    sent_at INTEGER
  );
  CREATE INDEX idx_diverts_user ON diverts(user_id, created_at DESC);
  CREATE INDEX idx_diverts_outbox ON diverts(outbox_id);

  CREATE TABLE push_devices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,          -- blindHash of the FCM registration token
    session_id TEXT,                          -- sessions.id that registered it; the device is dropped with the session
    data_enc TEXT NOT NULL,                   -- {token, platform, name}
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  );
  CREATE INDEX idx_push_devices_user ON push_devices(user_id);
  CREATE INDEX idx_push_devices_session ON push_devices(session_id);

  -- Device label ("AuraMail for Android", "Chrome on macOS"…) so users can review and revoke their sessions
  ALTER TABLE sessions ADD COLUMN label_enc TEXT;
  `,
  /* v4 — AuraAI memory (your notes, lessons learned from AI drafts you sent) and EmbeddingGemma vectors */ `
  CREATE TABLE ai_memory (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,                       -- 'note' | 'lesson' | 'pending' (AI draft awaiting send)
    account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE, -- NULL = every account
    data_enc TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX idx_ai_memory_user ON ai_memory(user_id, kind, created_at);

  CREATE TABLE ai_vectors (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    item_key TEXT NOT NULL,                   -- 'pair:<reply message id>' | 'mem:<ai_memory id>'
    model TEXT NOT NULL,
    vec_enc TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, item_key)
  ) WITHOUT ROWID;
  `,
  /* v5 — meetings organised from AuraMail (invitations sent by email as iCalendar REQUEST) */ `
  CREATE TABLE meetings (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    uid TEXT NOT NULL,                        -- iCalendar UID, stable across updates/cancellation
    sequence INTEGER NOT NULL DEFAULT 0,
    starts_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'confirmed', -- 'confirmed' | 'cancelled'
    data_enc TEXT NOT NULL,                   -- title, times, location, description, attendees
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX idx_meetings_user ON meetings(user_id, starts_at DESC);
  `,
  /* v6 — calendar built from invitations that arrived by email (.ics attachments) */ `
  CREATE TABLE calendar_events (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    message_id TEXT,                          -- the email it came from
    uid TEXT NOT NULL,                        -- iCalendar UID; updates and cancellations match on it
    sequence INTEGER NOT NULL DEFAULT 0,
    starts_at INTEGER NOT NULL,
    ends_at INTEGER NOT NULL,
    all_day INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'confirmed', -- 'confirmed' | 'cancelled'
    data_enc TEXT NOT NULL,                   -- title, location, description, organiser, attendees, our reply
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX idx_calendar_uid ON calendar_events(user_id, account_id, uid);
  CREATE INDEX idx_calendar_when ON calendar_events(user_id, starts_at);
  `,
  /* v7 — downloading older mail: a per-folder cursor that walks backwards to the start of the sync window */ `
  -- Everything below this UID is still to fetch. NULL until the first sync sets it.
  ALTER TABLE folders ADD COLUMN backfill_uid INTEGER;
  -- 1 once the walk has reached the start of the sync window (or the beginning of the mailbox).
  ALTER TABLE folders ADD COLUMN backfill_done INTEGER NOT NULL DEFAULT 0;
  `,
  /* v8 — two-factor authentication: passkeys, authenticator codes and recovery codes */ `
  -- A session is only a signed-in session once its second factor is done. 'pending' has a password and nothing
  -- else; 'enrolling' is a first sign-in that must set a factor up before it can go anywhere.
  ALTER TABLE sessions ADD COLUMN auth_level TEXT NOT NULL DEFAULT 'pending';
  ALTER TABLE sessions ADD COLUMN mfa_at INTEGER;
  -- Everyone signed in right now stays signed in: without this the migration is a mass logout.
  UPDATE sessions SET auth_level = 'full';

  CREATE TABLE user_mfa (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,                       -- 'passkey' | 'totp'
    -- Passkeys are looked up by credential id before the user is known, so it is hashed with the instance key
    -- rather than a user key. NULL for TOTP.
    credential_hash TEXT,
    data_enc TEXT NOT NULL,                   -- {label, publicKey, transports} or {secret}
    -- Replay protection for TOTP lives in the clear so it can be compared and swapped in one statement.
    last_step INTEGER,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER
  );
  CREATE INDEX idx_user_mfa_user ON user_mfa(user_id, kind);
  CREATE UNIQUE INDEX idx_user_mfa_credential ON user_mfa(credential_hash) WHERE credential_hash IS NOT NULL;

  -- Single-use codes for the day the phone is lost. Hashed, never recoverable, shown once.
  CREATE TABLE mfa_recovery_codes (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    used_at INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE INDEX idx_mfa_recovery_user ON mfa_recovery_codes(user_id, used_at);

  -- A WebAuthn challenge is valid once, for one session, for a short time.
  CREATE TABLE mfa_challenges (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose TEXT NOT NULL,                    -- 'register' | 'authenticate'
    challenge TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX idx_mfa_challenges_session ON mfa_challenges(session_id);

  -- Set the first time a factor is confirmed and never cleared, so clearing someone's factors cannot quietly
  -- turn 2FA off for them.
  ALTER TABLE users ADD COLUMN mfa_enforced INTEGER NOT NULL DEFAULT 0;

  -- Who did what to whom. Plaintext on purpose: an audit trail nobody can read is not an audit trail.
  CREATE TABLE auth_audit (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    actor_id TEXT,
    event TEXT NOT NULL,
    detail TEXT,
    ip TEXT,
    at INTEGER NOT NULL
  );
  CREATE INDEX idx_auth_audit_user ON auth_audit(user_id, at DESC);
  CREATE INDEX idx_auth_audit_at ON auth_audit(at DESC);
  `,
  /* v9 — suspending an account is a decision, so it records who made it, when and why */ `
  ALTER TABLE users ADD COLUMN disabled_at INTEGER;
  ALTER TABLE users ADD COLUMN disabled_by TEXT;
  ALTER TABLE users ADD COLUMN disabled_reason TEXT;
  `,
  /*
   * v10 — listing a folder's conversations reads only the index.
   *
   * Grouping a folder by thread had no index that offered the threads in order within one folder, so SQLite walked
   * every message the person owns, in thread order, and looked at each row to see whether it was in the folder.
   * The rows are wide — the encrypted meta and body live in them — so on a mailbox of 126,000 messages that was
   * two to three seconds of reading per folder switch, and twice that for all inboxes together. This index holds
   * exactly the columns those queries touch, in the order they group by: the rows are never read.
   */ `
  CREATE INDEX idx_messages_folder_thread ON messages(folder_id, user_id, thread_id, date);
  `,
  /*
   * v11 — read/unread and flag changes the mail server has not taken yet.
   *
   * They used to live only in memory. The hosted app is stopped when nobody is using it and restarted on every
   * deploy, and each time that happened before the server had been told, the next sync read the server's old
   * flags and the emails the person had marked read came back unread. Kept here until the server confirms.
   */ `
  CREATE TABLE pending_flags (
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    col TEXT NOT NULL CHECK (col IN ('seen','flagged')),
    value INTEGER NOT NULL,
    before INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (message_id, col)
  );
  CREATE INDEX idx_pending_flags_user ON pending_flags(user_id);
  `,
  /*
   * v12 — Outlook-style organising: per-conversation state (pin, snooze, ignore, flag due date and reminder),
   * To Do tasks, and the log of automatic replies (one per sender while you are away).
   */ `
  CREATE TABLE thread_state (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    thread_id TEXT NOT NULL,
    pinned_at INTEGER,
    snoozed_until INTEGER,
    ignored INTEGER NOT NULL DEFAULT 0,
    due_at INTEGER,
    reminder_at INTEGER,
    reminded INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, thread_id)
  ) WITHOUT ROWID;
  CREATE INDEX idx_thread_state_snooze ON thread_state(snoozed_until) WHERE snoozed_until IS NOT NULL;
  CREATE INDEX idx_thread_state_reminder ON thread_state(reminder_at) WHERE reminder_at IS NOT NULL AND reminded = 0;

  CREATE TABLE tasks (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data_enc TEXT NOT NULL,                   -- {title, notes, important}
    message_id TEXT,
    thread_id TEXT,
    due_at INTEGER,
    done_at INTEGER,
    reminded INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX idx_tasks_user ON tasks(user_id, done_at, due_at);

  CREATE TABLE auto_replies (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL,
    sender_hash TEXT NOT NULL,                -- blindHash(lowercased address, 'addr')
    sent_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, account_id, sender_hash)
  ) WITHOUT ROWID;
  `,
  /*
   * v13 — a private calendar subscription link (webcal://…/feed/<token>.ics) so the phone's or computer's own
   * calendar app shows AuraMail's calendar and keeps it up to date by itself. Only a hash of the token is
   * looked up; the token itself is kept encrypted so Settings can show the link again.
   */ `
  CREATE TABLE calendar_feeds (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    token_enc TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_fetched_at INTEGER
  );
  `,
  /*
   * v14 — the first automatic-appointment pass was too eager (council deadlines and Bcc'd circulars, one entry per
   * copy of an email). Clear what it added; the stricter detector re-reads recent mail on its own.
   */ `
  DELETE FROM calendar_events WHERE uid LIKE 'auramail-detected-%';
  `,
];

export function migrate() {
  const current = db.prepare<[], { user_version: number }>('PRAGMA user_version').get()!.user_version;
  for (let v = current; v < MIGRATIONS.length; v++) {
    tx(() => {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
    console.log(`[db] migrated to v${v + 1}`);
  }
}

migrate();

const dekStmt = db.prepare<[string], { wrapped_dek: string }>('SELECT wrapped_dek FROM users WHERE id = ?');
setWrappedDekLoader((userId) => dekStmt.get(userId)?.wrapped_dek);

/** Run fn inside a transaction (synchronous; nested calls use savepoints). */
export function tx<T>(fn: () => T): T {
  return db.transaction(fn);
}

/** Build `?, ?, ?` placeholders for IN clauses. */
export function placeholders(n: number): string {
  return new Array(n).fill('?').join(', ');
}
