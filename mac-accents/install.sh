#!/bin/bash
# Install the mac-accents IBus engine for the current user.
# Only ONE step needs root: IBus (1.5.x) reads component files solely from
# /usr/share/ibus/component, so the small XML descriptor is copied there with sudo.
#
# Options (env vars): NO_GSETTINGS=1  don't add the input source to GNOME
#                     NO_RESTART=1    don't run `ibus restart`
set -euo pipefail
SRC="$(cd "$(dirname "$0")" && pwd)"
DEST="$HOME/.local/share/mac-accents"
CONF="${XDG_CONFIG_HOME:-$HOME/.config}/mac-accents"
COMPONENT_DIR="${IBUS_COMPONENT_DIR:-/usr/share/ibus/component}"
XML="$COMPONENT_DIR/mac-accents.xml"
SUDO="${SUDO-sudo}"

echo "==> Installing engine to $DEST"
mkdir -p "$DEST" "$CONF"
install -m644 "$SRC/core.py" "$SRC/accents.py" "$DEST/"
install -m755 "$SRC/engine.py" "$DEST/"
sed "s|@ENGINE@|$DEST/engine.py|" "$SRC/mac-accents.xml.in" > "$DEST/mac-accents.xml"

if [ -f "$CONF/accents.py" ]; then
    echo "==> Keeping your existing config $CONF/accents.py"
else
    install -m644 "$SRC/accents.py" "$CONF/accents.py"
    echo "==> Config (edit me): $CONF/accents.py"
fi

if cmp -s "$DEST/mac-accents.xml" "$XML" 2>/dev/null; then
    echo "==> $XML already up to date"
else
    echo "==> Installing IBus component $XML (sudo)"
    $SUDO install -m644 "$DEST/mac-accents.xml" "$XML"
fi

if [ -z "${NO_RESTART:-}" ]; then
    echo "==> Restarting ibus-daemon so it picks up the new engine"
    ibus write-cache || true
    ibus restart
    for _ in $(seq 50); do
        ibus list-engine 2>/dev/null | grep -q '^ *mac-accents ' && break
        sleep 0.2
    done
    if ibus list-engine | grep -q '^ *mac-accents '; then
        echo "    ibus knows: $(ibus list-engine | grep -o 'mac-accents - .*')"
    else
        echo "!!  ibus does not list mac-accents yet - try: ibus restart" >&2
    fi
fi

if [ -z "${NO_GSETTINGS:-}" ]; then
    /usr/bin/python3 - <<'EOF'
from gi.repository import Gio, GLib
s = Gio.Settings.new("org.gnome.desktop.input-sources")
src = s.get_value("sources").unpack()
if ("ibus", "mac-accents") in src:
    print("==> GNOME input source already present")
else:
    src.append(("ibus", "mac-accents"))
    s.set_value("sources", GLib.Variant("a(ss)", src))
    print("==> Added GNOME input source 'English (macOS accents)'")
EOF
fi

echo
echo "Done. Switch with Super+Space (or the top-bar input menu) to"
echo "'English (macOS accents)', then hold a letter such as a/o/u/s."
