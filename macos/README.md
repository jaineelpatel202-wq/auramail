# AuraMail for Mac

Native macOS client (SwiftUI, macOS 14+) for your AuraMail server.

**A copy of your mail is kept on this Mac, encrypted.** The conversation list and the conversations you have
opened are stored under `~/Library/Application Support/AuraMail/cache`, each file sealed with AES-256-GCM under a
key held in your login keychain and never written to disk. Signing out deletes both the files and the key. Your
sign-in token lives in the keychain too; older versions wrote it to a plain file, which is migrated and deleted
the first time this version runs.

What the encryption is for: a copy of those files taken away from the running machine — a Time Machine backup, a
cloud-synced folder, a disk out of a dead laptop, another account reading your home directory — is unreadable.
What it is not for: this app is not sandboxed, so anything running as you can ask the keychain for the key, or
simply take the session token and ask the server directly. The cache raises the cost of copying a file; it is not
a defence against a compromised account.

Email bodies still render in a non-persistent WebKit view, and the URLSession keeps no HTTP cache or cookie jar.
Attachments you open in Quick Look go to a temp folder that is wiped when the preview closes and when the app quits.

## Features

- Three-pane layout: mailboxes / labels / account folders, then the conversation list, then the conversation
- Unified mailboxes, unread counts, unread-only filter, infinite scroll, swipe and context-menu actions
- Sandboxed HTML bodies (JavaScript off), inline images, remote images blocked until **Load images**
- Reply, reply all, forward (keeps attachments), attachments, signatures, **undo send** (⌘↩ sends)
- Archive, trash, flag, mark unread, move to folder, labels, junk / not junk
- Quick Look attachment previews, **Save As…** from the attachment's context menu
- Toolbar search with the server's operators
- Calendar built from invitations that arrive by email, RSVP, and **New meeting** with pasted attendee lists
- Sign in to Gmail and NHSmail/Outlook mailboxes with Google or Microsoft — no app password
- **Load all mail**: the line under the message list says how much of a mailbox is downloaded and fetches the rest
- Conversations read latest-first or oldest-first (toolbar, or Settings → Reading)
- Looks like a Mac: flat panes meeting along hairlines, square corners, no blur and no moving backdrop — so it costs very little to
  draw. **Glass** (frosted, with the drifting backdrop) is there in Settings → Theme if you want it. The choice is
  per-Mac, not per-account, so the web app keeps its own.
- Live updates over server-sent events; refreshes whenever the app becomes active
- Settings (⌘,) saved to the server: theme, mark-as-read-on-open, block remote images
- Keyboard: ⌘N new email, ⌘R refresh, ⌘1–⌘9 mailboxes, ⇧⌘R reply, ⌫ trash

## Build

Open `AuraMail.xcodeproj` in Xcode (26+) and press ⌘R. The target is a normal macOS app: `Sources/AuraMail` is a
synchronized folder, so files added there are picked up without touching the project file, and the icon comes from
`App/Assets.xcassets`. From the command line:

```bash
cd macos
xcodebuild -project AuraMail.xcodeproj -scheme AuraMail -configuration Release build
```

Or, for a build that installs itself:

```bash
cd macos
scripts/build-app.sh              # release, staged in ~/Applications, ready to open
scripts/build-app.sh --debug      # faster, unoptimised
scripts/build-app.sh --universal  # arm64 + x86_64, for handing to another Mac
```

That script drives Xcode rather than SwiftPM, which matters for one reason: the icon lives in
`App/Assets.xcassets` and is compiled by `actool` as part of the Xcode build. A `swift build` produces a working
binary with no icon at all — and `actool` fails quietly, so the script checks for `AppIcon.icns` in the finished
bundle and stops if it is missing, rather than leaving you with a blank document icon in the Dock.

Build somewhere outside iCloud Drive. Signing refuses a bundle carrying `com.apple.FinderInfo`, which a synced
folder adds, so DerivedData stays at Xcode's default rather than beside the project, and the script strips
extended attributes from the staged copy before verifying the signature.

The app is signed to run locally, so it runs on the Mac that built it. Gatekeeper will reject it anywhere else
(`spctl` says so) until it is signed with a Developer ID and notarized, which needs a paid Apple Developer
account. Without one, another Mac can still open it via right-click → Open.

`Package.swift` still builds the same sources without Xcode, which is handy for a headless syntax check:
`swift build && .build/debug/AuraMail`. It produces no icon, so do not ship what it makes.
