#!/usr/bin/env bash
# Install three-finger-drag@chenxi into the user's GNOME Shell extensions dir.
set -euo pipefail

UUID="three-finger-drag@chenxi"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"

mkdir -p "$DEST/schemas"
install -m 644 "$SRC/metadata.json" "$SRC/extension.js" "$SRC/prefs.js" "$DEST/"
install -m 644 "$SRC"/schemas/*.gschema.xml "$DEST/schemas/"
glib-compile-schemas --strict "$DEST/schemas"

echo "Installed to $DEST"
if gnome-extensions info "$UUID" >/dev/null 2>&1; then
    gnome-extensions enable "$UUID" && echo "Enabled $UUID (if it was already loaded, log out/in to pick up code changes)."
else
    echo "GNOME Shell has not seen the extension yet (Wayland can't reload the shell)."
    echo "Log out and back in, then run: gnome-extensions enable $UUID"
fi
