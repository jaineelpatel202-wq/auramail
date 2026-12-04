# AuraMail

A self-hosted, multi-user, **AI-assisted unified inbox** for any IMAP/SMTP mailbox — Outlook-style layout, four switchable brands with interactive 3D marks, private on-device AI, and encryption everywhere.

**Brands** (Settings → Theme & colors): **Halo** (light, minimal, violet glass ring — the default), **Obsidian** (dark, cinematic, extruded lime envelope), **Fold** (warm paper, editorial serif, an envelope that opens) and **Classic** (the original liquid glass). Each has light and dark variants, its own type, shapes, backdrop, logo and tab icon.

## Highlights

**Mail**
- Link any number of IMAP/SMTP accounts (Gmail, Outlook/Microsoft 365, Yahoo, iCloud, Zoho, Fastmail, GMX or custom) — per user, fully isolated.
- Unified inbox across all accounts, plus each account's own **folder tree** (nested folders exactly as on the server), like Outlook.
- Message list on the left, **conversation view** on the right: replies you sent appear inside the thread, follow-ups are tagged in the inbox.
- Real-time delivery via IMAP IDLE, **browser notifications** and **Web Push** (works with the tab closed).
- Opening an email **does not mark it read** unless you enable it (Settings → Reading).
- **Undo send**: outgoing mail is held for a configurable number of seconds so you can cancel.
- Sent mail is saved to the account's real **Sent** folder on the server (skipped automatically for Gmail / Microsoft 365, which do it themselves).
- Email **categories** (Primary, Work, Finance, Social, Promotions, Updates, Travel, Personal, Forums) and a learning **spam filter**.
- **Automated filters** ("if sender is X → move to folder Y", mark read, flag, categorize…) applied during sync, or run on existing mail.
- **Global search** across all accounts, one account or one folder, with operators: `from:` `to:` `subject:` `has:attachment` `is:unread` `is:flagged` `in:sent` `before:` `after:` `"exact phrase"`.
- **Attachments preview** (PDF, images, Word, RTF, Excel/CSV, text) — and draft your reply side-by-side with the file.
- **Multiple signatures per account**, including raw **HTML signatures**; insert any HTML code into a message and it renders.
- **Name your mailboxes** — each linked account starts as its address and can be renamed ("Work", "NHSmail") from the
  sidebar; pinned folders show which mailbox they belong to.
- **Contact book** built automatically from received and sent mail, filterable by domain and domain extension (.com, .io, .co.uk…).

**Private AI** (runs locally — nothing is sent to cloud AI)
- Draft replies (tone, length, instructions) that use the **content of attachments**.
- **Reply suggestions learned from your previously sent emails.**
- Writing suggestions (spelling, grammar, clarity, tone) and one-click rewrites.
- Summaries, action items and **calendar event detection** ("Add to Google Calendar").
- **Ask AI** page: ask questions about your mail ("when did I last hear from Priya?") and get answers with links to the source threads.
- **Gemma inside AuraMail**: Google's open Gemma model runs in the server itself (no API, no Google account, nothing sent anywhere). One click downloads it.
- **AuraAI**, the assistant's private memory: matches your past emails by meaning (EmbeddingGemma), remembers notes you give it, and learns from the AI drafts you edit and send — then reuses those lessons even when no model is loaded.
- Built-in engine works out of the box; you can also connect **Ollama** or any local OpenAI-compatible server (LM Studio). Responses are cached (encrypted) to save tokens and time.

**Calendar**
- A calendar built from your own mailboxes: invitations people email you (read from the `.ics` attachment) alongside
  meetings you organised in AuraMail. Updates and cancellations match on the invitation's UID, so a rescheduled
  meeting moves instead of duplicating.
- **Accept / Maybe / Decline** sends the organiser a proper calendar reply from the mailbox that was invited.
- Needs no calendar API, so it works for **NHSmail** and any other mailbox, and never mixes linked accounts.
- **Appointments found in ordinary email are added automatically** ("your appointment is confirmed for Tuesday at
  10:30"): read on the server by the same private detector as "Add to calendar" (plus the local model's yes/no when
  one is configured). Timed, upcoming appointments only; remove one and it stays removed. Switch off in
  Calendar → Sync to my calendar.
