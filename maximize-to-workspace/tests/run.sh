#!/usr/bin/env bash
# Run in a private Wayland compositor with temporary settings and extensions.
set -euo pipefail
cd "$(dirname "$0")"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export XDG_DATA_HOME="$work/data" XDG_CONFIG_HOME="$work/config" XDG_STATE_HOME="$work/state"
export XDG_CACHE_HOME="$work/cache" XDG_RUNTIME_DIR="$work/runtime" GSETTINGS_BACKEND=keyfile
mkdir -m 700 "$XDG_RUNTIME_DIR"
ext="$XDG_DATA_HOME/gnome-shell/extensions"
mkdir -p "$ext/maximize-to-workspace@chenxi" "$ext/independent-workspaces@chenxi"
cp ../{metadata.json,extension.js} "$ext/maximize-to-workspace@chenxi/"
cp ../../independent-workspaces/{metadata.json,extension.js,spaces.js} "$ext/independent-workspaces@chenxi/"
cp -r driver@test "$ext/"
export WAYLAND_DISPLAY=maximize-test GDK_BACKEND=wayland
unset DISPLAY
if ! /usr/bin/dbus-run-session -- bash -eu <<'SESSION' >"$work/log" 2>&1
gsettings set org.gnome.shell enabled-extensions "['driver@test', 'independent-workspaces@chenxi', 'maximize-to-workspace@chenxi']"
gsettings set org.gnome.shell welcome-dialog-last-shown-version 999
gsettings set org.gnome.mutter dynamic-workspaces true
gsettings set org.gnome.desktop.interface enable-animations true
gnome-shell --headless --wayland --no-x11 --wayland-display="$WAYLAND_DISPLAY" \
    --virtual-monitor 1280x720 --virtual-monitor 1280x720 >"$XDG_RUNTIME_DIR/shell.log" 2>&1 &
shell=$!
trap 'kill "$shell" 2>/dev/null || true; wait "$shell" || true' EXIT
for i in {1..100}; do
    [[ -S "$XDG_RUNTIME_DIR/$WAYLAND_DISPLAY" ]] && break
    sleep 0.1
done
for name in A B C; do
    gjs ../../independent-workspaces/tests/nested/testwin.js "$name" &
done
for i in {1..320}; do
    grep -q 'MTW FAIL' "$XDG_RUNTIME_DIR/shell.log" && exit 1
    grep -q 'MTW DONE' "$XDG_RUNTIME_DIR/shell.log" && exit 0
    kill -0 "$shell"
    sleep 0.1
done
exit 1
SESSION
then
    tail -n 60 "$work/log" "$XDG_RUNTIME_DIR/shell.log"
    exit 1
fi
if grep -E 'JS ERROR|CRITICAL|Extension .* error' "$XDG_RUNTIME_DIR/shell.log"; then
    exit 1
fi
grep 'MTW ' "$XDG_RUNTIME_DIR/shell.log"
