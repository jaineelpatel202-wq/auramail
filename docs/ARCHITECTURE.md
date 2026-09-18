# AuraMail — Architecture & Team Contract

AuraMail is a self-hosted, multi-user, AI-assisted unified inbox for any IMAP/SMTP account.
This document is the **contract** every contributor builds against. Read it fully before writing code.

## 1. Stack

| Layer | Choice |
|---|---|
| Server | Node 22, TypeScript run by `tsx` (no build step), Express 5, built-in `node:sqlite` (WAL), zod 4 |
| Mail | `imapflow` (IMAP + IDLE), `nodemailer` (SMTP + MIME building via `nodemailer/lib/mail-composer`), `mailparser` (`simpleParser`) |
| AI (local only) | Built-in heuristic engine (always available) + in-process **Gemma** (llama.cpp in a child process, `services/ai/runtime`) + optional Ollama (`http://127.0.0.1:11434`) or any OpenAI-compatible **local** endpoint (LM Studio). No cloud AI. Responses cached encrypted in `ai_cache`. **AuraAI** (`services/ai/aura`): encrypted notes/lessons in `ai_memory`, EmbeddingGemma vectors in `ai_vectors`. |
| Docs/attachments | `pdf-parse` v2 (`import { PDFParse } from 'pdf-parse'`), `mammoth` (docx→html/text), `exceljs` (xlsx), `chrono-node` (dates), `html-to-text`, `sanitize-html` |
| Security | `openpgp` v6 (E2E), `web-push` (VAPID) |
| Client | React 19, Vite 8, Tailwind CSS 4 (CSS-first, tokens in `client/src/styles/index.css`), react-router 8 (`import … from 'react-router'`), @tanstack/react-query 5, zustand 5, `motion` (`import { motion, AnimatePresence } from 'motion/react'`), lucide-react, recharts 3, dompurify, date-fns 4, three (login scene), sonner (toasts) |
| Types | `shared/types.ts` — imported as `@shared/types` from both sides. **All API payloads and realtime events are defined there.** |

TypeScript is **v7** (`tsc` native). zod is **v4** (`z.email()`, `z.url()`, `error.issues`). Express is **v5** (path wildcards are `/{*splat}`, async errors propagate automatically).

## 2. Running locally

```bash
npm run dev:mail -w server   # local IMAP/SMTP sandbox (see §9)
npm run dev                  # API on :4100 + Vite on :5173 (proxy /api → :4100)
```

Use a throwaway data dir when experimenting: `AURAMAIL_DATA_DIR=/tmp/xyz PORT=4199 npx tsx src/index.ts` (from `server/`).
Typecheck: `npx tsc --noEmit -p server` and `npx tsc --noEmit -p client`.

## 3. Security model (non-negotiable)

- **Key hierarchy** (`server/src/crypto/keys.ts`): master key (`data/master.key` or `AURAMAIL_MASTER_KEY`) wraps a random per-user DEK. From the DEK: `encKey` (AES-256-GCM) and `searchKey` (HMAC).
- **Every column ending in `_enc` is ciphertext.** Use `encryptJson/decryptJson/tryDecryptJson(userId, …)` from `crypto/cipher.ts`. Payloads > 512 bytes are deflated before encryption automatically.
- Plaintext columns are restricted to ids, FKs, timestamps, counters, booleans, enums, and keyed hashes (`blindHash(userId, value, purpose)`).
- Files (attachment cache, uploads) go through `crypto/blobs.ts` (`writeBlob/readBlob`) — encrypted on disk.
- **Search** uses a blind index: `searchToken(userId, token)` → 12-byte HMAC stored in `search_index`. Never store plaintext words.
- Users are isolated: **every query must filter by `user_id`**. Never trust ids from the client without checking ownership.
- Auth: session cookie `am_session` (httpOnly, SameSite=Lax). Mutating requests must send header `X-AuraMail: 1` (client `lib/api.ts` does this). `req.user` is set by `loadSession`; use `uid(req)` in handlers.
- Account passwords never leave the server. `services/accounts.ts` → `getAccountWithSecret()` is server-only.
- HTML from emails is sanitized server-side (`sanitize-html`) **and** client-side (DOMPurify) and rendered in a sandboxed iframe (no `allow-scripts`).
- **Outbound connections to user-supplied hosts** go through `lib/netguard.ts`: production refuses private/loopback/link-local/metadata addresses and connects to the vetted IP (`pinEndpoint`, TLS verified against the original name). AI endpoints (`ai/providers/net.ts`) are private-only and admin-configured; push endpoints must belong to a browser push service.
- **Credentials**: changing a saved account's server, port, TLS mode or username requires the password again (`mergeEndpoint`). Login attempts are counted before hashing (`auth/throttle.ts`), unknown emails verify against a dummy hash, and new passwords are checked against Have I Been Pwned (k-anonymity, fails open).
- **Revocation**: password change / disable closes the user's SSE streams and deletes push subscriptions (browsers with a valid session re-register).
- **Headers** (`lib/securityHeaders.ts`): CSP in production (inline theme script allowed by hash), HSTS over https, Permissions-Policy, nosniff, SAMEORIGIN framing.

