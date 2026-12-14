# Four Finger Pinch

macOS Launchpad-style touchpad gesture for GNOME Shell 50 (Wayland).

- **Pinch in** with four fingers (thumb + three) → app grid opens
- **Spread out** with four fingers → app grid / overview closes

The grid follows your fingers and snaps open or closed when you lift them,
the same way GNOME's 4-finger swipe does. Pinching in from the window picker
also goes to the app grid. Pinches with 2–3 fingers are untouched (apps still
get pinch-to-zoom).

## Install

    ./install.sh        # then log out/in once, and:
    gnome-extensions enable four-finger-pinch@chenxi

    ./uninstall.sh

## Tuning

Constants at the top of `extension.js`: `SENSITIVITY` (how far to pinch),
`COMMIT_DISTANCE` / `COMMIT_VELOCITY` (how far or fast before it snaps open),
`MIN_FINGERS`, and `DEBUG` (logs to `journalctl --user -f -o cat /usr/bin/gnome-shell`).

Uses GNOME Shell internals (`Main.overview._gestureBegin/_gestureUpdate/_gestureEnd`
and `controls._stateAdjustment`), so it may need updating with future GNOME versions.
