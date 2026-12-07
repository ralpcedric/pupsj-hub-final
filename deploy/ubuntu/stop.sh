#!/usr/bin/env bash
# PUPSJ HUB - stop services (Linux replacement for stop.bat)
#   sudo bash deploy/ubuntu/stop.sh            stop now (they still start on next boot)
#   sudo bash deploy/ubuntu/stop.sh --disable  stop and disable auto-start on boot
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run with sudo"; exit 1; }

systemctl stop pupsj-web pupsj-ai
if [[ "${1:-}" == "--disable" ]]; then
  systemctl disable pupsj-web pupsj-ai
  echo "Stopped and auto-start disabled. Re-enable: sudo systemctl enable --now pupsj-ai pupsj-web"
else
  echo "Stopped. (Auto-start on boot is still enabled; use --disable to turn it off.)"
fi
