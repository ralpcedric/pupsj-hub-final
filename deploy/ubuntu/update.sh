#!/usr/bin/env bash
# PUPSJ HUB - pull latest code and restart
#   sudo bash deploy/ubuntu/update.sh [branch]
# Takes a DB backup first, then updates Node + Python deps and restarts.
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run with sudo"; exit 1; }

APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
BRANCH="${1:-$(sudo -u pupsj git -C "$APP_DIR" rev-parse --abbrev-ref HEAD)}"
as_app() { sudo -u pupsj -H env HF_HOME=/opt/pupsj/.cache/huggingface "$@"; }

cd "$APP_DIR"
echo "==> Backing up database"
as_app node scripts/backup-db.js

echo "==> Pulling $BRANCH"
as_app git fetch origin
as_app git checkout "$BRANCH"
as_app git pull --ff-only origin "$BRANCH"

echo "==> Updating dependencies"
as_app npm ci --omit=dev --no-audit --no-fund
as_app ai/.venv/bin/python -m pip install -r ai/requirements.txt \
  --extra-index-url https://download.pytorch.org/whl/cpu

echo "==> Refreshing systemd units"
for svc in pupsj-ai pupsj-web; do
  sed "s|__APP_DIR__|$APP_DIR|g" "deploy/ubuntu/$svc.service" > "/etc/systemd/system/$svc.service"
done
systemctl daemon-reload

bash deploy/ubuntu/start.sh restart
