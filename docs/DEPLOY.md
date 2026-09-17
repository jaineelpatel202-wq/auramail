# Deploying to Hostinger (web/cloud hosting)

AuraMail runs as a **Node.js web app** on Hostinger Business or Cloud hosting. Hostinger pulls the repo from GitHub, installs, builds and restarts the app on every push to `main`.

## Know the trade-off first

Hostinger runs Node.js apps **on demand**: after a while with no visitors the process is stopped, and the next visit starts it again. For AuraMail that means:

- Mail syncs while the app is running. When you open it after a quiet spell it starts up and catches up. That first load takes a few seconds.
- **No background sync or Web Push while it's asleep**, so you won't get notifications with the tab closed.
- Ollama (local LLM) isn't available. The built-in AI engine works.

If you need always-on sync and push notifications, use a VPS instead. The earlier VPS setup is in git history (commit `dfc8042`).

## 1. Create the app in hPanel

**Websites → Add Website → Node.js web app → Import Git repository → Connect with GitHub**, install the Hostinger GitHub App with access to `auramail`, pick the repo, and use these settings:

| Setting | Value |
|---|---|
| Framework preset | **Express** |
| Branch | `main` |
| Node.js version | **22** |
| Root directory | **`/`**. It may auto-detect `client` or `server` because this is a monorepo, so change it back |
| Package manager | npm |
| Entry file | **`server/start.mjs`**. The preset defaults to `server.js`, which doesn't exist |

No build command is needed: `npm install` runs the web build through the root `postinstall` script. If your preset shows a build command and output directory, leave both empty.

Use the free temporary domain for now. You can connect your own domain later.

## 2. Environment variables

Add these before the first deploy (or later under the site's **Environment variables**, then **Redeploy**):

| Key | Value |
|---|---|
| `PUBLIC_URL` | `https://<your-temporary-domain>` (update it if you connect a real domain) |
| `AURAMAIL_MASTER_KEY` | A 32-byte base64 key. Generate it on your computer (below) and **save it in your password manager** |
| `VAPID_SUBJECT` | `mailto:you@example.com` (optional) |

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Don't set these:

- **`NODE_ENV`**: it makes `npm install` skip dev dependencies and the web build fails. `server/start.mjs` sets it at runtime.
- **`PORT`**: Hostinger assigns it.

Every message, password and setting is encrypted with the master key. Lose it and the data can't be recovered. Never change it after the first start.

## 3. Deploy and create the admin

Click **Deploy** and watch the build log. When it's live, **open the site straight away and create the administrator account**. The first visitor to a fresh install becomes admin. Then link your mailboxes under **avatar menu → Settings → Linked accounts**.

From now on every push to `main` redeploys automatically. **Redeploy** in hPanel runs it by hand.

## Where things live

| | |
|---|---|
| App code | `~/domains/<domain>/hbuilds/current/nodejs`, replaced on every deploy |
| Encrypted database and attachments | `~/auramail-data` (outside the deploy folder, so it survives redeploys) |

`server/start.mjs` picks these defaults. Set `AURAMAIL_DATA_DIR` to override the data location.

## Troubleshooting

- **`ExperimentalWarning: SQLite is an experimental feature`** in the runtime logs is expected. AuraMail uses Node's built-in SQLite, so nothing needs compiling on Hostinger.
- **`EBADENGINE … react-router … node >=22.22.0`** during install is only a warning. The web app still builds on Hostinger's Node 22.
- **Site doesn't respond after a successful build**: check **Runtime logs** for `[auramail] API listening on …`. If it's missing, the log shows why startup failed.
- **Login doesn't stick**: `PUBLIC_URL` must be the exact `https://` address you're browsing.
- **New mail only appears after a refresh**: Hostinger's proxy is buffering the live update stream. Everything else still works.
- **Sending times out**: shared hosting may block outgoing SMTP ports (465/587). Ask Hostinger support whether outbound SMTP is allowed on your plan.
- **"points to a private or internal network address"** when adding a mailbox: production refuses mail servers on private IPs so users can't probe the hosting network. If your mail server really is on a private network, add `AURAMAIL_ALLOW_PRIVATE_HOSTS=1`.
- **Google/Microsoft integrations**: register `https://<domain>/api/integrations/google/callback` and `…/microsoft/callback` as OAuth redirect URIs.
