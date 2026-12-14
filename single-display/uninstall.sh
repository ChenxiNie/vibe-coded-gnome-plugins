#!/bin/bash
# Disable and remove single-display@chenxi.
set -eu
UUID="single-display@chenxi"
gnome-extensions disable "$UUID" 2>/dev/null || true
rm -rf "${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"
echo "Removed $UUID"
