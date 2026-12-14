#!/bin/bash
# Install independent-workspaces@chenxi for the current user.
#   ./install.sh            run unit tests, copy files, try to enable
#   NO_ENABLE=1 ./install.sh   only copy
set -euo pipefail
SRC="$(cd "$(dirname "$0")" && pwd)"
UUID="independent-workspaces@chenxi"
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"

echo "==> Unit tests"
gjs -m "$SRC/tests/test-spaces.js" | tail -n 1

echo "==> Installing to $DEST"
mkdir -p "$DEST"
install -m644 "$SRC/metadata.json" "$SRC/extension.js" "$SRC/spaces.js" "$DEST/"

if [ -z "${NO_ENABLE:-}" ]; then
    if gnome-extensions info "$UUID" >/dev/null 2>&1; then
        gnome-extensions enable "$UUID" && echo "==> Enabled (state: $(gnome-extensions info "$UUID" | sed -n 's/^ *State: //p'))"
    else
        echo "==> GNOME Shell has not seen the extension yet (normal on Wayland)."
        echo "    Log out and back in, then run: gnome-extensions enable $UUID"
    fi
fi
