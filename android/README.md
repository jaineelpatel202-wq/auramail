# AuraMail for Android

Native Android client (Kotlin + Jetpack Compose) for your AuraMail server.

**Nothing is stored on the phone.** Every screen is fetched live from the server: there is no database, no HTTP cache,
no offline copy and no image cache. The only things kept are your sign-in token (encrypted with AES-256-GCM using a
non-exportable Android Keystore key), the server address and two this-phone switches (allow screenshots, app lock),
in app-private storage that is excluded from backups. Opened attachments go to a temp file that is deleted when you leave the
preview, sign out, or restart the app.

## Features

- Sign in to any AuraMail server (defaults to `https://khaki-panther-852719.hostingersite.com`; change it under **Server** on the sign-in screen)
- Unified mailboxes (Inbox, Unread, Flagged, Sent, Drafts, Archive, Junk, Trash, All mail), labels, and each account's folder tree
- Conversation list with pull-to-refresh, infinite scroll, unread-only filter, swipe right to archive / left to trash, tap the star to flag
- Conversation view: sandboxed HTML bodies (JavaScript off), inline images, remote images blocked until you tap **Load**, OpenPGP status
- Reply, reply all, forward (with original attachments), attach files, account signatures, **undo send**
- Move to folder, labels, report junk / not junk, mark unread
- Attachment previews: images, PDF, Word/RTF (HTML), text, spreadsheets, or **Open with** another app
- Advanced search: scope (all / account / folder), from, has attachment, unread, date range, category, operator hints,
  result count and timing, cursor pagination; recent searches are kept in memory only
- Live updates over server-sent events while the app is open
- Glass design system with the animated colour backdrop; live re-theming from Settings (mode, accent, backdrop, glass,
  density, text size, reduce motion, email body theme)
- App shell with every area: Mail, Dashboard (weekly overview with charts, heatmap and filters), Ask AI, Contacts,
  Notifications, Status, Settings
- First-run setup of a brand-new server (creates the administrator)
- Every web setting: profile & password, linked accounts (add wizard with presets and connection tests, edit IMAP/SMTP,
  colour, sync, Sent copies, reorder, remove, folder create/rename/delete), signatures (HTML + live preview), filters
  (builder, test, run, reorder, forward-to with password confirmation), labels, sidebar favourites, reading, sending,
  sync, appearance, notifications, private AI, spam, calendar & cloud integrations (in-app OAuth), OpenPGP keys,
  users (admin), data flush, and privacy & devices (app lock, screenshots, signed-in devices)
- Security: no redirects are followed by the API client, the session cookie only goes to the exact server origin,
  email bodies can only load inline attachments with the session, and only http/https/mailto/tel links open

### Phase 2: mail, composer, AI and push

- Mail: category chips, unread-only, long-press multi-select with a bulk bar (read/unread, archive, move, labels,
  categorize, flag, junk/not junk, trash or delete forever in Trash/Junk), AuraMail drafts in Drafts (autosaved while
  composing), "Continue editing" for server drafts (`replacesMessageId`), Outbox (retry failed, cancel queued)
- Thread: AI summary / key points / action items, smart replies that open the composer, calendar event detection
  (add to Google / Outlook or open the `.ics`), follow-up tags, quoted text collapsed, save attachments to cloud
- Composer: rich text (sandboxed WebView editor, no network), recipient chips with contact autocomplete, signature
  picker, encrypt/sign, local and cloud attachments, AI panel (draft, rewrite, writing check), undo send
- Settings → Filters → Divert log

### Phase 3: Ask AI, Contacts, Notifications, Status

- Ask AI: conversations (history, open, delete), Markdown answers with the source emails as cards that open the
  thread, account scope, starter questions, "thinking" state
- Contacts: search, domain and country/TLD facets, favourites, sort; detail with stats, edit name / notes / favourite,
  delete, add contact, Email (composer) and View emails (search `from:`)
- Notifications centre: mark read, read all, clear; new mail opens the thread, detected events can be added to a
  calendar, failed sends link to the Outbox; unread badge in the drawer, live over the server's event stream
