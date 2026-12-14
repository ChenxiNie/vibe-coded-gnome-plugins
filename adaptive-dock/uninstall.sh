#!/bin/bash
set -euo pipefail
uuid=adaptive-dock@chenxi
dest="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$uuid"
[[ -f "$dest/session.js" ]] || exit 0
systemctl --user stop adaptive-dock-first-session.service 2>/dev/null || true
if gnome-extensions info "$uuid" >/dev/null 2>&1; then
    gnome-extensions disable "$uuid"
fi
GSETTINGS_SCHEMA_DIR="$dest/schemas" gjs -m "$dest/session.js" remove
rm -rf -- "$dest"
echo "Removed $uuid"
