#!/usr/bin/env bash
# ==============================================================================
#  PUPSJ HUB - Ubuntu production installer (CPU-only, public domain + HTTPS)
# ==============================================================================
#  Usage (from the cloned repo, as root):
#     sudo bash deploy/ubuntu/install.sh
#
#  Optional flags / env vars:
#     --with-ollama          also install Ollama + llama3.2:1b as offline LLM fallback
#     DOMAIN=hub.example.edu.ph  ADMIN_EMAIL=...  ADMIN_PASSWORD=...  (skip prompts)
#     NODE_MAJOR=24          Node.js major version to install (default 24 LTS)
#
#  Safe to re-run: existing .env, database data and venv are kept.
# ==============================================================================
set -euo pipefail

# ------------------------------------------------------------------ helpers ---
c_info()  { printf '\033[1;36m==>\033[0m %s\n' "$*"; }
c_ok()    { printf '\033[1;32m  ✓\033[0m %s\n' "$*"; }
c_warn()  { printf '\033[1;33m  !\033[0m %s\n' "$*"; }
die()     { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
APP_USER="pupsj"
APP_HOME="/opt/pupsj"
DATA_DIR="/srv/pupsj"
HF_HOME_DIR="$APP_HOME/.cache/huggingface"
NODE_MAJOR="${NODE_MAJOR:-24}"
WITH_OLLAMA=0
for arg in "$@"; do
  case "$arg" in
    --with-ollama) WITH_OLLAMA=1 ;;
    -h|--help) sed -n '2,15p' "$0"; exit 0 ;;
    *) die "Unknown argument: $arg" ;;
  esac
done

as_app() { sudo -u "$APP_USER" -H env HF_HOME="$HF_HOME_DIR" "$@"; }

# ------------------------------------------------------------ pre-flight ---
[[ $EUID -eq 0 ]] || die "Run as root:  sudo bash deploy/ubuntu/install.sh"
[[ -f "$APP_DIR/BACKEND/server.js" ]] || die "Could not find BACKEND/server.js in $APP_DIR"
. /etc/os-release
[[ "${ID:-}" == "ubuntu" ]] || c_warn "This script targets Ubuntu; detected ${PRETTY_NAME:-unknown}."

if [[ "$APP_DIR" != "$APP_HOME/app" ]]; then
  c_warn "Repo is at $APP_DIR (recommended: $APP_HOME/app). Continuing with current location."
fi

c_info "PUPSJ HUB installer — app directory: $APP_DIR"

# ---------------------------------------------------------- user prompts ---
ENV_FILE="$APP_DIR/.env"
NEW_ENV=0
[[ -f "$ENV_FILE" ]] || NEW_ENV=1

