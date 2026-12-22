# Maximize to Workspace

GNOME Shell 50 extension for Wayland. Maximize a focused window on a shared
workspace and GNOME moves it to an empty workspace, keeping it focused.
Restore the window to bring it back. Try it with two windows open by
double-clicking one title bar, then double-clicking it again.

## Install

From the repository root, run

```sh
./maximize-to-workspace/install.sh
```

Log out and back in so GNOME discovers the extension. The installer enables
it for your account. Set `NO_ENABLE=1` to copy the files without enabling it.
To remove it, run `./maximize-to-workspace/uninstall.sh`.

## Behavior

- An already isolated window stays put. Fullscreen, partial maximization,
  dialogs, pinned windows and background windows don't trigger a move.
- With [Independent Workspaces](../independent-workspaces/), only windows
  on the same monitor count. The other displays keep showing their windows.
  Without it, GNOME's normal monitor and workspace settings apply.
- Dynamic workspaces are created and reclaimed as needed. With a fixed
  workspace count, the extension uses a free workspace if one exists.
- Moving the maximized window to another workspace yourself cancels the
  return. If GNOME removes its original workspace, restoring leaves it on
  its current workspace. Disabling the extension forgets saved locations
  and leaves open windows in place.

## Checks

Run `./maximize-to-workspace/tests/run.sh` from the repository root. This
starts a private GNOME Shell with two virtual monitors and three GTK windows.
It uses temporary settings, a separate D-Bus session and the test client
from Independent Workspaces. It checks both extensions together, then
checks stock GNOME with dynamic and fixed workspaces.