## 4. Server layout & ownership

```
server/src/
  index.ts                 LEAD   bootstrap; calls start*() of each service
  config.ts, db/index.ts   LEAD   config, schema (migrations array — add a NEW entry to change schema; never edit v1)
  crypto/*, auth/*         LEAD
  lib/http.ts              LEAD   route(), parse(zodSchema, value), HttpError, qBool/qInt
  lib/bus.ts               LEAD   typed in-process event bus (see §6)
  lib/ids.ts               LEAD   newId()
  realtime/hub.ts          LEAD   SSE: publish(userId, RealtimeEvent)
  services/users.ts        LEAD
  services/settings.ts     LEAD   getSettings(userId) / updateSettings(userId, patch)
  services/accounts.ts     LEAD   account CRUD + decrypted secrets + PROVIDER_PRESETS
  services/store.ts        LEAD   folder/message rows ⇄ domain objects, insertMessage(), resolveThread(), getThreadDetail()
  routes/index.ts          LEAD   fixed mount table (don't edit)
  routes/auth.ts, settings.ts LEAD

  services/mail/*          A  mail engine: IMAP pool, folder sync, message ingest, IDLE, polling, flags/moves, live status
  routes/accounts.ts folders.ts messages.ts threads.ts status.ts   A

  services/outbound/*      B  SMTP send, MIME, undo-send outbox worker, append to Sent
  services/rules/*         B  automated filters engine, spam classifier (naive Bayes + heuristics), categorizer
  services/contacts/*      B  contact book
  services/pgp/*           B  OpenPGP keys, encrypt/sign outgoing, decrypt/verify incoming
  routes/send.ts uploads.ts drafts.ts signatures.ts filters.ts contacts.ts security.ts   B

  services/ai/*            C  providers (local/gemma/ollama/openai-compatible), cache, drafting, suggestions, style learning, writing check, summaries, Ask-AI RAG, calendar event extraction
  services/ai/runtime/*    C  private model host: pinned model manifest + downloader, child-process worker (Gemma via node-llama-cpp, EmbeddingGemma via transformers.js)
  services/ai/aura/*       C  AuraAI: notes, lessons (AI drafts you sent), semantic vectors, per-request context for drafts/suggestions/Ask AI
  services/search/*        C  blind index maintenance + query engine
  services/attachments/*   C  text extraction + previews (pdf/docx/xlsx/csv/text/images)
  routes/search.ts ai.ts attachments.ts   C

  services/notifications/* D  notifications table, SSE fan-out, Web Push (VAPID)
  services/integrations/*  D  Google (Calendar + Drive) OAuth, Microsoft (Outlook calendar + OneDrive) OAuth, Dropbox token, ICS
  routes/users.ts dashboard.ts notifications.ts push.ts integrations.ts calendar.ts cloud.ts data.ts   D
  client/public/sw.js      D  service worker (push display, notification actions)
```

**Rules for agents:** only edit files you own. Service stubs already exist with the exported names/signatures other owners depend on — **keep those exports and signatures**, add whatever else you need in new files inside your folders. If you truly need a change in a LEAD file or someone else's file, don't make it — describe it in your final report. Do **not** install npm packages (everything needed is installed; ask in your report if something is missing).

### Cross-module service API (already stubbed — implement, don't rename)