- Status: IMAP / SMTP state, host, latency, last error, IDLE, sync progress, messages stored and folders per account,
  live updates, Check now, link to the account's settings
- The composer only autosaves a pre-filled reply / forward / suggested reply to Drafts after you actually edit it

### December 2026: brands, Outlook features, contact phones

- Brands: Halo (default), Obsidian, Fold and Classic, picked in Settings → Theme & colors → Brand (shared with the web)
- Mail list: Outlook-style solid selection with a leading bar; unread = dot, bold sender and accent subject; pinned,
  snoozed and due-date tags; high-importance marker; Focused / Other tabs on the inbox (Settings → Reading)
- Conversation: Pin, Snooze, and Organize (flag due date, add to To Do, ignore, sweep, block, unsubscribe, report
  phishing, translate with private AI, share the original .eml); importance banner and read-receipt prompt; AI cards
  sit below the email; sender signature phone numbers as tap-to-call chips with "Save to contact"
- Composer: schedule send, importance, request read receipt, insert template; Outbox shows scheduled mail with Send now
- To Do area; Snoozed mailbox; foldable Favourites in the drawer
- Settings: Automatic replies, Templates, Blocked senders (and where phishing reports go)
- Contacts: phone numbers (call, add, remove) and "Find phone numbers" in past email

### CI builds

`.github/workflows/android.yml` builds the debug APK and runs the JVM tests whenever `android/` changes. The APK is
attached to each run as the `auramail-debug-apk` artifact (Actions → the run → Artifacts).

### Push notifications (Firebase Cloud Messaging)

Push needs `app/google-services.json` from the Firebase console (Project settings → Your apps → Android app
`com.auramail.app`, and `com.auramail.app.debug` for debug builds). Put it in `android/app/` and rebuild — the
Google Services plugin is only applied when the file exists, so the app builds and runs without it (push settings then
explain that push isn't available). The server admin uploads the Firebase *service account* JSON in the app under
Settings → Notifications. The server only sends a data-only ping; the app fetches the notification over its own session.

While the app is running in the background (up to 10 minutes) it also raises alerts from the live connection, without
Firebase; one notification never shows twice.

**Storage exception:** if you record your own push-alert sound (Settings → Notifications → Record alert sound), that
recording (≤ 5 s, a few KB) is kept in app-private storage (`files/sounds/`), because Android notification channels can
only play a sound file. It is shared read-only with the system UI through the app's FileProvider. Reset to the built-in
chime deletes it. Firebase itself also keeps its installation id / token in app-private storage when configured.

## Screenshot tests

JVM screenshot tests (Robolectric + Roborazzi, test-only dependencies) render the main screens with fake data in light
and dark mode:

```bash
./gradlew :app:testDebugUnitTest --tests '*Screens*' --tests '*Phase*'   # PNGs in app/build/outputs/roborazzi/
```

## Build

Requirements: JDK 17 and the Android SDK (platform 36). The Gradle wrapper downloads everything else.

```bash
cd android
./gradlew assembleDebug        # app/build/outputs/apk/debug/app-debug.apk
```

### Release APK

Create a signing key once (keep it safe, since updates must be signed with the same key):

```bash
keytool -genkeypair -v -keystore auramail-release.jks -alias auramail -keyalg RSA -keysize 4096 -validity 10000
```

Then create `android/keystore.properties` (git-ignored):

```properties
storeFile=auramail-release.jks
storePassword=…
keyAlias=auramail
keyPassword=…
```

```bash
./gradlew assembleRelease      # app/build/outputs/apk/release/app-release.apk
```

## Install on your phone

1. Copy the APK to the phone (USB, Google Drive, email…), open it and allow **Install unknown apps** when asked, or
2. With USB debugging enabled: `adb install -r app/build/outputs/apk/release/app-release.apk`

Release builds only connect over `https://`. Debug builds also allow `http://` for local testing
(the emulator reaches your computer at `http://10.0.2.2:4100`).
