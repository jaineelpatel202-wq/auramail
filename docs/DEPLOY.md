# Deploying to a VPS

AuraMail runs on a single Linux server (tested target: Hostinger KVM VPS, Ubuntu 24.04). It keeps IMAP connections open, streams live updates and stores an encrypted database on disk, so use a VPS rather than managed/serverless Node hosting. 4 GB RAM is plenty; use 8 GB+ if you also run Ollama there.

```
GitHub (main) ──push──▶ GitHub Actions ──ssh──▶ VPS: auramail-deploy
                                                 ├─ git pull (read-only deploy key)
                                                 ├─ npm ci / build
                                                 └─ systemctl restart auramail
Browser ──https──▶ Nginx + Let's Encrypt ──▶ 127.0.0.1:4100 (systemd: auramail)
```

| Path on the server | What it is |
|---|---|
| `/opt/auramail` | The code (a clone of this repo) |
| `/opt/auramail/.env` | Configuration (`PUBLIC_URL`, data dir, …) |
| `/var/lib/auramail` | Encrypted database, attachments and **`master.key`** |
| `/usr/local/bin/auramail-deploy` | Pull, build and restart. Run by GitHub Actions |

## 1. Point a domain at the server

In hPanel, install **Ubuntu 24.04** on the VPS and note its IP. At your DNS provider add an **A record**, e.g. `mail` → the VPS IP.

## 2. Run the setup script

From this folder on your computer:

```bash
scp deploy/setup-server.sh root@YOUR_VPS_IP:
ssh root@YOUR_VPS_IP
bash setup-server.sh mail.yourdomain.com you@yourdomain.com
```

The script installs Node 22, Nginx and Certbot, opens the firewall, clones the repo, builds the app, starts it as a service and gets an HTTPS certificate. It stops twice for you:

1. **Deploy key**: it prints a public key. Add it at *GitHub repo → Settings → Deploy keys* (read-only), then press Enter.
2. **Let's Encrypt**: accept the terms when Certbot asks.

It's safe to re-run if something fails part-way.

## 3. Turn on auto-deploy

At the end the script prints two values. Add them at *GitHub repo → Settings → Secrets and variables → Actions → New repository secret*:

- `VPS_HOST`: the server IP
- `VPS_SSH_KEY`: the private key block

From then on every push to `main` deploys automatically (watch it in the **Actions** tab). You can also run it by hand from *Actions → Deploy → Run workflow*. That key can only run the deploy command. It can't open a shell.

## 4. First login and backups

- Open `https://mail.yourdomain.com` straight away and create the administrator account. The first visitor to a fresh install becomes admin.
- **Back up `/var/lib/auramail/master.key` off the server.** Without it the data can't be decrypted. Enable Hostinger's VPS backups for the rest of `/var/lib/auramail`.

## Day-to-day

```bash
journalctl -u auramail -f             # logs
systemctl restart auramail            # restart
sudo -H -u deploy auramail-deploy     # deploy latest main by hand
nano /opt/auramail/.env               # change config, then restart
```

- **OAuth** (Google / Microsoft integrations): register `https://mail.yourdomain.com/api/integrations/google/callback` and `…/microsoft/callback` as redirect URIs.
- **Sending times out?** The app connects out on 465/587 (SMTP) and 993 (IMAP). Ask Hostinger whether outbound mail ports are open on your VPS.
