# AuraMail for Android

Native Android client (Kotlin + Jetpack Compose) for your AuraMail server.

**Nothing is stored on the phone.** Every screen is fetched live from the server: there is no database, no HTTP cache,
no offline copy and no image cache. The only thing kept is your sign-in token and server address, in app-private
storage that is excluded from backups. Opened attachments go to a temp file that is deleted when you leave the
preview, sign out, or restart the app.

## Features

- Sign in to any AuraMail server (defaults to `https://khaki-panther-852719.hostingersite.com`; change it under **Server** on the sign-in screen)
- Unified mailboxes (Inbox, Unread, Flagged, Sent, Drafts, Archive, Junk, Trash, All mail), labels, and each account's folder tree
- Conversation list with pull-to-refresh, infinite scroll, unread-only filter, swipe right to archive / left to trash, tap the star to flag
- Conversation view: sandboxed HTML bodies (JavaScript off), inline images, remote images blocked until you tap **Load**, OpenPGP status
- Reply, reply all, forward (with original attachments), attach files, account signatures, **undo send**
- Move to folder, labels, report junk / not junk, mark unread
- Attachment previews: images, PDF, Word/RTF (HTML), text, spreadsheets, or **Open with** another app
- Search with the server's operators (`from:`, `subject:`, `has:attachment`, `is:unread`, …)
- Live updates over server-sent events while the app is open
- Settings saved to the server: theme (light/dark/system), mark-as-read-on-open, block remote images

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
