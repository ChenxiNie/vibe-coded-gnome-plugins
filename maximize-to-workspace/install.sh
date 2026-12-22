#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
uuid=maximize-to-workspace@chenxi
dest="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$uuid"
install -d "$dest"
install -m 644 metadata.json extension.js "$dest/"
echo "Installed $dest"
if [[ -z "${NO_ENABLE:-}" ]]; then
    gjs -m settings.js "$uuid" enable
    echo "Enabled. Log out and back in to load the extension."
fi
