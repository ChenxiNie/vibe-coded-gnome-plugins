#!/bin/bash
# uninstall.sh — (root) put stock libmutter back and remove hook and tool.
# Remove your user's reminder too:  ./uninstall.sh --reminder   (no sudo)
set -euo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
if [ "${1:-}" = --reminder ]; then
    systemctl --user disable --now mutter-scale-patch-reminder.timer 2>/dev/null || true
    rm -f "${XDG_CONFIG_HOME:-$HOME/.config}"/systemd/user/mutter-scale-patch-reminder.{service,timer}
    systemctl --user daemon-reload
    echo "reminder removed"; exit 0
fi
[ "$(id -u)" -eq 0 ] || { echo "run with sudo (or --reminder as your user)" >&2; exit 1; }
[ ! -x /usr/local/sbin/mutter-scale-patch ] || /usr/local/sbin/mutter-scale-patch restore
rm -f /etc/apt/apt.conf.d/90mutter-scale-patch /usr/local/sbin/mutter-scale-patch
rm -rf /usr/local/share/doc/mutter-scale-patch /var/lib/mutter-scale-patch
echo "removed. Pick a standard scale in Settings > Displays, then log out and back in."
echo "Also run as your user: ./uninstall.sh --reminder"