if [[ $NEW_ENV -eq 1 ]]; then
  if [[ -z "${DOMAIN:-}" ]]; then
    read -rp "Public domain name (e.g. hub.pupsj.edu.ph): " DOMAIN
  fi
  DOMAIN="${DOMAIN#http://}"; DOMAIN="${DOMAIN#https://}"; DOMAIN="${DOMAIN%%/*}"
  [[ "$DOMAIN" =~ ^[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || die "Invalid domain: '$DOMAIN'"

  if [[ -z "${ADMIN_EMAIL:-}" ]]; then
    read -rp "Initial superadmin email: " ADMIN_EMAIL
  fi
  [[ "$ADMIN_EMAIL" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || die "Invalid email: '$ADMIN_EMAIL'"

  if [[ -z "${ADMIN_PASSWORD:-}" ]]; then
    read -rsp "Initial superadmin password (min 10 chars): " ADMIN_PASSWORD; echo
    read -rsp "Confirm password: " ADMIN_PASSWORD2; echo
    [[ "$ADMIN_PASSWORD" == "$ADMIN_PASSWORD2" ]] || die "Passwords do not match."
  fi
  [[ ${#ADMIN_PASSWORD} -ge 10 ]] || die "Admin password must be at least 10 characters."
  case "$ADMIN_PASSWORD" in
    *[[:space:]]*|*\"*|*\'*|*\\*|*\`*|*\#*|*\|*)
      die "Admin password must not contain spaces, quotes, backslash, backtick, | or #." ;;
  esac
else
  DOMAIN="$(grep -E '^APP_URL=' "$ENV_FILE" | head -1 | sed -E 's#^APP_URL=https?://##; s#/.*##')"
  c_ok "Existing .env found — keeping it (domain: ${DOMAIN:-unknown})."
fi

# ------------------------------------------------------- system packages ---
c_info "Installing system packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y ca-certificates curl gnupg git build-essential openssl ufw cron \
  fail2ban unattended-upgrades python3 python3-venv python3-pip python3-dev mysql-server
systemctl enable --now fail2ban >/dev/null 2>&1 || true
c_ok "Base packages installed (including fail2ban + unattended-upgrades)"

PY_MINOR="$(python3 -c 'import sys; print(sys.version_info.minor)')"
if (( PY_MINOR > 13 )); then
  c_warn "System Python is 3.$PY_MINOR. Pinned AI packages (numpy 2.1.3, scikit-learn 1.5.2) only ship wheels up to 3.13."
  c_warn "Ubuntu 24.04 LTS (Python 3.12) is recommended. Continuing; the AI sidecar may fail to install."
fi

# Node.js
NEED_NODE=1
if command -v node >/dev/null 2>&1; then
  CUR_NODE="$(node -p 'process.versions.node.split(".")[0]')"
  (( CUR_NODE >= 20 )) && NEED_NODE=0
fi
if (( NEED_NODE )); then
  c_info "Installing Node.js $NODE_MAJOR.x (NodeSource)"
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
  apt-get install -y nodejs
fi
c_ok "Node.js $(node -v)"

# Caddy (automatic HTTPS)
if ! command -v caddy >/dev/null 2>&1; then
  c_info "Installing Caddy"
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
    | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
    > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi
c_ok "Caddy $(caddy version | awk '{print $1}')"

# ------------------------------------------------- service user & folders ---
c_info "Creating service user and data folders"
if ! id "$APP_USER" >/dev/null 2>&1; then
  adduser --system --group --home "$APP_HOME" --shell /usr/sbin/nologin "$APP_USER"
fi
mkdir -p "$APP_HOME" "$HF_HOME_DIR" "$DATA_DIR/uploads" "$DATA_DIR/backups"
chown -R "$APP_USER:$APP_USER" "$APP_HOME" "$DATA_DIR" "$APP_DIR"
chmod 750 "$DATA_DIR/backups"
git config --system --add safe.directory "$APP_DIR" 2>/dev/null || true
c_ok "User '$APP_USER', uploads in $DATA_DIR/uploads, backups in $DATA_DIR/backups"

# ------------------------------------------------------------- MySQL + .env ---
systemctl enable --now mysql

if [[ $NEW_ENV -eq 1 ]]; then
  c_info "Creating MySQL database and user"
  DB_PASSWORD="$(openssl rand -hex 24)"
  mysql <<SQL
CREATE DATABASE IF NOT EXISTS pupsj_hub CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'pupsj'@'localhost' IDENTIFIED BY '${DB_PASSWORD}';
ALTER USER 'pupsj'@'localhost' IDENTIFIED BY '${DB_PASSWORD}';
GRANT ALL PRIVILEGES ON pupsj_hub.* TO 'pupsj'@'localhost';
GRANT PROCESS ON *.* TO 'pupsj'@'localhost';
FLUSH PRIVILEGES;
SQL
  c_ok "Database 'pupsj_hub' and user 'pupsj' ready"

  c_info "Generating production .env"
  esc() { printf '%s' "$1" | sed -e 's/[&|]/\\&/g'; }
  sed \
    -e "s|__DOMAIN__|$(esc "$DOMAIN")|g" \
    -e "s|__DB_PASSWORD__|$DB_PASSWORD|g" \
    -e "s|__ADMIN_EMAIL__|$(esc "$ADMIN_EMAIL")|g" \
    -e "s|__ADMIN_PASSWORD__|$(esc "$ADMIN_PASSWORD")|g" \
    -e "s|__JWT_SECRET__|$(openssl rand -hex 32)|g" \
    -e "s|__SESSION_SECRET__|$(openssl rand -hex 32)|g" \
    -e "s|__AI_SIDECAR_TOKEN__|$(openssl rand -hex 24)|g" \
    "$SCRIPT_DIR/env.production.template" > "$ENV_FILE"
  chown "$APP_USER:$APP_USER" "$ENV_FILE"
  chmod 600 "$ENV_FILE"
  c_ok ".env written to $ENV_FILE (mode 600)"
fi

# ------------------------------------------------------- Node dependencies ---
c_info "Installing Node.js dependencies (production only)"
cd "$APP_DIR"
as_app npm ci --omit=dev --no-audit --no-fund
c_ok "node_modules installed"

# ---------------------------------------------- Python AI sidecar (CPU) ---
c_info "Setting up Python AI environment (CPU-only PyTorch)"
if [[ -d "$APP_DIR/ai/.venv/Scripts" ]]; then
  c_warn "Found a Windows venv in ai/.venv — removing it."
  rm -rf "$APP_DIR/ai/.venv"
fi
[[ -x "$APP_DIR/ai/.venv/bin/python" ]] || as_app python3 -m venv "$APP_DIR/ai/.venv"
VPY="$APP_DIR/ai/.venv/bin/python"
as_app "$VPY" -m pip install --upgrade pip wheel setuptools
# CPU wheels first, so sentence-transformers does not pull the ~2.5 GB CUDA build
as_app "$VPY" -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
as_app "$VPY" -m pip install -r "$APP_DIR/ai/requirements.txt" \
  --extra-index-url https://download.pytorch.org/whl/cpu
c_ok "Python packages installed"

c_info "Downloading embedding + vision models (one-time, ~700 MB)"
as_app env HF_HUB_OFFLINE=0 TRANSFORMERS_OFFLINE=0 "$VPY" - <<'PY'
from sentence_transformers import SentenceTransformer
for name in ("paraphrase-multilingual-MiniLM-L12-v2", "clip-ViT-B-32"):
    print(f"  - {name}")
    SentenceTransformer(name, device="cpu")
print("  models cached")
PY
c_ok "Models cached in $HF_HOME_DIR"

# ------------------------------------------------- seed empty database ---
TABLES="$(mysql -N -B -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='pupsj_hub';")"
if [[ "$TABLES" == "0" ]]; then
  c_info "Empty database — creating schema and initial superadmin (seed.js)"
  as_app node seed.js
  # Don't leave the admin password lying around in plain text
  sed -i 's|^INITIAL_ADMIN_PASSWORD=.*|INITIAL_ADMIN_PASSWORD=|' "$ENV_FILE"
  c_ok "Database seeded (INITIAL_ADMIN_PASSWORD cleared from .env)"
else
  c_ok "Database already has $TABLES tables — skipping seed (seed.js DROPS tables!)"
fi

# --------------------------------------------------------- systemd units ---
c_info "Installing systemd services"
for svc in pupsj-ai pupsj-web; do
  sed "s|__APP_DIR__|$APP_DIR|g" "$SCRIPT_DIR/$svc.service" > "/etc/systemd/system/$svc.service"
done
systemctl daemon-reload
systemctl enable pupsj-ai pupsj-web
systemctl restart pupsj-ai
sleep 2
systemctl restart pupsj-web
c_ok "pupsj-ai and pupsj-web enabled (start on boot)"

# ------------------------------------------------------------------ Caddy ---
c_info "Configuring Caddy for https://$DOMAIN"
if [[ -f /etc/caddy/Caddyfile ]] && ! grep -q "PUPSJ HUB" /etc/caddy/Caddyfile; then
  cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.bak.$(date +%s)"
fi
sed "s|__DOMAIN__|$DOMAIN|g" "$SCRIPT_DIR/Caddyfile.template" > /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
systemctl enable caddy
systemctl reload caddy || systemctl restart caddy
c_ok "Caddy configured (certificate is issued automatically once DNS points here)"

# --------------------------------------------------------------- firewall ---
c_info "Configuring firewall (ufw)"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp  >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null
c_ok "Open: 22, 80, 443. Closed to the internet: 3000, 8001, 3306"

# ---------------------------------------------------------------- backups ---
c_info "Installing nightly database backup (02:00)"
sed "s|__APP_DIR__|$APP_DIR|g" "$SCRIPT_DIR/backup.cron" > /etc/cron.d/pupsj-backup
chmod 644 /etc/cron.d/pupsj-backup
touch /var/log/pupsj-backup.log && chown "$APP_USER:$APP_USER" /var/log/pupsj-backup.log
c_ok "/etc/cron.d/pupsj-backup → $DATA_DIR/backups"

# ---------------------------------------------------------- optional Ollama ---
if (( WITH_OLLAMA )); then
  c_info "Installing Ollama (offline LLM fallback, CPU)"
  command -v ollama >/dev/null 2>&1 || curl -fsSL https://ollama.com/install.sh | sh
  systemctl enable --now ollama
  ollama pull llama3.2:1b
  c_ok "Ollama ready with llama3.2:1b"
fi

# ----------------------------------------------------------------- summary ---
sleep 3
WEB_STATE="$(systemctl is-active pupsj-web || true)"
AI_STATE="$(systemctl is-active pupsj-ai || true)"
cat <<EOF

================================================================
  PUPSJ HUB installed
================================================================
  Web service : $WEB_STATE   (journalctl -u pupsj-web -f)
  AI service  : $AI_STATE   (journalctl -u pupsj-ai -f)
  URL         : https://$DOMAIN

  NEXT STEPS
  1. Edit $ENV_FILE and fill in:
       EMAIL_USER / EMAIL_PASS, GEMINI_API_KEY, GROQ_API_KEY
     then:  sudo bash deploy/ubuntu/start.sh restart
  2. Make sure DNS A record for $DOMAIN points to this server's
     public IP and ports 80 + 443 are forwarded to this PC.
  3. Open https://$DOMAIN and log in as the superadmin.
================================================================
EOF
