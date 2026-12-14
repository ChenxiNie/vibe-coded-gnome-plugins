#!/bin/bash
# Headless nested integration test: starts a throw-away gnome-shell with two
# virtual monitors on a private D-Bus session, a private dconf database
# (XDG_CONFIG_HOME) and a private extensions dir (XDG_DATA_HOME), so the
# real session and its settings are never touched.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$(cd "$HERE/../.." && pwd)"
WORK="${1:-$(mktemp -d)}"
mkdir -p "$WORK"
rm -rf "$WORK/config" "$WORK/state"
export XDG_CONFIG_HOME="$WORK/config" XDG_DATA_HOME="$WORK/data" \
       XDG_STATE_HOME="$WORK/state" XDG_CACHE_HOME="$WORK/cache"
EXT="$XDG_DATA_HOME/gnome-shell/extensions"
mkdir -p "$EXT/independent-workspaces@chenxi" "$XDG_CONFIG_HOME" "$XDG_STATE_HOME" "$XDG_CACHE_HOME"
cp "$SRC"/{metadata.json,extension.js,spaces.js} "$EXT/independent-workspaces@chenxi/"
rm -rf "$EXT/iw-driver@test"; cp -r "$HERE/iw-driver@test" "$EXT/"
LOG="$WORK/shell.log"
echo "work dir: $WORK"

dbus-run-session -- bash -c 2>/dev/null '
  set -u
  gsettings set org.gnome.shell enabled-extensions "[\"independent-workspaces@chenxi\", \"iw-driver@test\"]"
  gsettings set org.gnome.shell disabled-extensions "[]"
  gsettings set org.gnome.shell welcome-dialog-last-shown-version "999"
  gsettings set org.gnome.mutter workspaces-only-on-primary true
  gsettings set org.gnome.mutter dynamic-workspaces true
  echo "private dconf only-on-primary: $(gsettings get org.gnome.mutter workspaces-only-on-primary)"
  INDEPENDENT_WORKSPACES_DEBUG=1 gnome-shell --headless --wayland --no-x11 --force-animations \
      --wayland-display=iw-test-0 \
      --virtual-monitor 1280x720 --virtual-monitor 1280x720 >"'"$LOG"'" 2>&1 &
  SHELL_PID=$!
  for i in $(seq 100); do [ -S "$XDG_RUNTIME_DIR/iw-test-0" ] && break; sleep 0.2; done
  sleep 2
  for t in A B C D; do
    WAYLAND_DISPLAY=iw-test-0 GDK_BACKEND=wayland gjs "'"$HERE"'/testwin.js" $t >/dev/null 2>&1 &
  done
  for i in $(seq 250); do grep -q "IWTEST {\"done\"" "'"$LOG"'" && break; grep -q "IWTEST {\"error\"" "'"$LOG"'" && break; sleep 0.2; done
  echo "private dconf only-on-primary after test: $(gsettings get org.gnome.mutter workspaces-only-on-primary)"
  kill $SHELL_PID; sleep 1; kill -9 $SHELL_PID 2>/dev/null
  pkill -f "'"$HERE"'/testwin.js" 2>/dev/null
  true
'
grep -E "IWTEST|independent-workspaces|JS ERROR|Extension .* error" "$LOG" | grep -v dbus-daemon | sed 's/^.*IWTEST /IWTEST /'
grep -q '"done":true,"failed":0' "$LOG"
