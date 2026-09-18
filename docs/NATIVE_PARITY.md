# Native apps: web feature parity plan

Goal: the Android app (`android/`, Kotlin + Jetpack Compose) and the Mac app (`macos/`, SwiftUI, macOS 14+) do **everything**
the web app does. Nothing should require opening the web app. Both stay thin clients: every screen is loaded live from
the AuraMail server (no database, no disk cache); only the session token and server URL are persisted.

Source of truth for behaviour: the web client (`client/src/features/**`) and the API contract (`shared/types.ts`,
`server/src/routes/*.ts`). Every state-changing request needs the header `X-AuraMail: 1` and the `am_session` cookie.

## Design direction (both platforms)

The web app's look, translated natively. Light by default, readable dark text in both themes; never faint grey body copy.

- **Backdrop**: a soft animated gradient of 4 blurred colour orbs behind the whole app, driven by `settings.appearance.backdrop`
  (`aurora | ocean | sunset | forest | mono`) and dark/light mode. Web values (light): aurora = `#a5b4fc #f9a8d4 #93c5fd #c4b5fd`-ish,
  ocean `#67e8f9 #93c5fd #a5b4fc #5eead4`, sunset `#fdba74 #f9a8d4 #fcd34d #c4b5fd`; dark variants are deep versions
  (ocean `#0e7490 #1d4ed8 #4338ca #0f766e`, sunset `#c2410c #9d174d #a16207 #6d28d9`). See `client/src/styles/index.css`.
  Respect `reduceMotion` (static backdrop).
- **Glass surfaces**: panels/cards are translucent over the backdrop (light `rgba(255,255,255,0.74)`, dark `rgba(26,28,36,0.7)`),
  hairline border (`rgba(255,255,255,0.75)` light / `rgba(255,255,255,0.09)` dark), soft layered shadow. Intensity follows
  `settings.appearance.glass` (`subtle | standard | strong`). Mac: use real materials (`.regularMaterial`, `NSVisualEffectView`).
- **Tokens**: bg `#e9edf4` / `#07080c`; text `#0f1115` / `#f3f5f9`; secondary text must stay ≥ 4.5:1 contrast
  (`#3a3f4b` light / `#c4c8d2` dark). Accent from `settings.appearance.accent` (11 colours: blue `#0a6cff`, indigo, violet, pink,
  rose, orange, amber, emerald, teal, cyan, graphite). Fill `rgba(15,23,42,0.045)`, separator `rgba(15,23,42,0.1)`.
- **Density & type**: `density` (comfortable/compact) changes row padding; `fontSize` (small/medium/large) scales text.
- **Email bodies**: `emailBodyTheme` `paper` (always white sheet, dark text) or `adaptive` (re-coloured in dark mode).
- Rounded corners 14–22, generous spacing, SF Symbols / Material Symbols, subtle spring motion. Avoid stock "default
  Material/AppKit form" looks — every screen should feel designed.

## Feature checklist

### Phase 1: design system, app shell, account & all settings
- Glass design system + animated backdrop, applied everywhere (login, lists, panels, sheets, settings).
- App shell with room for every area: Mail, Ask AI, Dashboard, Contacts, Notifications, Status, Settings.
  (Android: navigation drawer/rail + top-level destinations; Mac: sidebar sections + Settings window.)
- First-run **setup** (`POST /auth/setup`) when `setupRequired` is true.
- **Profile**: name (`PATCH /auth/profile`), change password (`POST /auth/change-password`).
- **Accounts**: list, add via wizard with provider presets (`GET /accounts/presets`) incl. app-password hints, test connection
  (`POST /accounts/test`), edit (display name, colour, sync on/off, sync days, save-to-sent mode, IMAP/SMTP), delete, sync now
  (`POST /accounts/:id/sync`), reorder (`sortOrder`); per-account folder tree management (create/rename/move/delete folders:
  `POST/PATCH/DELETE /folders`).
- **Appearance**: mode, accent, backdrop, glass, density, font size, reduce motion, email body theme.
- **Reading**: mark-as-read on open + delay, conversation view, follow-up tags, block remote images, open mode.
- **Sending**: undo-send seconds, default account, default reply/replyAll, encrypt by default.
- **Notifications** settings: enabled, push, sound, inbox only, preview, calendar suggestions.
- **AI**: provider (local / ollama / openai_compatible) + URLs/models/API key, tone, learn from sent, smart suggestions,
  writing assist, cache responses, include attachments; status (`GET /ai/status`, models list), clear cache (`POST /ai/cache/clear`).
- **Spam**: enabled, sensitivity, move to junk.
- **Sync**: initial days, poll minutes.
- **Filters**: list, builder (conditions all/any, fields/operators, actions incl. move-to-folder, categorize…), enable/disable,
  reorder (`POST /filters/reorder`), test (`POST /filters/test`), run on existing mail (`POST /filters/:id/run`), delete.
- **Signatures**: CRUD, per account or all, default for new / reply, raw HTML editing with live preview.
- **Security (OpenPGP)**: list keys, generate, import (armored), export public key, delete.
- **Integrations**: Google / Microsoft connect & disconnect via an **in-app browser** that carries the session cookie to
  `GET /integrations/{provider}/connect` and closes when redirected to `/mail?integration=…&status=…`; admin OAuth client
  config (`GET/PUT/DELETE /integrations/{provider}/config`, show redirect URI); Dropbox token connect/disconnect.
