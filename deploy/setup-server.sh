#!/usr/bin/env bash
# One-time AuraMail setup for a fresh Ubuntu 24.04 VPS (e.g. Hostinger KVM).
# Safe to re-run. See docs/DEPLOY.md.
#
#   bash setup-server.sh mail.example.com you@example.com
set -euo pipefail

DOMAIN="${1:?usage: setup-server.sh <domain> <email>}"
EMAIL="${2:?usage: setup-server.sh <domain> <email>}"
GITHUB_REPO="${GITHUB_REPO:-jaineelpatel202-wq/auramail}"
APP_USER=deploy
APP_DIR=/opt/auramail
DATA_DIR=/var/lib/auramail

[[ $EUID -eq 0 ]] || { echo "Run as root." >&2; exit 1; }
cd /
step() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
as_app() { sudo -H -u "$APP_USER" "$@"; }

step "Installing system packages"
export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
apt-get update
apt-get upgrade -y -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold
if ! node -v 2>/dev/null | grep -q '^v2[2-9]\.'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
fi
apt-get install -y nodejs git nginx build-essential python3 certbot python3-certbot-nginx ufw

step "Opening the firewall (SSH, HTTP, HTTPS)"
SSH_PORT="$(sshd -T 2>/dev/null | awk '/^port /{print $2; exit}' || true)"
ufw allow "${SSH_PORT:-22}/tcp"
ufw allow 'Nginx Full'
ufw --force enable

step "Creating the '$APP_USER' user and folders"
id "$APP_USER" &>/dev/null || adduser --disabled-password --gecos "" "$APP_USER"
install -d -o "$APP_USER" -g "$APP_USER" -m 755 "$APP_DIR"
install -d -o "$APP_USER" -g "$APP_USER" -m 700 "$DATA_DIR" "/home/$APP_USER/.ssh"
echo "$APP_USER ALL=(root) NOPASSWD: /usr/bin/systemctl restart auramail" > /etc/sudoers.d/auramail
chmod 440 /etc/sudoers.d/auramail
visudo -cf /etc/sudoers.d/auramail >/dev/null

step "Connecting this server to GitHub (read-only deploy key)"
GH_KEY="/home/$APP_USER/.ssh/github"
if [[ ! -f $GH_KEY ]]; then
  as_app ssh-keygen -q -t ed25519 -N "" -C "auramail-vps" -f "$GH_KEY"
  printf 'Host github.com\n  IdentityFile ~/.ssh/github\n  IdentitiesOnly yes\n  StrictHostKeyChecking accept-new\n' \
    | as_app tee -a "/home/$APP_USER/.ssh/config" >/dev/null
fi
until as_app git ls-remote "git@github.com:$GITHUB_REPO.git" &>/dev/null; do
  echo
  echo "Add this key at https://github.com/$GITHUB_REPO/settings/keys/new"
  echo "(any title, leave 'Allow write access' unchecked):"
  echo
  cat "$GH_KEY.pub"
  echo
  read -rp "Press Enter once it's added... "
done
echo "GitHub access OK."

step "Fetching the code"
if [[ -d $APP_DIR/.git ]]; then
  as_app git -C "$APP_DIR" pull --ff-only
else
  as_app git clone "git@github.com:$GITHUB_REPO.git" "$APP_DIR"
fi

step "Writing $APP_DIR/.env"
if [[ -f $APP_DIR/.env ]]; then
  echo "Already exists, leaving it alone."
else
  install -o "$APP_USER" -g "$APP_USER" -m 600 /dev/null "$APP_DIR/.env"
  cat > "$APP_DIR/.env" <<EOF
PORT=4100
HOST=127.0.0.1
PUBLIC_URL=https://$DOMAIN
AURAMAIL_DATA_DIR=$DATA_DIR
VAPID_SUBJECT=mailto:$EMAIL
EOF
fi

step "Installing dependencies and building the web app"
as_app bash -c "cd '$APP_DIR' && npm ci && npm run build -w client"

