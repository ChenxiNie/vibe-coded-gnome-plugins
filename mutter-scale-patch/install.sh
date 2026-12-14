#!/bin/bash
# install.sh [BUILT_LIB] — (root) install the tool and the APT reminder hook.
# With BUILT_LIB (from `mutter-scale-patch build DIR`) that library is put in
# place right away; otherwise run `sudo mutter-scale-patch apply`.
# Then, as your own user (no sudo):  ./install-reminder.sh
set -euo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
[ "$(id -u)" -eq 0 ] || { echo "run with sudo" >&2; exit 1; }
here=$(dirname "$(readlink -f "$0")")

install -D -m 0755 "$here/mutter-scale-patch" /usr/local/sbin/mutter-scale-patch
install -D -m 0644 "$here/README.md" /usr/local/share/doc/mutter-scale-patch/README.md
install -m 0644 "$here/90mutter-scale-patch" /etc/apt/apt.conf.d/90mutter-scale-patch
rm -f /var/lib/mutter-scale-patch/disabled

# Earlier versions rebuilt automatically from a system service; remove it.
if [ -e /etc/systemd/system/mutter-scale-patch.timer ] || [ -e /etc/systemd/system/mutter-scale-patch.service ]; then
    systemctl disable --now mutter-scale-patch.timer 2>/dev/null || true
    systemctl stop mutter-scale-patch.service 2>/dev/null || true
    rm -f /etc/systemd/system/mutter-scale-patch.timer /etc/systemd/system/mutter-scale-patch.service
    systemctl daemon-reload
fi
rm -f /var/lib/mutter-scale-patch/failed-*

if [ -n "${1:-}" ]; then
    /usr/local/sbin/mutter-scale-patch install "$1"
fi
/usr/local/sbin/mutter-scale-patch status
