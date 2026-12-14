#!/bin/bash
# Keep all settings, display changes and extension files inside a private session.
set -euo pipefail
cd "$(dirname "$0")/.."
work=$(mktemp -d)
cleanup() {
    # The private document portal may still be unmounting its FUSE directory.
    for i in {1..50}; do
        mountpoint -q "$work/run/doc" || break
        sleep 0.1
    done
    rm -rf --one-file-system "$work"
}
trap cleanup EXIT
export HOME="$work" XDG_RUNTIME_DIR="$work/run" XDG_CONFIG_HOME="$work/config" \
    XDG_DATA_HOME="$work/data" XDG_STATE_HOME="$work/state" XDG_CACHE_HOME="$work/cache"
export PROBE_FILE="$work/docks" PATH="/usr/bin:/bin"
unset WAYLAND_DISPLAY DISPLAY GNOME_SHELL_SESSION_MODE DCONF_PROFILE
mkdir -p "$XDG_RUNTIME_DIR" "$XDG_CONFIG_HOME" "$XDG_STATE_HOME" "$XDG_CACHE_HOME"
ext="$XDG_DATA_HOME/gnome-shell/extensions"
mkdir -p "$ext/adaptive-dock@chenxi"
cp -r metadata.json extension.js dock.js layout.js session.js schemas "$ext/adaptive-dock@chenxi/"
glib-compile-schemas --strict "$ext/adaptive-dock@chenxi/schemas"
cp -r tests/dock-probe@test "$ext/"
if ! dbus-run-session -- bash -eu <<'SCRIPT' 2>"$work/bus.log"
dock=org.gnome.shell.extensions.dash-to-dock
gsettings set org.gnome.shell enabled-extensions "['ubuntu-dock@ubuntu.com','adaptive-dock@chenxi','dock-probe@test']"
gsettings set org.gnome.shell disabled-extensions '[]'
gsettings set org.gnome.shell welcome-dialog-last-shown-version "'999'"
gsettings set "$dock" dock-position LEFT
gsettings set "$dock" preferred-monitor -1
gsettings set "$dock" multi-monitor false
gnome-shell --headless --wayland --no-x11 --virtual-monitor 1280x720 \
    --virtual-monitor 1024x768 >"$HOME/shell.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT

expect() {
    for attempt in {1..100}; do
        if [[ -f $PROBE_FILE && $(cat "$PROBE_FILE") == "$2" ]]; then
            echo "PASS $1 (docks at $2)"
            return
        fi
        sleep 0.1
    done
    echo "FAIL $1 expected $2, got $(cat "$PROBE_FILE")"
    exit 1
}

expect "side by side" "0,0"
gdctl show | grep -q 'Monitor Meta-0'
gdctl set -L -M Meta-0 --primary -L -M Meta-1 --x 128 --y 720
expect "stacked" "0,0 128,720"
gdctl set -L -M Meta-0 --primary --x 1024 -L -M Meta-1 --x 0 --y 48
expect "left is secondary" "0,48"
gnome-extensions disable adaptive-dock@chenxi
expect "disabled uses primary" "1024,0"
[[ $(gsettings get "$dock" preferred-monitor) == -1 ]]
[[ -z $(dconf read /org/gnome/shell/extensions/dash-to-dock/preferred-monitor-by-connector) ]]
gnome-extensions enable adaptive-dock@chenxi
expect "re-enabled" "0,48"
gsettings set "$dock" dock-position BOTTOM
expect "bottom uses original setting" "1024,0"
gsettings set "$dock" dock-position LEFT
expect "back on left" "0,48"
gdctl set -L -M Meta-0 --primary
expect "one display" "0,0"
gnome-extensions disable adaptive-dock@chenxi
gdctl set -L -M Meta-0 --primary -L -M Meta-1 --x 128 --y 720
export GSETTINGS_SCHEMA_DIR="$XDG_DATA_HOME/gnome-shell/extensions/adaptive-dock@chenxi/schemas"
gsettings reset "$dock" preferred-monitor
gsettings reset "$dock" multi-monitor
gjs -m session.js run &
helper=$!
expect "first session stacked" "0,0 128,720"
gdctl set -L -M Meta-0 --primary --x 1024 -L -M Meta-1 --x 0 --y 48
expect "first session side by side" "0,48"
kill "$helper"
wait "$helper"
expect "first session stopped" "1024,0"
[[ -z $(dconf read /org/gnome/shell/extensions/dash-to-dock/multi-monitor) ]]
gjs -m session.js enable
expect "login enabled" "0,48"
gjs -m session.js remove
expect "removed" "1024,0"
if grep -q 'JS ERROR' "$HOME/shell.log"; then exit 1; fi
SCRIPT
then
    tail -n 30 "$work/shell.log"; tail -n 5 "$work/bus.log"
    exit 1
fi
