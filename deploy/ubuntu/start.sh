#!/usr/bin/env bash
# PUPSJ HUB - service control (Linux replacement for start.bat)
#   sudo bash deploy/ubuntu/start.sh            start both services
#   sudo bash deploy/ubuntu/start.sh restart    restart (after editing .env)
#   sudo bash deploy/ubuntu/start.sh status     show status + health
#   sudo bash deploy/ubuntu/start.sh logs       follow live logs
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Run with sudo"; exit 1; }

ACTION="${1:-start}"
case "$ACTION" in
  start|restart)
    systemctl "$ACTION" pupsj-ai
    sleep 2
    systemctl "$ACTION" pupsj-web
    echo "PUPSJ HUB ${ACTION}ed."
    ;&
  status)
    systemctl --no-pager --lines=0 status pupsj-web pupsj-ai caddy || true
    echo
    printf 'Web  (127.0.0.1:3000): '
    curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3000/ -H 'X-Forwarded-Proto: https' || echo down
    printf 'AI   (127.0.0.1:8001): '
    curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8001/health || echo "down (may still be loading models)"
    ;;
  logs)
    exec journalctl -u pupsj-web -u pupsj-ai -f
    ;;
  *)
    echo "Usage: $0 [start|restart|status|logs]"; exit 1 ;;
esac
