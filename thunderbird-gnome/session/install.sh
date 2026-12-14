#!/bin/bash
set -euo pipefail
src="$(cd "$(dirname "$0")" && pwd)"
units="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
name=thunderbird-gnome-logout.service
install -Dm755 "$src/session.py" "$HOME/.local/lib/thunderbird-gnome/session.py"
install -Dm644 "$src/$name" "$units/$name"
install -Dm644 "$src/50-thunderbird-gnome.conf" \
    "$units/snap.thunderbird.thunderbird-.scope.d/50-thunderbird-gnome.conf"
mkdir -p "$units/graphical-session.target.wants"
ln -sfn "../$name" "$units/graphical-session.target.wants/$name"
if systemctl --user daemon-reload && systemctl --user is-active --quiet graphical-session.target; then
    systemctl --user start "$name"
else
    echo "Logout hook installed on disk. A new user manager or --recover will activate it."
fi