- **Users** (admin only): list, create, edit (name/email/role/password/disabled), delete.
- **Data**: flush (`POST /data/flush` with scope + `confirm: "FLUSH"`), sign out.
- Labels management (create, rename, recolour, reorder, delete) and sidebar **favorites** (`settings.sidebar.favorites`).
- **Dashboard** (moved up from Phase 3 at the user's request — must be visible now): see Phase 3 spec below.

### Phase 2: mail, compose & AI in mail
- Categories (primary/work/…) filter, unread-only, multi-select with bulk actions, all message actions incl. categorize,
  move, labels, spam/not spam, delete forever in Trash/Junk, keyboard shortcuts on Mac.
- Unified + per-account mailboxes, favourites section, label views, drafts from server (`/drafts` CRUD, autosave while
  composing, "continue editing" server drafts via `replacesMessageId`), outbox (`GET /send/outbox`, retry failed, cancel).
- Thread view: conversation incl. sent replies, follow-up tags, quoted-text collapse, PGP state, attachment preview
  (image/pdf/html/text/table) and save to cloud (`POST /cloud/save-attachment`), **AI summary + key points + action items**
  (`POST /ai/summarize`), **smart reply suggestions** (`POST /ai/suggestions`), **calendar event detection**
  (`POST /ai/extract-event`) → create event (`POST /calendar/events`, fall back to `templateUrl`) or download `.ics`.
- Composer: rich text (bold/italic/underline/lists/links/quote/clear), recipient chips with autocomplete
  (`GET /contacts/autocomplete`), cc/bcc, from-account, signature picker, attachments (local + **cloud** via `GET /cloud/files`
  + `POST /cloud/attach`), encrypt/sign toggles, undo send, **AI panel**: draft (`POST /ai/draft` with tone/length/instruction/
  attachments), rewrite (`POST /ai/rewrite`: improve/shorten/expand/formal/friendly/fix_grammar/continue), writing check
  (`POST /ai/writing-check` suggestions you can apply).
- System notifications for new mail while the app runs (respect notification settings).
- **Divert (auto-forward)**: filters get a "Forward to…" action (`{ type: 'forward', to: 'someone@example.com' }`, max 5
  per filter). Every matching *new* inbox arrival is forwarded from the account it arrived in, immediately (no undo window),
  and recorded in the **divert log**: `GET /api/filters/diverts?limit=` → `DivertLogEntry[]` (status queued/sending/sent/
  failed/cancelled/skipped, error, forwardedTo, filterName, from, subject, threadId to open the original), `DELETE
  /api/filters/diverts` clears it. Show the log in the app (e.g. Settings → Filters → Divert log, and from the filter).
  "Run on existing mail" never diverts. Loop-protected server-side.
- **Android push (Firebase Cloud Messaging)**: the server sends data-only pings (`{type: 'mail'|'send_failed'|'test',
  notificationId, threadId, count}`) — no mail content goes through Google. On receipt the app fetches
  `GET /api/notifications` over its own session and posts the notification itself. Register the FCM token with
  `POST /api/push/fcm/register {token, platform:'android', name}`, unregister on sign-out (`/api/push/fcm/unregister`),
  `GET /api/push/fcm/status` (configured, devices; admins also get projectId/source), `POST /api/push/fcm/test`.
  Admins upload the Firebase service-account JSON from the app: `PUT /api/push/fcm/config {serviceAccountJson}`, `DELETE`.
  The Firebase client config (`google-services.json`) is needed at build time.
- **Distinct, recordable push sound (Android)**: push alerts use their own notification channel with a custom sound,
  different from other AuraMail notifications. In Settings → Notifications the user can **record** a sound with the
  microphone (a few seconds, preview/re-record/reset to default); it becomes the push channel's sound.

### Phase 3: other areas
- **Ask AI**: conversations list, new question, answers (markdown) with source-email references that open the thread,
  delete conversations (`/ai/ask`, `/ai/conversations`).
- **Dashboard**: week picker, totals vs previous week, received/sent by day chart, top senders table, sender×day heatmap,
  by account/category/domain breakdowns, filters (account, category, sender, domain) — `GET /dashboard/overview`.
- **Contacts**: list with search, domain & TLD facets, favourites, detail (stats, notes, edit, delete), add contact, compose to.
- **Notifications centre**: list, mark read, read all, clear (`/notifications`), calendar suggestions actionable.
- **Status**: per-account IMAP/SMTP state, latency, errors, sync progress (live via SSE `status:updated`), check now.
- **Advanced search**: scope (all/account/folder), from, has attachment, unread, date range, category, operators.

## Test environment

A throwaway AuraMail server runs at `http://127.0.0.1:4190` (Android emulator: `http://10.0.2.2:4190`), data in the session
scratchpad, with a sandbox mailbox. Sign in as `admin@aura.test` / `Correct-Horse-Battery-92!`. The built-in AI provider
works offline. Do not touch the production server.
