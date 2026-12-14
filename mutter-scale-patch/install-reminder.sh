#!/bin/bash
# install-reminder.sh — (your user, no sudo) reminder at login and every 6 h
# while the display-scale patch needs re-applying.
set -euo pipefail
here=$(dirname "$(readlink -f "$0")")
d="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
mkdir -p "$d"
install -m 0644 "$here/mutter-scale-patch-reminder.service" "$here/mutter-scale-patch-reminder.timer" "$d/"
systemctl --user daemon-reload
systemctl --user enable --now mutter-scale-patch-reminder.timer
systemctl --user list-timers mutter-scale-patch-reminder.timer --no-pager
