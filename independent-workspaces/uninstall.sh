#!/bin/bash
# Disable and remove independent-workspaces@chenxi. Disabling restores
# org.gnome.mutter workspaces-only-on-primary to its original value.
set -eu
UUID="independent-workspaces@chenxi"
gnome-extensions disable "$UUID" 2>/dev/null || true
rm -rf "${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"
echo "Removed $UUID"