- **Sync to your own calendar**: a private subscription link (webcal) that Apple Calendar on the Mac/iPhone, Outlook
  and Google Calendar refresh by themselves, and the Android app can write straight into the phone's default
  calendar every 15 minutes (Settings → Calendar & cloud).

**Meetings**
- Create a meeting from AuraMail and **invite people by email** — paste a whole list of addresses (commas, semicolons,
  new lines or `Name <a@b.com>`) and everyone gets a real calendar invitation with Accept / Decline.
- Works with any mailbox, including **NHSmail**: the invitation is an iCalendar `REQUEST` sent over SMTP, so no
  calendar API is needed. Cancelling emails a `CANCEL` that removes it from their calendars.
- Optionally also added to the Google/Microsoft calendar connected under Settings → Calendar & cloud.

**Dashboard & status**
- Weekly overview across all accounts: received/sent trends, **emails received per sender**, sender × day heatmap, accounts, categories, domains — all filterable.
- Live **status page** for every account's IMAP and SMTP connection (state, latency, errors, sync progress).

**Security**
- Every user's data is encrypted at rest with a per-user key (AES-256-GCM): messages, attachments, contacts, settings, AI cache, credentials.
- Search uses a keyed blind index — no plaintext words are stored.
- **OpenPGP end-to-end encryption**: generate/import keys, encrypt & sign outgoing mail, decrypt & verify incoming.
- Admin creates login accounts for other users; each user has completely separate mail accounts and data.

**Integrations**
- Google Calendar + Drive, Microsoft Outlook Calendar + OneDrive (OAuth), Dropbox (token), `.ics` export.
- "Add to Google/Outlook Calendar" links work with no setup at all.

**Design**
- Light theme by default, dark mode, 11 accent colors, 5 animated backdrops, adjustable glass intensity, density and font size.
- High-contrast text tokens in both themes; email bodies render on a readable "paper" sheet.

## Native apps

- **Android** ([android/](android/README.md)): Kotlin + Jetpack Compose. `cd android && ./gradlew assembleRelease`
- **Mac** ([macos/](macos/README.md)): SwiftUI, macOS 14+. `cd macos && scripts/build-app.sh`

Both apps render everything live from your AuraMail server and keep nothing on the device except the sign-in token.

## Requirements

- Node.js 22.13+ (uses the built-in `node:sqlite`)
- macOS, Linux or Windows

## Quick start

```bash
npm install
npm run dev
```

Open http://localhost:5173 — the first visit asks you to create the **administrator** account. Then link your mailboxes from **avatar menu → Settings → Linked accounts**.

Most providers require an **app password** for IMAP/SMTP (Gmail, Outlook with MFA, Yahoo, iCloud, Fastmail) — the account wizard shows provider-specific hints.

### Try it without a real mailbox

```bash
npm run dev:mail      # local IMAP/SMTP sandbox with sample mail
```

Link `alex@aura.test` (IMAP `127.0.0.1:1143`, SMTP `127.0.0.1:2525`) and/or `sam@aura.test` (IMAP `1144`, SMTP `2526`) with password `testpass`, choosing **Other IMAP/SMTP** and setting Security to **STARTTLS** for both servers (the sandbox has no TLS). This works with `npm run dev`; a production build blocks private addresses such as `127.0.0.1` unless `AURAMAIL_ALLOW_PRIVATE_HOSTS=1` is set. Inject a new email to see live notifications:

```bash
curl -X POST 'http://127.0.0.1:2580/inject?to=alex'
```

### Production

```bash
npm start            # builds the web app and serves everything from http://localhost:4100
```

Set `PUBLIC_URL` (see `.env.example`) when serving behind a domain — required for OAuth redirects and push notification links. Web Push requires HTTPS (or `localhost`).

To host it on Hostinger with auto-deploy from GitHub, see [docs/DEPLOY.md](docs/DEPLOY.md).

## Configuration

Copy `.env.example` to `.env`. Key settings:

