#!/bin/bash
# Remove the mac-accents IBus engine. Your config (~/.config/mac-accents) is kept.
set -euo pipefail
DEST="$HOME/.local/share/mac-accents"
XML="${IBUS_COMPONENT_DIR:-/usr/share/ibus/component}/mac-accents.xml"
SUDO="${SUDO-sudo}"

/usr/bin/python3 - <<'EOF'
from gi.repository import Gio, GLib
s = Gio.Settings.new("org.gnome.desktop.input-sources")
for key in ("sources", "mru-sources"):
    v = s.get_value(key).unpack()
    if ("ibus", "mac-accents") in v:
        s.set_value(key, GLib.Variant("a(ss)", [x for x in v if x != ("ibus", "mac-accents")]))
        print("==> Removed from GNOME", key)
EOF

if [ -e "$XML" ]; then
    echo "==> Removing $XML (sudo)"
    $SUDO rm -f "$XML"
fi
rm -rf "$DEST"
[ -z "${NO_RESTART:-}" ] && { ibus write-cache || true; ibus restart; }
echo "Uninstalled. (Config left in ${XDG_CONFIG_HOME:-$HOME/.config}/mac-accents; delete it if you like.)"
