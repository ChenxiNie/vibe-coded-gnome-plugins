#!/bin/bash
# Headless nested end-to-end test: throw-away gnome-shell (private D-Bus,
# dconf, extensions dir) + the *snap* Thunderbird with a throw-away profile
# that has the add-on preinstalled. Your real Thunderbird and profile are not
# touched (the test uses its own socket path via THUNDERBIRD_GNOME_SOCKET).
#
#   tests/nested/run.sh [workdir]
#   TRAY_CSD_BUTTONS='{"close":[24,24],"min":[60,24]}'  -> also click the
#     title-bar buttons (offsets from the window's top-left corner)
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$(cd "$HERE/../.." && pwd)"
WORK="${1:-$(mktemp -d)}"
rm -rf "$WORK"; mkdir -p "$WORK"
export XDG_CONFIG_HOME="$WORK/config" XDG_DATA_HOME="$WORK/data" \
       XDG_STATE_HOME="$WORK/state" XDG_CACHE_HOME="$WORK/cache"
EXT="$XDG_DATA_HOME/gnome-shell/extensions"
mkdir -p "$EXT/thunderbird-gnome@chenxi" "$XDG_CONFIG_HOME" "$XDG_STATE_HOME" "$XDG_CACHE_HOME"
cp "$SRC"/shell/* "$EXT/thunderbird-gnome@chenxi/"
cp -r "$HERE/tbg-driver@test" "$EXT/"

# Throw-away Thunderbird profile, somewhere the snap can read.
TB="$HOME/snap/thunderbird/common/tbg-test"
rm -rf "$TB"; mkdir -p "$TB/profile/extensions"
(cd "$SRC/addon" && zip -q -r "$TB/profile/extensions/thunderbird-gnome@chenxi.xpi" manifest.json background.js api)
# A local folder with 3 unread mails, for the badge.
mkdir -p "$TB/profile/Mail/Local Folders"
for i in 1 2 3; do
  printf 'From - Sat Dec 05 10:0%s:00 2026\nX-Mozilla-Status: 0000\nX-Mozilla-Status2: 00000000\nDate: Sat, 5 Dec 2026 10:0%s:00 +0100\nFrom: test@example.com\nTo: me@example.com\nSubject: Unread %s\nMessage-ID: <unread%s@example.com>\n\nHello %s\n\n' $i $i $i $i $i
done > "$TB/profile/Mail/Local Folders/Inbox"
# Two ICS calendars: one shown, one disabled (its event must not appear).
T0=$(date +%Y%m%d); T1=$(date -d tomorrow +%Y%m%d); T2=$(date -d '+2 days' +%Y%m%d)
W2=$(date -d '-14 days' +%Y%m%d)
ev() { printf 'BEGIN:VEVENT\r\nUID:%s@test\r\nDTSTAMP:20260101T000000Z\r\n%b\r\nSUMMARY:%s\r\nEND:VEVENT\r\n' "$1" "$2" "$3"; }
{ printf 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//test//test//EN\r\n'
  ev lab     "DTSTART:${T0}T100000\r\nDTEND:${T0}T110000" "Lab meeting"
  ev jc      "DTSTART:${W2}T140000\r\nDTEND:${W2}T150000\r\nRRULE:FREQ=WEEKLY" "Journal Club (weekly)"
  ev allday  "DTSTART;VALUE=DATE:${T0}\r\nDTEND;VALUE=DATE:${T1}" "All-day thing"
  ev tmrw    "DTSTART:${T1}T090000\r\nDTEND:${T1}T093000" "Tomorrow standup"
  # Non-ASCII titles, as in real calendars
  ev intl    "DTSTART:${T0}T160000\r\nDTEND:${T0}T170000" "Übung mit Ärzten · 验证会议 🎉"
  # Lots of events later this month: a big (70+ KB) reply, like a real account
  for i in $(seq 1 300); do
    d=$(date -d "+$((2 + i % 20)) days" +%Y%m%d)
    ev "bulk$i" "DTSTART:${d}T080000\r\nDTEND:${d}T083000" "Sprechstunde Nr. $i – Prüfung für Größenänderung (长标题以测试大消息) ✓"
  done
  printf 'END:VCALENDAR\r\n'; } > "$TB/shown.ics"
{ printf 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//test//test//EN\r\n'
  ev hidden  "DTSTART:${T0}T120000\r\nDTEND:${T0}T130000" "HIDDEN CALENDAR EVENT"
  printf 'END:VCALENDAR\r\n'; } > "$TB/disabled.ics"
cat > "$TB/profile/user.js" <<PREFS
user_pref("calendar.registry.shown.type", "ics");
user_pref("calendar.registry.shown.name", "Test calendar");
user_pref("calendar.registry.shown.uri", "file://$TB/shown.ics");
user_pref("calendar.registry.shown.calendar-main-in-composite", true);
user_pref("calendar.registry.shown.cache.enabled", false);
user_pref("calendar.registry.off.type", "ics");
user_pref("calendar.registry.off.name", "Disabled calendar");
user_pref("calendar.registry.off.uri", "file://$TB/disabled.ics");
user_pref("calendar.registry.off.disabled", true);
user_pref("calendar.list.sortOrder", "shown off");
user_pref("calendar.timezone.useSystemTimezone", true);
PREFS
cat >> "$TB/profile/user.js" <<'PREFS'
user_pref("mail.accountmanager.accounts", "account1");
user_pref("mail.accountmanager.localfoldersserver", "server1");
user_pref("mail.account.account1.server", "server1");
user_pref("mail.server.server1.type", "none");
user_pref("mail.server.server1.hostname", "Local Folders");
user_pref("mail.server.server1.userName", "nobody");
user_pref("mail.server.server1.name", "Local Folders");
user_pref("mail.server.server1.directory-rel", "[ProfD]Mail/Local Folders");
user_pref("extensions.autoDisableScopes", 0);
user_pref("extensions.startupScanScopes", 1);
user_pref("extensions.thunderbird-gnome.debug", true);
user_pref("devtools.console.stdout.chrome", true);
user_pref("mail.provider.suppress_dialog_on_startup", true);
user_pref("mail.shell.checkDefaultClient", false);
user_pref("mailnews.start_page.enabled", false);
user_pref("datareporting.policy.dataSubmissionEnabled", false);
user_pref("app.update.disabledForTesting", true);
PREFS

export THUNDERBIRD_GNOME_SOCKET="$TB/tray.sock"
export TRAY_WORK="$WORK" THUNDERBIRD_GNOME_DEBUG=1
export TRAY_TB_CMD="/snap/bin/thunderbird --profile $TB/profile"
# Thunderbird's own ✕ and – (GNOME default layout: buttons on the left).
# Ubuntu session mode by default (Yaru theme, AppIndicators): what the user runs.
export TBG_SHELL_ARGS="${TBG_SHELL_ARGS---mode=ubuntu}"
export TRAY_CSD_BUTTONS="${TRAY_CSD_BUTTONS:-{\"close\":[64,23],\"min\":[101,23]}}"
LOG="$WORK/shell.log"; TBLOG="$WORK/thunderbird.log"
# snap run needs the real systemd user session (cgroups), so the test
# Thunderbird joins the real session bus; it still only draws into the nested
# shell and uses its own profile + socket.
export REAL_BUS="${DBUS_SESSION_BUS_ADDRESS:-unix:path=$XDG_RUNTIME_DIR/bus}"
export TRAY_TB_CMD="env DBUS_SESSION_BUS_ADDRESS=$REAL_BUS WAYLAND_DISPLAY=wayland-77 MOZ_ENABLE_WAYLAND=1 THUNDERBIRD_GNOME_SOCKET=$THUNDERBIRD_GNOME_SOCKET $TRAY_TB_CMD"
export LOG TBLOG
echo "work dir: $WORK"

dbus-run-session -- bash -c 2>/dev/null '
  set -u
  gsettings set org.gnome.shell enabled-extensions "[\"thunderbird-gnome@chenxi\", \"tbg-driver@test\"]"
  gsettings set org.gnome.shell disabled-extensions "[]"
  gsettings set org.gnome.shell welcome-dialog-last-shown-version "999"
  gnome-shell --headless --wayland --no-x11 --wayland-display=wayland-77 ${TBG_SHELL_ARGS:-} \
      --virtual-monitor 1600x1000 >"$LOG" 2>&1 &
  SHELL_PID=$!
  for i in $(seq 100); do grep -q "TRAYTEST {\"ready\"" "$LOG" && break; sleep 0.2; done
  $TRAY_TB_CMD >"$TBLOG" 2>&1 &
  for i in $(seq 900); do grep -qE "TRAYTEST \{\"(done|error)\"" "$LOG" && break; sleep 0.2; done
  for i in $(seq 40); do pgrep -f "tbg-test/profile" >/dev/null || break; sleep 0.25; done
  pgrep -f "tbg-test/profile" >/dev/null && echo "TB_STILL_RUNNING" >> "$LOG"
  pkill -f -- "--profile $HOME/snap/thunderbird/common/tbg-test/profile" 2>/dev/null
  kill $SHELL_PID; sleep 1; kill -9 $SHELL_PID 2>/dev/null
  true
'
grep -E "TRAYTEST|thunderbird-gnome|JS ERROR" "$LOG" | sed 's/^.*TRAYTEST /TRAYTEST /'
rm -rf "$TB"   # throw-away Thunderbird profile

fail=0
step() { grep "TRAYTEST {\"step\":\"$1\"" "$LOG"; }
check() { if eval "$2" >/dev/null; then echo "ok   - $1"; else echo "FAIL - $1"; fail=1; fi; }
check "started: icon shown, badge = 3 unread"      'step started | grep -q "\"icon\":true.*\"badge\":\"3\""'
check "calendar: today's events from Thunderbird in the panel"  'step calendar | grep -q "Lab meeting" && step calendar | grep -q "All-day thing"'
check "calendar: times right (10:00 local stays 10:00)"         'step calendar | grep -q "Lab meeting @ 10:00 – 11:00" && step calendar | grep -q "Journal Club (weekly) @ 14:00 – 15:00"'
check "calendar: works when add-on starts in a running Thunderbird" 'step calendar-after-restart | grep -q "Lab meeting"'
check "calendar: non-ASCII titles exact (umlauts, Chinese, emoji)" 'step calendar | grep -q "Übung mit Ärzten · 验证会议 🎉 @ 16:00 – 17:00"'
check "connection stable: one connect, no drop until Quit"      '[ "$(grep -c "thunderbird-gnome: connected to" "$LOG")" = 1 ] && [ "$(grep -n "disconnected" "$LOG" | head -1 | cut -d: -f1)" -gt "$(grep -n "send quit" "$LOG" | head -1 | cut -d: -f1)" ]'
check "calendar: weekly repeating event expanded to today"     'step calendar | grep -q "Journal Club (weekly)"'
check "calendar: disabled Thunderbird calendar not shown"      '! step calendar | grep -q "HIDDEN"'
check "calendar: grid dot tomorrow, none yesterday"            'step calendar | grep -q "\"hasTomorrow\":true,\"hasYesterday\":false"'
check "calendar: clicking Today opens Thunderbird calendar"    'step after-events-click | grep -q "\"windows\":1.*\"focused\":true" && grep -q "command calendar $(date +%Y-%m-%d)" "$TBLOG" && grep -qE "\"calendarTab\":\"[^\"]*$(date +%Y) - Mozilla Thunderbird" "$LOG"'
check "window-manager close hides, keeps running"  'step after-wm-close | grep -q "\"windows\":0,\"icon\":true,\"hidden\":true"'
check "icon left click shows + focuses"            'step after-toggle-show | grep -q "\"windows\":1.*\"hidden\":false.*\"focused\":true"'
check "icon left click opens no menu"              'step menu-after-left-click | grep -q "\"open\":false"'
check "icon double click keeps it open + focused"  'step after-double-click | grep -q "\"windows\":1.*\"focused\":true"'
check "icon double click opens it when hidden"     'step after-double-click-hidden | grep -q "\"windows\":1.*\"focused\":true"'
check "icon right click opens the menu (Quit)"     'step menu-after-right-click | grep -q "\"open\":true.*Quit Thunderbird"'
check "icon click while focused hides"             'step after-toggle-hide | grep -q "\"windows\":0.*\"hidden\":true"'
check "Super+H style minimize hides"               'step after-minimize | grep -q "\"windows\":0.*\"hidden\":true"'
check "shows again after minimize"                 'step after-minimize-show | grep -q "\"windows\":1.*\"focused\":true"'
check "Thunderbird's own X hides"                  'step after-csd-close | grep -q "\"windows\":0.*\"hidden\":true"'
check "Thunderbird's own – hides"                  'step after-csd-minimize | grep -q "\"windows\":0.*\"hidden\":true"'
check "launching Thunderbird again shows it"       'step after-relaunch | grep -q "\"windows\":1.*\"hidden\":false.*\"focused\":true"'
check "Quit from the icon menu quits"              'step after-quit | grep -q "\"windows\":0,\"icon\":false"'
check "top-bar icon as wide as an AppIndicator icon" 'step width | python3 -c "import sys,json; d=json.loads(sys.stdin.read().split(\"TRAYTEST \",1)[1]); sys.exit(0 if abs(d[\"ours\"]-d[\"appindicator\"])<=1 else 1)"'
check "only ever talked to the test Thunderbird"   '! grep "thunderbird-gnome: connected to" "$LOG" | grep -vq "$THUNDERBIRD_GNOME_SOCKET"'
check "no timeouts / JS errors"                    '! grep -qE "TRAYTEST \{\"(timeout|error)\"|JS ERROR" "$LOG"'
check "Thunderbird process exited after Quit"      '! grep -q TB_STILL_RUNNING "$LOG"'
exit $fail