| Variable | Purpose |
|---|---|
| `PORT`, `HOST` | API/server bind (default `127.0.0.1:4100`) |
| `PUBLIC_URL` | Public URL of the web app |
| `AURAMAIL_DATA_DIR` | Location of the encrypted database, attachment cache and master key |
| `AURAMAIL_MASTER_KEY` | Optional 32-byte base64 master key (otherwise generated in the data dir) |
| `AURAMAIL_ALLOW_PRIVATE_HOSTS` | `1` lets production connect to mail servers on private/LAN addresses (blocked by default to prevent SSRF; always allowed in development) |
| `AURAMAIL_MODELS_DIR` | Where Gemma / EmbeddingGemma are stored (default `<data dir>/models`) |
| `AURAMAIL_MEMORY_MB` | Memory your hosting plan allows, when the host hides it (CloudLinux defaults to 3072) |
| `AURAMAIL_GEMMA_BACKEND` | Force `llama` (llama.cpp) or `onnx` (ONNX Runtime); auto-detected by default |
| `AURAMAIL_DISABLE_BREACH_CHECK` | `1` skips the Have I Been Pwned breached-password check (e.g. on servers without outbound internet) |
| `GOOGLE_CLIENT_ID/SECRET`, `MICROSOFT_CLIENT_ID/SECRET/TENANT` | Optional OAuth clients (can also be set by an admin in Settings) |

> **Back up the master key** (`server/data/master.key` or your env var). Without it the encrypted data cannot be recovered.

### Mailbox sign-in with Google / Microsoft (no app password)

Gmail, Microsoft 365 and **NHSmail** no longer accept passwords for mail apps. Add those mailboxes with
**Settings → Linked accounts → Add account → Continue with Google / Microsoft**: a popup signs you in at the provider
and AuraMail stores an access token (encrypted, per mailbox) instead of a password. IMAP and SMTP then authenticate
with XOAUTH2, and tokens refresh by themselves; if the provider revokes access the mailbox shows **Needs reconnect**.

An administrator registers the OAuth app once, under **Settings → Calendar & cloud**, which lists the redirect URI and
the exact scopes:

| Provider | Scopes for mailbox sign-in | Notes |
|---|---|---|
| Google | `https://mail.google.com/`, `openid`, `email` | A *restricted* scope: use your own Google Cloud project. Publish the app — in **Testing** mode Google drops access after 7 days. |
| Microsoft | `IMAP.AccessAsUser.All`, `SMTP.Send` (Office 365 Exchange Online, delegated), `offline_access`, `openid`, `email` | Work tenants such as **NHSmail** must approve the app before anyone can sign in. Check your organisation's policy first. |

### Private AI (optional)

**Gemma on this server** (no extra software): Settings → Private AI → *Gemma — private, on this server*, then (as admin)
**Download** the chat model and EmbeddingGemma. Files come from pinned Hugging Face revisions, are checked against
SHA-256 hashes and stored in `<data dir>/models`; that one-time download is the only network traffic the AI makes.

| Model | Download | Memory while loaded | Use |
|---|---|---|---|
| Gemma 3 1B (default) | 769 MB | ~1.2 GB | drafts, summaries, Ask AI |
| Gemma 4 E2B | 2.9 GB | ~3.9 GB | better writing; needs ~5 GB+ free |
| EmbeddingGemma 300M | 208 MB | ~0.45 GB | AuraAI: finds similar past emails by meaning |

Models run in a separate process that starts on first use and unloads after 10 idle minutes; if it runs out of memory
only that process stops and AuraMail falls back to the built-in engine.

**Ollama** instead:

```bash
brew install ollama        # or see https://ollama.com
ollama pull gemma3:4b
```

Then Settings → Private AI → Ollama.

## Administration

- Create users: Settings → Users (admins only).
- Reset a password from the terminal: `npm run admin:reset-password -- user@example.com NewPassw0rd`
- Flush data (mail cache, AI data, contacts, notifications or everything): Settings → Data management.

## Project structure

```
shared/types.ts      API & realtime contract shared by server and client
server/              Express 5 API, IMAP/SMTP engine, AI, encryption (TypeScript via tsx)
client/              React 19 + Vite + Tailwind CSS 4 web app
docs/ARCHITECTURE.md Architecture, security model and API reference
```