step "Installing the auramail service"
cat > /etc/systemd/system/auramail.service <<EOF
[Unit]
Description=AuraMail
After=network-online.target
Wants=network-online.target

[Service]
User=$APP_USER
WorkingDirectory=$APP_DIR/server
Environment=NODE_ENV=production
ExecStart=/usr/bin/node $APP_DIR/node_modules/.bin/tsx src/index.ts
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable auramail
systemctl restart auramail

step "Installing the deploy command used by GitHub Actions"
cat > /usr/local/bin/auramail-deploy <<'EOF'
#!/usr/bin/env bash
# Pull the latest main, rebuild and restart. Run as the deploy user.
set -euo pipefail
cd /opt/auramail
before="$(git rev-parse HEAD)"
git fetch --prune origin
git reset --hard origin/main
if [[ ! -d node_modules ]] || ! git diff --quiet "$before" HEAD -- package-lock.json; then
  npm ci
fi
npm run build -w client
sudo systemctl restart auramail
for _ in $(seq 60); do
  if curl -fsS -o /dev/null http://127.0.0.1:4100/; then
    echo "Deployed $(git log -1 --format='%h %s')"
    exit 0
  fi
  sleep 2
done
echo "AuraMail did not come back up. Check: journalctl -u auramail -n 100" >&2
exit 1
EOF
chmod 755 /usr/local/bin/auramail-deploy

step "Configuring Nginx for $DOMAIN"
cat > /etc/nginx/sites-available/auramail <<'EOF'
server {
    listen 80;
    listen [::]:80;
    server_name __DOMAIN__;
    client_max_body_size 30m;

    location / {
        proxy_pass http://127.0.0.1:4100;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Connection "";
        # Live updates (server-sent events)
        proxy_buffering off;
        proxy_read_timeout 1h;
    }
}
EOF
sed -i "s/__DOMAIN__/$DOMAIN/" /etc/nginx/sites-available/auramail
ln -sf /etc/nginx/sites-available/auramail /etc/nginx/sites-enabled/auramail
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx

step "Getting an HTTPS certificate for $DOMAIN"
if ! certbot --nginx -d "$DOMAIN" -m "$EMAIL" --no-eff-email --redirect; then
  echo "Certificate failed. Make sure $DOMAIN has an A record pointing to this server, then run:"
  echo "  certbot --nginx -d $DOMAIN --redirect"
fi

step "Creating the GitHub Actions key"
AUTH_KEYS="/home/$APP_USER/.ssh/authorized_keys"
if grep -qs 'github-actions-auramail' "$AUTH_KEYS"; then
  echo "Already set up. To make a new one, delete the github-actions-auramail line in $AUTH_KEYS and re-run."
else
  TMP_KEY="$(mktemp -d)/key"
  ssh-keygen -q -t ed25519 -N "" -C "github-actions-auramail" -f "$TMP_KEY"
  # This key can only run auramail-deploy: no shell, no forwarding.
  echo "command=\"/usr/local/bin/auramail-deploy\",no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-pty $(cat "$TMP_KEY.pub")" \
    | as_app tee -a "$AUTH_KEYS" >/dev/null
  chmod 600 "$AUTH_KEYS"
  echo
  echo "Add these at https://github.com/$GITHUB_REPO/settings/secrets/actions"
  echo
  echo "  VPS_HOST     $(hostname -I | awk '{print $1}')"
  echo "  VPS_SSH_KEY  (everything below, including the BEGIN/END lines)"
  echo
  cat "$TMP_KEY"
  rm -rf "$(dirname "$TMP_KEY")"
fi

step "Done"
cat <<EOF
Open https://$DOMAIN now and create the administrator account.
(The first visitor to a fresh install becomes the admin.)

Back up $DATA_DIR/master.key somewhere off this server.
Without it, the encrypted mail data cannot be recovered.

Logs:   journalctl -u auramail -f
Update: sudo -H -u $APP_USER auramail-deploy   (or push to main on GitHub)
EOF
