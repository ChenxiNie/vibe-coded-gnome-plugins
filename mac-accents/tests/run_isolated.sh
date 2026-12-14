#!/bin/bash
# Runs tests/integration.py against a PRIVATE ibus-daemon on a private D-Bus
# session bus, so the desktop's ibus/GNOME state is never touched and no sudo
# or install is needed.
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
T="$(mktemp -d /tmp/mact.XXXXXX)"  # short: unix socket paths are length-limited
trap 'rm -rf "$T"' EXIT
mkdir -p "$T/component" "$T/config" "$T/cache"
sed "s|@ENGINE@|$SRC/engine.py|" "$SRC/mac-accents.xml.in" > "$T/component/mac-accents.xml"

dbus-run-session -- env -u DISPLAY -u WAYLAND_DISPLAY \
    XDG_CONFIG_HOME="$T/config" XDG_CACHE_HOME="$T/cache" \
    IBUS_COMPONENT_PATH="$T/component" GSETTINGS_BACKEND=memory GIO_USE_VFS=local \
    bash -c '
        ibus-daemon -s --panel=disable --config=disable --emoji-extension=disable --cache=none 2>"'"$T"'/daemon.log" &
        D=$!
        for i in $(seq 50); do ibus address >/dev/null 2>&1 && break; sleep 0.1; done
        echo "engines known to private daemon: $(ibus list-engine | grep -o "mac-accents.*" || true)"
        ibus engine mac-accents; sleep 1   # spawn the engine via the component XML
        rc=0; /usr/bin/python3 "'"$SRC"'/tests/integration.py" || rc=$?
        kill $D; wait $D 2>/dev/null || true
        echo "--- engine log:"; cat "'"$T"'/cache/mac-accents/engine.log"
        exit $rc'
