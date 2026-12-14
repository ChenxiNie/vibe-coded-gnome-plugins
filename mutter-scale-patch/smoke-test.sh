#!/bin/bash
# smoke-test.sh LIB [WxH] — start a throwaway headless gnome-shell that loads
# LIB instead of the system libmutter and print the display scales it offers
# for a virtual WxH monitor.  No root.
#
# Fully isolated from the real session: empty environment, private D-Bus
# session bus, private HOME / XDG_RUNTIME_DIR, in-memory GSettings.  It cannot
# see the user's extensions, apps, Wayland display or settings.
set -euo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
lib=$(readlink -f "${1:?usage: smoke-test.sh LIB [WxH]}")
size="${2:-2560x1600}"
soname=$(readelf -d "$lib" | sed -n 's/.*(SONAME).*\[\(.*\)\]/\1/p')

t=$(mktemp -d)
trap 'rm -rf "$t"' EXIT
mkdir -p "$t/lib" "$t/home" "$t/run"
chmod 700 "$t/run"
ln -s "$lib" "$t/lib/$soname"

cat >"$t/inner.sh" <<'EOS'
set -u
gnome-shell --headless --virtual-monitor "$SIZE" >"$T/shell.log" 2>&1 &
pid=$!
ok=
for _ in $(seq 100); do
    kill -0 "$pid" 2>/dev/null || break
    if gdbus call --session --dest org.gnome.Mutter.DisplayConfig \
          --object-path /org/gnome/Mutter/DisplayConfig \
          --method org.gnome.Mutter.DisplayConfig.GetCurrentState >"$T/state" 2>/dev/null; then
        ok=1; break
    fi
    sleep 0.3
done
loaded=$(grep -o '/[^ ]*libmutter-[0-9]*\.so[^ ]*' "/proc/$pid/maps" 2>/dev/null | sort -u | head -n1)
kill "$pid" 2>/dev/null; wait "$pid" 2>/dev/null
if [ -z "$ok" ]; then
    echo "FAIL: headless gnome-shell did not come up"; tail -n 30 "$T/shell.log"; exit 1
fi
echo "loaded: $(readlink -f "$loaded")"
python3 - "$T/state" <<'PY'
import re, sys
s = open(sys.argv[1]).read()
for m in re.finditer(r"\('[^']+', (\d+), (\d+), [\d.]+, [\d.]+, \[([^\]]*)\], (\{[^}]*\})\)", s):
    if 'is-current' in m.group(4):
        w, h = int(m.group(1)), int(m.group(2))
        scales = [float(x) for x in m.group(3).split(',')]
        print(f"{w}x{h}: {len(scales)} scales")
        print("  " + "  ".join(f"{round(x*100)}%" for x in scales))
PY
EOS

env -i PATH="$PATH" HOME="$t/home" XDG_RUNTIME_DIR="$t/run" \
    XDG_CONFIG_HOME="$t/home/.config" XDG_DATA_HOME="$t/home/.local/share" \
    XDG_CACHE_HOME="$t/home/.cache" GSETTINGS_BACKEND=memory \
    LD_LIBRARY_PATH="$t/lib" T="$t" SIZE="$size" \
    dbus-run-session -- bash "$t/inner.sh"