| Module | Export | Used by |
|---|---|---|
| `services/mail/engine.ts` (A) | `startMailEngine()`, `stopMailEngine()`, `withImap(userId, accountId, fn)`, `requestSync(userId, accountId, {folderId?})`, `getAccountStatuses(userId)`, `testConnection({imap, smtp})` | B (withImap, testConnection), D (statuses), routes |
| `services/mail/operations.ts` (A) | `applyMessageAction(userId, MessageActionRequest)`, `fetchMessageSource(userId, messageId)`, `getAttachmentContent(userId, messageId, attachmentId)`, `appendAndStore(userId, accountId, special, raw, {seen, isOutgoing, skipServerAppend?})` | B (appendAndStore after send, filters re-run), C (attachments) |
| `services/rules/index.ts` (B) | `classifyIncoming(IncomingMail)` → `Classification`, `trainSpam(userId, messageIds, isSpam)` | A (during ingest; on spam/not_spam action) |
| `services/ai/index.ts` (C) | `startAI()`, `extractCalendarEvent(userId, messageId)` | D (notifications "Add to calendar") |
| `services/search/index.ts` (C) | `startSearch()` | index.ts |
| `services/contacts/index.ts` (B) | `startContacts()` | index.ts |
| `services/outbound/index.ts` (B) | `startOutbound()` | index.ts |
| `services/notifications/index.ts` (D) | `startNotifications()` | index.ts |

## 5. REST API

All routes are under `/api`, JSON in/out, require a session unless noted. List endpoints without pagination return **bare arrays**. Errors: `{ error: string, details? }` with proper status.

### Auth & settings (LEAD — done)
| Method | Path | Body → Response |
|---|---|---|
| GET | `/auth/state` (public) | → `AuthState` |
| POST | `/auth/setup` (public, first run only) | `SetupRequest` → `{ user }` |
| POST | `/auth/login` (public) | `LoginRequest` → `{ user }` |
| POST | `/auth/logout` | → `{ ok }` |
| GET | `/auth/me` | → `{ user }` |
| PATCH | `/auth/profile` | `{ name }` → `{ user }` |
| POST | `/auth/change-password` | `ChangePasswordRequest` → `{ ok }` |
| GET | `/settings` | → `UserSettings` |
| PUT | `/settings` | `DeepPartial<UserSettings>` → `UserSettings` (also emits `settings:updated`) |
| GET | `/events` | SSE stream of `RealtimeEvent` (`data:` lines, default `message` event) |

### Agent A — accounts, folders, messages, threads, status
| Method | Path | Body/query → Response |
|---|---|---|
| GET | `/accounts` | → `Account[]` |
| GET | `/accounts/presets` | → `ProviderPreset[]` (from `PROVIDER_PRESETS`) |
| POST | `/accounts/test` | `{ imap: ServerEndpointInput(password required), smtp: … }` or `{ accountId, imap?, smtp? }` (fills stored passwords) → `ConnectionTestResult` |
| POST | `/accounts` | `AccountInput` → `Account` (201) — starts sync; emit `accounts:updated` |
| PATCH | `/accounts/:id` | `AccountPatch` → `Account` — reconnects if servers/credentials changed |
| DELETE | `/accounts/:id` | → `{ ok }` — disconnects, cascades data |
| POST | `/accounts/:id/sync` | → `{ ok }` |
| GET | `/folders` | `?accountId=` optional → `Folder[]` (all accounts, ordered: inbox, drafts, sent, archive, junk, trash, then others alphabetically, children after parents) |
| POST | `/folders` | `{ accountId, name, parentId? }` → `Folder` (IMAP CREATE) |
| PATCH | `/folders/:id` | `{ name }` → `Folder` (IMAP RENAME) |
| DELETE | `/folders/:id` | → `{ ok }` (IMAP DELETE; refuse special-use folders) |
| GET | `/messages` | `MessageListQuery` as query string → `Paginated<ThreadSummary>` (threaded=true, default) or `Paginated<MessageSummary>`; cursor = opaque string |
| GET | `/messages/:id` | → `MessageDetail`. **Never** changes flags. If body not yet stored, fetch from IMAP on demand. |
| POST | `/messages/actions` | `MessageActionRequest` → `{ affected }` |
| GET | `/threads/:threadId` | → `ThreadDetail` (all folders incl. Sent; oldest first) |
| GET | `/labels` | → `Label[]` (ordered, with unread counts; Trash/Junk excluded) |
| POST | `/labels` | `LabelInput` → `Label` (409 on a duplicate name, case-insensitive) |
| PATCH | `/labels/:id` | `LabelPatch` → `Label` (rename, recolour, reorder) |
| DELETE | `/labels/:id` | → `{ ok }` — removes the label from every email; emails stay |
| GET | `/status` | → `AccountStatus[]` |
| POST | `/status/:accountId/check` | → `AccountStatus` (re-probe IMAP + SMTP now) |

