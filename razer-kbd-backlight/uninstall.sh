#!/bin/bash
# Disable and remove razer-kbd-backlight@chenxi.
set -eu
UUID="razer-kbd-backlight@chenxi"
gnome-extensions disable "$UUID" 2>/dev/null || true
rm -rf "${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"
echo "Removed $UUID"
