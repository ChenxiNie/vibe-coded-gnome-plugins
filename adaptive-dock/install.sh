#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
uuid=adaptive-dock@chenxi
dest="${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$uuid"
install -d "$dest/schemas"
install -m 644 metadata.json extension.js layout.js dock.js session.js "$dest/"
install -m 644 schemas/*.gschema.xml "$dest/schemas/"
glib-compile-schemas --strict "$dest/schemas"
echo "Installed $dest"

if gnome-extensions info "$uuid" >/dev/null 2>&1; then
    gnome-extensions enable "$uuid"
    echo "Enabled. If upgrading, log out and back in to load updated code."
else
    GSETTINGS_SCHEMA_DIR="$dest/schemas" gjs -m "$dest/session.js" enable
    echo "Enabled for next login."
    if systemctl --user is-active --quiet graphical-session.target; then
        unit=adaptive-dock-first-session.service
        systemctl --user stop "$unit" 2>/dev/null || true
        systemd-run --user --collect --unit="$unit" --property=PartOf=graphical-session.target \
            --setenv="GSETTINGS_SCHEMA_DIR=$dest/schemas" /usr/bin/gjs -m "$dest/session.js" run
        echo "Running for this session, too."
    fi
fi
