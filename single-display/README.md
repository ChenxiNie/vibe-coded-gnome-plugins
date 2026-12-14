# Single Display

A GNOME Shell 50 extension that adds a **Single Display** toggle to Quick
Settings. Turn it on and every display except the main one goes dark; turn it
off and your previous layout comes back.

Made for Zoom on Wayland, whose annotation tools only appear when a single
display is in use.

## Usage

- **Click the toggle**: keep only the *main* display (the primary one, which
  has the top bar). Click again to bring the others back.
- **› menu**: pick a different display to keep, *Use All Displays*, or open
  Display Settings. The current main display is marked "(main)".
- The toggle is hidden when there's only one usable display.

## Behaviour

- **Nothing is hardcoded.** "Main" means whichever display is primary at the
  moment you click. Change it in Settings > Displays.
- **Clamshell mode**: with the lid closed, the laptop panel doesn't count as a
  usable display. With one external display there's nothing to turn off, so
  the toggle hides. With two externals it works as usual.
- **Temporary**: changes are applied as Mutter "temporary" configs. Nothing is
  written to `~/.config/monitors.xml` and there's no "Keep these settings?"
  prompt. Plugging or unplugging a display, or opening or closing the lid,
  brings back your normal saved layout.
- **Restore**: the exact previous layout (positions, scales, refresh rates,
  primary) is restored if the same displays are still connected. If they
  changed, every usable display is lit side by side with the main one first.
- Locking the screen doesn't touch your displays.
- As with any display change in GNOME, windows on the displays that were
  turned off move to the remaining one, and they stay there afterwards.

## Install

    ./install.sh

Then log out and back in (Wayland), and `gnome-extensions enable single-display@chenxi`.

## Tests

    gjs -m tests/test-displays.js   # unit tests for the layout logic
    gjs -m tests/verify-live.js     # asks your running Mutter to *verify* the configs (changes nothing)
    tests/nested/run.sh             # headless nested shell, two virtual monitors, private D-Bus
