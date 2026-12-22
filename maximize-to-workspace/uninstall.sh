#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
uuid=maximize-to-workspace@chenxi
dest="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$uuid"
gjs -m settings.js "$uuid" remove
rm -f "$dest/metadata.json" "$dest/extension.js"
if [[ -d "$dest" ]]; then
    rmdir "$dest"
fi
echo "Removed $uuid"
