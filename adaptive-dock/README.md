# Adaptive Dock

A GNOME Shell 50 extension for Ubuntu Dock. Tested on Ubuntu 26.04 with GNOME
Shell 50.1 and Ubuntu Dock 105 on Wayland.

Keep Ubuntu Dock enabled and positioned on the **left**. Move the pointer
against the left edge of either screen to reveal a hidden dock when stacked.

- **Stacked** — Ubuntu Dock appears on each display, even if a smaller display
  is centered below a wider one. Each dock follows Ubuntu's auto-hide settings.
- **Side by side** — only the leftmost display gets a dock, even if another
  display is primary or the displays differ in height.
- **Single or mirrored** — Ubuntu Dock uses your previous monitor settings.
- **Other dock positions** — placement returns to your previous settings.

The extension follows the arrangement in **Settings → Displays**. Physical
movement alone does not update that arrangement. For three or more displays,
a fully vertical stack gets docks everywhere. If any displays overlap
vertically, the leftmost display gets the dock, with ties going to the upper one.

## Install and remove

Run `./install.sh` from this folder. The installer copies the extension to
your user account. On a first install, a temporary systemd user unit
(`adaptive-dock-first-session.service`) runs the same code until logout.
GNOME Shell discovers the new extension at the next login. After that, use
the Extensions app to enable or disable **Adaptive Dock**. Log out and back
in after upgrading a loaded extension.

Run `./uninstall.sh` at any time to stop the helper, remove the extension,
and restore the previous Ubuntu Dock monitor preferences.

## How it works

The controller reads Mutter's active logical displays when enabled and on
display changes. It accounts for rotation and scaling. It never writes
display configurations, changes the primary display or polls the pointer.

It manages Ubuntu Dock's `multi-monitor`, `preferred-monitor` and
`preferred-monitor-by-connector` preferences. It saves their original values
in its own GSettings schema before overriding them. Disable Adaptive Dock
before making manual changes to these three preferences that you want to keep.

## Checks

Run these commands from this folder.

- `gjs -m tests/inspect.js` reads the current layout, target and Ubuntu Dock settings.
- `gjs -m tests/test-layout.js` checks the placement logic.
- `tests/nested.sh` starts GNOME Shell with two virtual displays, a private
  session bus and temporary settings. It checks actual Ubuntu Dock instances,
  including transitions, disabling, restoration and the first-session helper.
