#!/bin/bash
# Headless nested end-to-end test: a throw-away gnome-shell with two virtual
# monitors on a private D-Bus session (so it can never touch the real
# displays), private HOME/dconf/extensions dir. The driver extension clicks
# the toggle on, switches displays, clicks it off and logs the layout.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$(cd "$HERE/../.." && pwd)"
WORK="${1:-$(mktemp -d)}"
rm -rf "$WORK"; mkdir -p "$WORK"
export HOME="$WORK/home"
export XDG_CONFIG_HOME="$HOME/.config" XDG_DATA_HOME="$HOME/.local/share" \
       XDG_STATE_HOME="$HOME/.local/state" XDG_CACHE_HOME="$HOME/.cache"
EXT="$XDG_DATA_HOME/gnome-shell/extensions"
mkdir -p "$EXT/single-display@chenxi" "$XDG_CONFIG_HOME" "$XDG_STATE_HOME" "$XDG_CACHE_HOME"
cp "$SRC"/{metadata.json,extension.js,displays.js} "$EXT/single-display@chenxi/"
cp -r "$HERE/sd-driver@test" "$EXT/"
LOG="$WORK/shell.log"; export LOG
echo "work dir: $WORK"

dbus-run-session -- bash -c 2>/dev/null '
  gsettings set org.gnome.shell enabled-extensions "[\"single-display@chenxi\", \"sd-driver@test\"]"
  gsettings set org.gnome.shell disabled-extensions "[]"
  gsettings set org.gnome.shell welcome-dialog-last-shown-version "999"
  gnome-shell --headless --wayland --no-x11 --wayland-display=sd-test-0 \
      --virtual-monitor 1280x720 --virtual-monitor 1024x768 >"$LOG" 2>&1 &
  SHELL_PID=$!
  for i in $(seq 150); do grep -q "SDTEST {\"done\"\|SDTEST {\"error\"" "$LOG" && break; sleep 0.2; done
  kill $SHELL_PID; sleep 1; kill -9 $SHELL_PID 2>/dev/null
  true
'
grep -E "SDTEST|single-display|JS ERROR" "$LOG" | sed 's/^.*SDTEST /SDTEST /'

fail=0
check() { if eval "$2"; then echo "ok   - $1"; else echo "FAIL - $1"; fail=1; fi; }
check "started with both displays lit" 'grep -q "\"before\":{[^}]*\"lit\":\[\"Meta-[0-9]@[0-9,]*\*\{0,1\}\",\"Meta-" "$LOG"'
check "toggle visible, unchecked" 'grep -q "\"visible\":true,\"checked\":false" "$LOG"'
check "on: only the primary lit, toggle checked" 'grep -q "\"afterOn\":{[^}]*\"lit\":\[\"Meta-0@0,0\*\"\]},\"checked\":true" "$LOG"'
check "menu switch: only the other display lit" 'grep -q "\"afterSwitch\":{[^}]*\"lit\":\[\"Meta-1@0,0\*\"\]},\"checked\":true" "$LOG"'
check "off: original layout restored, unchecked" 'grep -q "\"afterOff\":{[^}]*\"lit\":\[\"Meta-0@0,0\*\",\"Meta-1@1280,0\"\]},\"checked\":false" "$LOG"'
check "no JS errors" '! grep -q "JS ERROR" "$LOG"'
exit $fail
