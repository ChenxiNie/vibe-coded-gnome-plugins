#!/bin/bash
# Disable and remove four-finger-pinch@chenxi.
set -eu
UUID="four-finger-pinch@chenxi"
gnome-extensions disable "$UUID" 2>/dev/null || true
rm -rf "${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"
echo "Removed $UUID"
