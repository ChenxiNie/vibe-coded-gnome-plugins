#!/usr/bin/env bash
# 1. Installs the GNOME Shell extension thunderbird-gnome@chenxi.
# 2. Builds the Thunderbird add-on dist/thunderbird-gnome.xpi, which you
#    install from Thunderbird (instructions printed at the end).
set -euo pipefail

UUID="thunderbird-gnome@chenxi"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEST="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"

mkdir -p "$DEST"
install -m 644 "$SRC"/shell/{metadata.json,extension.js,calendar.js,stylesheet.css} "$DEST/"
echo "Installed GNOME extension to $DEST"
if [[ -x /snap/bin/thunderbird ]]; then
    "$SRC/session/install.sh"
fi
if gnome-extensions info "$UUID" >/dev/null 2>&1; then
    gnome-extensions enable "$UUID" && echo "Enabled $UUID (if it was already loaded, log out/in to pick up code changes)."
else
    echo "  GNOME Shell has not seen it yet (Wayland can't reload the shell):"
    echo "  log out and back in, then run: gnome-extensions enable $UUID"
fi

mkdir -p "$SRC/dist"
XPI="$SRC/dist/thunderbird-gnome.xpi"
rm -f "$XPI"
(cd "$SRC/addon" && zip -q -r "$XPI" manifest.json background.js api)
cat <<MSG

Built the Thunderbird add-on: $XPI
Install it in Thunderbird:
  ☰ menu → Add-ons and Themes → ⚙ (gear) → "Install Add-on From File…" → pick the file above.
  (The snap can open it from ~/Projects; if the file picker can't see it, copy it to ~/Downloads first.)
Thunderbird will warn that it needs "full, unrestricted access": that's how
any add-on that changes window behaviour or reads the calendar for another
program has to work (it's an Experiment API). It only talks to the GNOME
extension through a socket in your runtime dir; nothing goes online.
MSG
