#!/usr/bin/env bash
# Install ulauncher-focus@chenxi into the user's GNOME Shell extensions dir.
#   ./install.sh               run unit tests, copy files, try to enable
#   NO_ENABLE=1 ./install.sh   only copy
set -euo pipefail

UUID="ulauncher-focus@chenxi"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"


mkdir -p "$DEST"
install -m 644 "$SRC/metadata.json" "$SRC/extension.js" "$DEST/"
echo "Installed to $DEST"

[ -n "${NO_ENABLE:-}" ] && exit 0
if gnome-extensions info "$UUID" >/dev/null 2>&1; then
    gnome-extensions enable "$UUID" && echo "Enabled $UUID (if it was already loaded, log out/in to pick up code changes)."
else
    echo "GNOME Shell has not seen the extension yet (Wayland can't reload the shell)."
    echo "Log out and back in, then run: gnome-extensions enable $UUID"
fi
