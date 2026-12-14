#!/bin/bash
# Headless nested end-to-end test: a throw-away gnome-shell on a private
# D-Bus session with a private HOME (fake Thunderbird profile), dconf and
# extensions dir. Appends mails to the fake INBOX, sends notifications, and
# checks banner, clipboard and the text typed into a GTK entry.
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$(cd "$HERE/../.." && pwd)"
WORK="${1:-$(mktemp -d)}"
rm -rf "$WORK"; mkdir -p "$WORK"
export HOME="$WORK/home"
export XDG_CONFIG_HOME="$HOME/.config" XDG_DATA_HOME="$HOME/.local/share" \
       XDG_STATE_HOME="$HOME/.local/state" XDG_CACHE_HOME="$HOME/.cache"
EXT="$XDG_DATA_HOME/gnome-shell/extensions"
mkdir -p "$EXT/otp-autofill@chenxi" "$XDG_CONFIG_HOME" "$XDG_STATE_HOME" "$XDG_CACHE_HOME"
cp "$SRC"/{metadata.json,extension.js,otp.js} "$EXT/otp-autofill@chenxi/"
cp -r "$HERE/otp-driver@test" "$EXT/"

# Fake Thunderbird profile with one IMAP inbox that already has old mail.
PROF="$HOME/.thunderbird/abc.default"
INBOX="$PROF/ImapMail/imap.example.com/INBOX"
mkdir -p "$(dirname "$INBOX")"
printf '[Profile0]\nName=default\nIsRelative=1\nPath=abc.default\nDefault=1\n' > "$HOME/.thunderbird/profiles.ini"
mail() { # date subject body
    printf 'From - %s\nDate: %s\nFrom: "Example Shop" <noreply@shop.example>\nSubject: %s\nMessage-ID: <%s@x>\nContent-Type: text/plain; charset=utf-8\n\n%s\n\n' \
        "$1" "$1" "$2" "$RANDOM$RANDOM" "$3" >> "$INBOX"
}
mail "$(date -R -d '-1 day')" "Your code" "Your verification code is 111111"

LOG="$WORK/shell.log"; ENTRY="$WORK/entry.log"
echo "work dir: $WORK"
export -f mail; export INBOX LOG ENTRY HERE

dbus-run-session -- bash -c 2>/dev/null '
  set -u
  gsettings set org.gnome.shell enabled-extensions "[\"otp-autofill@chenxi\", \"otp-driver@test\"]"
  gsettings set org.gnome.shell disabled-extensions "[]"
  gsettings set org.gnome.shell welcome-dialog-last-shown-version "999"
  gnome-shell --headless --wayland --no-x11 --wayland-display=otp-test-0 \
      --virtual-monitor 1280x720 >"$LOG" 2>&1 &
  SHELL_PID=$!
  for i in $(seq 100); do grep -q "OTPTEST {\"ready\"" "$LOG" && break; sleep 0.2; done
  sleep 1
  WAYLAND_DISPLAY=otp-test-0 GDK_BACKEND=wayland gjs "$HERE/entrywin.js" >"$ENTRY" 2>&1 &
  sleep 2

  # 1: new sign-in mail (German, QP-free) -> banner, clipboard, Fill in types it
  mail "$(date -R)" "Anmeldung bei Example Shop" "Ihr Bestätigungscode lautet: 482913. Gültig für 10 Minuten. Kundennummer 5583921."
  sleep 4
  # 2: old mail appended (e.g. folder resync) -> ignored
  mail "$(date -R -d "-2 hours")" "Your code" "Your verification code is 222222"
  sleep 3
  # 3: a notification (e.g. Gmail in Chrome, SMS via GSConnect) -> banner
  notify-send "Google" "G-771204 is your Google verification code."
  sleep 2
  # 4: same code again from another source -> deduped
  notify-send "Messages" "771204 is your verification code"
  # 5: letter code (Booking.com style)
  notify-send "Booking.com" "Booking.com - 93AMKP is your verification code"
  sleep 2
  # 6: mail without a code -> nothing
  mail "$(date -R)" "Lunch?" "Treffen um 12:30 in Raum 2041?"
  sleep 3

  kill $SHELL_PID; sleep 1; kill -9 $SHELL_PID 2>/dev/null
  pkill -f "$HERE/entrywin.js" 2>/dev/null
  true
'
grep -E "OTPTEST|otp-autofill|JS ERROR|Extension .* error" "$LOG" | sed 's/^.*OTPTEST /OTPTEST /'
echo "entry: $(tail -1 "$ENTRY")"

fail=0
check() { if eval "$2"; then echo "ok   - $1"; else echo "FAIL - $1"; fail=1; fi; }
B=$(grep -c 'OTPTEST {"banner"' "$LOG")
check "exactly 3 banners (mail + 2 notifications), got $B" '[ "$B" = 3 ]'
check "letter code banner + clipboard" 'grep -q "\"banner\":\"93AMKP  ·  copied\".*\"clipboard\":\"93AMKP\"" "$LOG"'
check "mail banner shows code + clipboard" 'grep -q "\"banner\":\"482 913  ·  copied\".*\"clipboard\":\"482913\"" "$LOG"'
check "notification banner + clipboard" 'grep -q "\"banner\":\"771 204  ·  copied\".*\"clipboard\":\"771204\"" "$LOG"'
check "old mail ignored" '! grep -q 222222 "$LOG"'
check "pre-existing mail ignored" '! grep -q 111111 "$LOG"'
check "Fill in typed all codes (digits + letters) into entry" 'grep -qx "ENTRY 48291377120493AMKP" "$ENTRY"'
check "no JS errors" '! grep -q "JS ERROR" "$LOG"'
exit $fail
