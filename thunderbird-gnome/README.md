# Thunderbird for GNOME

One Thunderbird add-on + one GNOME Shell extension (GNOME 50, Wayland) that
make Thunderbird feel native on GNOME:

**Top bar (Slack-style)**
- **✕ (close)** and **– (minimize)** hide Thunderbird instead of quitting. It
  keeps running: mail is fetched, new-mail notifications still pop up.
- A Thunderbird icon in the top bar with the unread-inbox count. Left click
  or double click: open Thunderbird. Right click: *Show/Hide*, *Quit*.
- Opening Thunderbird from the dash / app grid, or clicking a new-mail
  notification, brings the hidden window back. **Quit** (Ctrl+Q, ☰ → Quit,
  top-bar menu) really quits.

**Calendar in the clock / notification panel**
- Events from every calendar Thunderbird shows (enabled + ticked; your Google
  CalDAV calendars included) appear under *Today* and as dots in the month
  grid, next to any GNOME Online Accounts events.
- They come from Thunderbird's own calendar engine, so repeating events,
  exceptions, time zones and all-day events are exactly what Thunderbird
  shows. Changes in Thunderbird (or a CalDAV sync) update the panel.
- Clicking the events list opens Thunderbird's calendar on that day.
- Events show while Thunderbird runs — which, with the top-bar part, is
  always unless you quit it.

## Why one add-on + one extension (and not four)

Both features need the same privileged piece inside Thunderbird and the same
connection to the shell; the calendar only has data while Thunderbird runs,
which the top-bar part makes the normal case. So: one add-on, one socket
(`$XDG_RUNTIME_DIR/thunderbird-gnome.sock`; snap:
`/run/user/$UID/snap.thunderbird/…`), one install, one permission prompt.
Either half can be switched off at the top of `shell/extension.js`
(`SHOW_TOPBAR_ICON`, `SHOW_CALENDAR`). OTP Autofill stays separate: it
doesn't need Thunderbird running and also reads other apps' notifications.

| part | what |
|---|---|
| `addon/` → `dist/thunderbird-gnome.xpi` | Thunderbird add-on (Experiment API): close/minimize → hide, unread count, calendar queries, socket server |
| `shell/` → `thunderbird-gnome@chenxi` | GNOME Shell extension: top-bar icon (`extension.js`), event source merged into the date menu (`calendar.js`), minimize → hide (Wayland doesn't always tell Thunderbird) |

Without the GNOME extension, ✕ just minimizes, so Thunderbird can't get lost.

### Protocol (one line per message)

    Thunderbird → shell   state <hidden 0|1> <unread>
                          events <id> <JSON [{id, summary, allDay, start, end, calendar}]>
                          calendar-changed
    shell → Thunderbird   show | hide | quit
                          events <id> <begin ms> <end ms>
                          calendar <YYYY-MM-DD>

Timed events are epoch ms; all-day events are local `YYYY-MM-DD` days (end
exclusive).

## Install

    ./install.sh

then, in Thunderbird: ☰ → *Add-ons and Themes* → ⚙ → *Install Add-on From
File…* → `dist/thunderbird-gnome.xpi`. First time on Wayland, log out/in and
`gnome-extensions enable thunderbird-gnome@chenxi`.

    ./uninstall.sh   # + remove "Thunderbird for GNOME" in Thunderbird

### Ubuntu logout and recovery (Thunderbird snap)

The snap launches in a separate systemd scope. It can outlive the Wayland
display and keep the profile locked. The next GNOME Shell can then connect
to the old socket and show an icon even though the window cannot come back.

On systems with the snap, `install.sh` also runs `session/install.sh`.
This installs a per-user logout service and a drop-in for
`snap.thunderbird.thunderbird-*.scope`. The service starts no mail app.
At logout it sends the existing add-on's Quit command and waits up to seven
seconds for profile shutdown. Systemd then stops remaining Thunderbird snap
processes before GNOME closes Wayland. Save drafts before logging out.
Screen locking, minimizing and closing the main window keep their usual behavior.

To activate the hook in an existing session and reopen a stranded instance,
run this once from a terminal on the current GNOME desktop.

    ~/.local/lib/thunderbird-gnome/session.py --recover

It checks the socket owner and its snap scope, and only requests Quit when
the socket predates the current Wayland display. If the old instance stalls,
it asks before stopping that scope. In a shell without interactive input,
use the following command only if you accept losing unsaved changes in
the stalled instance.

    ~/.local/lib/thunderbird-gnome/session.py --recover --stop-stale

This still tries Quit first and skips any instance started on the current
display. Neither command removes profile locks.
Check the hook with `systemctl --user status thunderbird-gnome-logout.service`
(expect `active (exited)` while logged in).

Debugging: Thunderbird pref `extensions.thunderbird-gnome.debug = true`
(Config Editor) logs to the Error Console; `THUNDERBIRD_GNOME_DEBUG=1` in the
shell's environment logs the extension side.

## Tests

    tests/nested/run.sh

Headless nested gnome-shell + the real snap Thunderbird with a throw-away
profile (3 unread local mails; one shown and one disabled ICS calendar with a
timed, an all-day, a weekly-repeating and a tomorrow event; add-on
preinstalled; own socket via `THUNDERBIRD_GNOME_SOCKET`, which then is the
*only* socket the test shell will use). 27 checks (Ubuntu session mode, Yaru): badge; today's events,
times, non-ASCII titles + a 70 KB reply, connection stays up, repeat expansion, disabled calendar hidden, grid dots, add-on started
inside a running Thunderbird, click → Thunderbird calendar tab; real mouse
clicks on the icon (single, double, right → menu); window-manager close,
Super+H, Thunderbird's own ✕ and –, relaunch-shows, Quit quits; icon as wide as an AppIndicator (Slack/WeChat) icon; never
connected to anything but the test Thunderbird. Your real Thunderbird and
profile aren't touched. The ✕/– click offsets assume
GNOME's default button layout.

Uses Thunderbird and GNOME Shell internals (Experiment API,
`nsIBaseWindow.visibility`, `cal.manager`, `DateMenuButton._getEventSource`),
so a major version upgrade of either may need a touch-up.