Unified mailboxes (`view=unified&mailbox=…`): inbox/sent/drafts/junk/archive/trash map to each account's special-use folder; `flagged` = flagged=1 across non-trash/junk folders; `unread` = seen=0 in inboxes; `all` = everything except trash/junk.
Thread list rows group by `thread_id` among messages **in the requested scope**, but `messageCount`, `hasOutgoing`, `participants` consider the whole thread (so replies sitting in Sent are counted and tagged).

Conversation grouping (`store.resolveThread`), in order: In-Reply-To/References → reply-prefixed subject within 60 days → **same normalized subject + a shared participant** (From/To/Cc/Bcc, stored as keyed hashes in `message_addresses`) within 60 days. The user's own addresses (linked accounts and any address they send from) never count as shared, and bounces/auto-replies never group by subject. **Conversations never span linked accounts**: every step only matches mail in the account the message was delivered to, so one email sent to two of the user's addresses gives two conversations (lookups use `+account_id` so SQLite keeps the Message-ID/subject indexes). `services/mail/grouping.ts` regroups mail stored before this rule once, in the background after startup, and splits conversations that older builds mixed across accounts (the account with the oldest email keeps the id).

Custom labels (`view=label&labelId=…`, actions `label`/`unlabel` with `labelId`) are AuraMail-only and never synced to IMAP. `message_labels` keys emails by `COALESCE(message_id_hash, 'id:' || id)`, so labels survive moves and resyncs; emails that join a labelled conversation inherit its labels. Summaries carry `labelIds`.

### Agent B — sending, drafts, signatures, filters, contacts, security
| Method | Path | Body/query → Response |
|---|---|---|
| POST | `/send` | `SendRequest` → `SendResponse` (202). Held for `settings.sending.undoSendSeconds`, then sent by the outbox worker. 400 "No public key for x" when `encrypt` and a recipient lacks a key. |
| POST | `/send/:outboxId/cancel` | → `CancelSendResponse` (ok=false with reason if already sending/sent) |
| POST | `/send/:outboxId/retry` | → `OutboxItem` (re-queues a failed send) |
| GET | `/send/outbox` | → `OutboxItem[]` (queued/sending/failed, last 24h sent) |
| POST | `/uploads` | multipart field `file` (≤25 MB) → `UploadedFile` |
| DELETE | `/uploads/:id` | → `{ ok }` |
| GET/POST | `/drafts` | → `Draft[]` / `{ accountId, request }` → `Draft` |
| PUT/DELETE | `/drafts/:id` | `{ accountId, request }` → `Draft` / `{ ok }` |
| GET | `/signatures` | → `Signature[]` |
| POST | `/signatures` | `SignatureInput` → `Signature` |
| PATCH | `/signatures/:id` | `Partial<SignatureInput>` → `Signature` (setting a default clears other defaults for the same account scope) |
| DELETE | `/signatures/:id` | → `{ ok }` |
| GET | `/filters` | → `MailFilter[]` (priority order) |
| POST | `/filters` | `FilterInput` → `MailFilter` |
| PATCH | `/filters/:id` | `Partial<FilterInput>` → `MailFilter` |
| DELETE | `/filters/:id` | → `{ ok }` |
| POST | `/filters/reorder` | `{ ids: string[] }` → `MailFilter[]` |
| POST | `/filters/test` | `{ accountId?, matchType, conditions }` → `{ matched: number, sample: MessageSummary[] }` (last 500 messages) |
| POST | `/filters/:id/run` | `{ folderId? }` → `{ matched, affected }` (apply to existing mail) |
| GET | `/contacts` | `?q=&domain=&tld=&accountId=&favorite=&sort=recent|name|frequency&limit=&offset=` → `ContactsResponse` |
| GET | `/contacts/autocomplete` | `?q=` → `Contact[]` (≤8) |
| POST | `/contacts` | `{ email, name?, notes? }` → `Contact` |
| PATCH | `/contacts/:id` | `{ name?, notes?, isFavorite? }` → `Contact` |
| DELETE | `/contacts/:id` | → `{ ok }` |
| GET | `/security/keys` | → `PgpKey[]` |
| POST | `/security/keys/generate` | `{ name, email, accountId?, passphrase? }` → `PgpKey` |
| POST | `/security/keys/import` | `{ armored, passphrase?, accountId? }` → `PgpKey` |
| GET | `/security/keys/:id/public` | → `text/plain` armored public key |
| DELETE | `/security/keys/:id` | → `{ ok }` |

