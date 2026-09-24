# AuraMail for Mac

Native macOS client (SwiftUI, macOS 14+) for your AuraMail server.

**Nothing is stored on the Mac.** Mail, folders and settings are fetched live from the server over an ephemeral
URLSession (no HTTP cache, no cookie jar), and email bodies render in a non-persistent WebKit view. The only file kept
is your sign-in token (`~/Library/Application Support/AuraMail/session`, readable only by you) plus the server address.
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

Build somewhere outside iCloud Drive. Signing refuses a bundle carrying `com.apple.FinderInfo`, which a synced
folder adds, so leave DerivedData at Xcode's default rather than putting it beside the project.

`Package.swift` and `scripts/build-app.sh` still build the same sources without Xcode (handy for a headless check);
the Xcode project is the one to use.

Drag `build/AuraMail.app` into `/Applications` to install it. The app is ad-hoc signed, so it runs on the Mac
that built it. To share it with other Macs, sign it with a Developer ID and notarize it.

For development: `swift build && .build/debug/AuraMail`.
