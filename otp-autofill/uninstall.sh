#!/bin/bash
# Disable and remove otp-autofill@chenxi.
set -eu
UUID="otp-autofill@chenxi"
gnome-extensions disable "$UUID" 2>/dev/null || true
rm -rf "${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"
echo "Removed $UUID"
