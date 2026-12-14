# mutter-scale-patch

Adds display scales that stock GNOME refuses to offer, and keeps them across
mutter updates.

Stock mutter only offers scales that are fractions `n/d` with `d <= 4`
(`MAX_DENOMINATOR` in `src/backends/meta-monitor.c`). On a 2560x1600 panel that
leaves nothing between 133% and 167%. The patch raises the limit to 12 for the
list of *offered* scales only; the scale mutter picks by default for a new
monitor is unchanged.

Extra scales on 2560x1600: **143%** (1792x1120), **145%** (1760x1100),
**160%** (1600x1000), 178% and a few above 200%. An exact 150% does not exist
for this panel (2560 / 1.5 is not a whole number).

## When mutter is updated

A mutter update puts the stock library back. That is always safe: the desktop
works, but your next login uses a standard scale. Nothing is rebuilt
automatically; you get a reminder instead:

- right after the update (APT hook `/etc/apt/apt.conf.d/90mutter-scale-patch`),
- after each login and every 6 h while it is still unpatched
  (user timer `mutter-scale-patch-reminder.timer`).

The reminder has an **Apply now** button that opens a terminal running

    sudo mutter-scale-patch apply

which rebuilds the installed Ubuntu source version in a podman container
(`ubuntu:<release>`, about 4 minutes) with the patch applied. It installs the
result only if the patch applied cleanly and the library is a drop-in: same
SONAME, same exported symbols, same dependencies, every symbol resolves on this
machine. Otherwise it stops with an error and stock stays in place. Log out and
back in afterwards.

## If the desktop does not start after applying

Switch to a text console with `Ctrl+Alt+F3`, log in, then:

    sudo mutter-scale-patch restore
    sudo systemctl restart gdm

`restore` puts the stock library back and turns the reminders off
(`sudo mutter-scale-patch apply` turns both back on).

## Commands

    mutter-scale-patch status          # what is installed
    mutter-scale-patch check           # exit 1 if a re-apply is needed
    sudo mutter-scale-patch apply      # rebuild and install for the current mutter
    sudo mutter-scale-patch restore    # back to stock, no more reminders
    sudo ./uninstall.sh && ./uninstall.sh --reminder   # remove everything

Setup from scratch:

    sudo ./install.sh                  # tool + APT reminder hook
    ./install-reminder.sh              # login/6 h reminder (your user, no sudo)
    sudo mutter-scale-patch apply

Manual build and test without root:

    ./mutter-scale-patch build ~/.cache/mutter-scale-patch/build
    ./smoke-test.sh ~/.cache/mutter-scale-patch/build/libmutter-18.so.0.0.0
    sudo mutter-scale-patch install ~/.cache/mutter-scale-patch/build/libmutter-18.so.0.0.0

`smoke-test.sh` starts a throwaway headless gnome-shell on a private D-Bus
session with an empty home, loads the given library and prints the scales it
offers.

`MUTTER_SCALE_MAX_DENOMINATOR` (default 12) changes the limit.