### Agent C — search, AI, attachments
| Method | Path | Body/query → Response |
|---|---|---|
| GET | `/search` | `SearchQuery` as query string → `SearchResponse`. Scope `all` = every account; `account` needs accountId; `folder` needs folderId. Supports inline operators in `q`: `from:`, `to:`, `subject:`, `has:attachment`, `is:unread`, `is:flagged`, `in:<mailbox>`, `before:YYYY-MM-DD`, `after:YYYY-MM-DD`, quoted phrases. |
| GET | `/ai/status` | → `AIStatus` |
| POST | `/ai/draft` | `AIDraftRequest` → `AIDraftResponse` |
| POST | `/ai/suggestions` | `{ messageId }` → `AISuggestionsResponse` (learned-from-sent + quick replies) |
| POST | `/ai/rewrite` | `AIRewriteRequest` → `AIRewriteResponse` |
| POST | `/ai/writing-check` | `{ text }` → `WritingSuggestion[]` |
| POST | `/ai/summarize` | `{ messageId? , threadId? }` → `AISummary` |
| POST | `/ai/ask` | `AskRequest` → `AskResponse` |
| GET | `/ai/conversations` | → `AskConversation[]` (without messages bodies trimmed is fine) |
| GET | `/ai/conversations/:id` | → `AskConversation` |
| DELETE | `/ai/conversations/:id` | → `{ ok }` |
| POST | `/ai/extract-event` | `{ messageId }` → `{ event: CalendarEventDraft \| null }` |
| POST | `/ai/cache/clear` | → `{ ok, removed }` |
| GET | `/attachments/:messageId/:attachmentId` | `?disposition=inline|attachment` → binary with correct Content-Type (PDFs/images inline-able; HTML/SVG always forced to download) |
| GET | `/attachments/:messageId/:attachmentId/preview` | → `AttachmentPreview` |
| GET | `/uploads/:id/preview` — **not needed**; composer previews local files client-side |

### Agent D — users, dashboard, notifications, push, integrations, data
| Method | Path | Body/query → Response |
|---|---|---|
| GET | `/users` (admin) | → `User[]` |
| POST | `/users` (admin) | `UserInput` → `User` |
| PATCH | `/users/:id` (admin) | `UserPatch` → `User` (can't demote/disable/delete the last admin or yourself) |
| DELETE | `/users/:id` (admin) | → `{ ok }` |
| GET | `/dashboard/overview` | see `DashboardOverview` doc comment → `DashboardOverview` |
| GET | `/notifications` | `?unreadOnly=` → `AppNotification[]` (latest 100) |
| POST | `/notifications/:id/read` | → `{ ok }` |
| POST | `/notifications/read-all` | → `{ ok }` |
| DELETE | `/notifications` | → `{ ok }` (clear all) |
| GET | `/push/public-key` | → `{ publicKey }` |
| POST | `/push/subscribe` | `{ subscription: PushSubscriptionJSON }` → `{ ok }` |
| POST | `/push/unsubscribe` | `{ endpoint }` → `{ ok }` |
| POST | `/push/test` | → `{ ok, sent }` |
| GET | `/integrations` | → `IntegrationsState` |
| PUT | `/integrations/google/config` (admin) | `{ clientId, clientSecret }` → `{ ok }` (instance-level, stored in `app_config`, encrypted) |
| GET | `/integrations/google/connect` | → 302 to Google consent (scopes: calendar.events, drive.file, openid email) |
| GET | `/integrations/google/callback` | OAuth redirect target → 302 back to `/mail?integration=google` |
| DELETE | `/integrations/google` | → `{ ok }` |
| PUT/GET/DELETE | `/integrations/microsoft/...` | same pattern (Calendars.ReadWrite, Files.ReadWrite, offline_access) |
| PUT | `/integrations/dropbox` | `{ accessToken }` → `{ ok }` ; DELETE to disconnect |
| POST | `/calendar/events` | `{ provider: 'google'|'microsoft'|'link', event: CalendarEventDraft }` → `CreateCalendarEventResponse` (always returns `templateUrl`; creates directly when connected) |
| POST | `/calendar/ics` | `{ event }` → `text/calendar` download |
| GET | `/cloud/files` | `?provider=google_drive|dropbox|onedrive&q=` → `CloudFile[]` |
| POST | `/cloud/save-attachment` | `{ provider, messageId, attachmentId }` → `{ ok, url? }` |
| POST | `/cloud/attach` | `{ provider, fileId }` → `UploadedFile` (downloads into uploads so it can be attached) |
| POST | `/data/flush` | `FlushRequest` → `{ ok }` |

## 6. Events

### In-process bus (`lib/bus.ts`)
- `message:stored` — A emits after inserting any message row (sync, append after send). B (contacts) and C (search index) subscribe.
- `mail:arrived` — A emits per folder batch of **new** mail after filters/spam ran (only non-spam, not suppressed). D subscribes → notifications + push.
- `message:sent` / `send:failed` — B emits. D subscribes to `send:failed`.
- `account:created|updated|removed` — LEAD's accounts service emits. A subscribes (connect/reconnect/disconnect).
- `user:deleted`, `data:flushed` — cleanup hooks.

### Realtime to browser (`publish(userId, RealtimeEvent)`)
| Event | Publisher | Client reaction (global handler in `client/src/lib/realtime.ts` already invalidates caches) |
|---|---|---|
| `mail:new` | A | toast/notification (F) |
| `mail:updated` | A, B | refresh lists |
| `folders:updated`, `accounts:updated` | A | refresh sidebar |
| `status:updated`, `sync:progress` | A | status page live |
| `outbox:updated` | B | undo-send toast state (E2) |
| `notification:new` | D | bell badge, browser notification (F) |
| `settings:updated` | LEAD | theme re-applied |
| `labels:updated` | labels | refresh label list / counts |

## 7. Client layout & ownership

```
client/src/
  styles/index.css              LEAD  tokens (see §8)
  lib/api.ts                    LEAD  api/get/post/put/patch/del, uploadFile, attachmentUrl, errorMessage
  lib/queryKeys.ts              LEAD  qk.* — use these keys
  lib/hooks.ts                  LEAD  useAuth, useCurrentUser, useSettings, useUpdateSettings, useAccounts, useFolders, useDebounced, useTilt, useLocalStorage
  lib/realtime.ts               LEAD  connectRealtime, useRealtimeEvent(type, handler), useRealtimeConnected
  lib/stores.ts                 LEAD  useSettingsModal (openSettings(section, params)), useComposer (openComposer(ComposerInit)), useMailContext
  lib/theme.ts, lib/utils.ts    LEAD  applyAppearance; cn, formatListDate, formatFullDate, timeAgo, formatBytes, displayName, initials, avatarGradient, parseAddressList, CATEGORY_META
  components/ui/*               LEAD  Button, IconButton, Input, Textarea, Select, Field, Switch, Checkbox, SegmentedControl, Badge, Avatar, Spinner, Kbd, Divider, Skeleton, EmptyState, GlassPanel, SectionHeader, Modal, ConfirmProvider/useConfirm, Popover, MenuItem, MenuLabel, MenuSeparator
  components/layout/*           LEAD  AppShell (NavRail + TopBar + Outlet + ComposerHost + AdminSettingsModal + NotificationsBridge)
  features/auth/*               LEAD  login/setup + 3D scene
  App.tsx, main.tsx             LEAD  routes: /mail/*, /search, /dashboard, /contacts, /ask, /status

  features/mail/*               E1  MailPage (folder pane per account + message list + reading pane/thread view), email HTML renderer, attachment preview
  features/search/*             E1  GlobalSearchBar (in TopBar), SearchPage
  features/compose/*            E2  ComposerHost + composer windows, rich editor, HTML insert, signatures, AI drafting, writing suggestions, attachments, undo-send
  features/dashboard/*          F   DashboardPage
  features/contacts/*           F   ContactsPage
  features/ask/*                F   AskPage
  features/status/*             F   StatusPage
  features/notifications/*      F   NotificationBell (TopBar), NotificationsBridge (browser notifications, push subscription, toasts, calendar add)
  features/settings/*           G   AdminSettingsModal (all settings incl. linked accounts + folder structure, signatures, filters, theme, users…)
```

Mail routes (E1 owns parsing):
- `/mail` → redirect `/mail/unified/inbox`
- `/mail/unified/:mailbox` · `/mail/account/:accountId/:mailbox` · `/mail/folder/:folderId` · `/mail/label/:labelId`
- Favourites (side panel) live in `UserSettings.sidebar.favorites`; `UserSettings.reading.openMode` = `split` (reading pane) or `fullscreen` (list hidden while reading, with a conversation side panel).
- `?thread=<threadId>` selects a conversation; `?message=<id>` scrolls to a message within it.

## 8. Design system — "Liquid glass", light by default

The user explicitly asked for: **light theme by default**, Apple-like **glass** look, **dark, clearly readable fonts** in both themes, generous **spacing**, subtle **3D/animated** feel, and an **intuitive, minimal** UI.

- Surfaces: `glass` (panels), `glass-strong` (modals, popovers, composer), `glass-soft` (chips, secondary). Panels are `rounded-[var(--radius-xl)]`. Gaps between panes use `pane-gap`.
- Text: **only** `text-fg` (primary), `text-fg-2` (secondary), `text-fg-3` (tertiary, timestamps/hints). **Never** dim text with opacity, `text-gray-*`, or `text-slate-*`. Unread = `font-semibold text-fg`; read = `font-normal text-fg` subject + `text-fg-2` snippet.
- Fills: `bg-fill`, `hover:bg-fill-hover`, `bg-fill-active`, borders `border-separator` / `border-input-border`.
- Accent: `bg-accent text-on-accent`, soft `bg-accent-soft text-accent-text`. Status colors: `text-success|warning|danger|info`.
- Row spacing uses `row-py`; min list row height ~72px comfortable. Reading pane content max-width ~760px, padding ≥ 24px.
- Motion: `motion/react` springs (stiffness ~400, damping ~34), list items fade/slide 6–10px, layout animations for selection. 3D: `useTilt()` + class `tilt` on hero cards; modals enter with slight `rotateX`. Respect `html.reduce-motion`.
- Icons: lucide-react, 16–20px, `strokeWidth` 1.9 default.
- Email bodies: rendered in sandboxed iframe on a **white "paper" sheet** (`bg-paper text-paper-fg`) in both themes when `appearance.emailBodyTheme === 'paper'` (default) — guarantees readability in dark mode. `adaptive` re-colors text for dark.
- Every screen must look right in light AND dark. Check both.

## 9. Local mail sandbox

`npm run dev:mail -w server` starts two in-memory mailboxes (state resets on restart):

| Mailbox | IMAP | SMTP | Notes |
|---|---|---|---|
| `alex@aura.test` | 127.0.0.1:1143 | 127.0.0.1:2525 | INBOX (8 msgs incl. a thread + csv/txt attachments + spam + flight), Sent (2, one is part of the INBOX thread), Drafts, Trash, Junk, Archive, `Clients/Acme`, `Clients/Globex` (Clients is \Noselect), `Projects/2026` |
| `sam@aura.test` | 127.0.0.1:1144 | 127.0.0.1:2526 | Gmail-style `[Gmail]/All Mail|Drafts|Sent Mail|Spam|Starred|Trash`, `Receipts` |

Credentials: username = address, password `testpass`, `secure: false` for both IMAP and SMTP. Mail sent to either address is delivered locally (IDLE fires). Inject random mail: `curl -X POST 'http://127.0.0.1:2580/inject?to=alex'`.
The sandbox is hoodiecrow: supports IDLE, MOVE, UIDPLUS, SPECIAL-USE, CONDSTORE (partial). Real servers are richer — code defensively (feature-detect capabilities, fall back to COPY+EXPUNGE, polling when no IDLE).
