# Independent Workspaces (`independent-workspaces@chenxi`)

GNOME Shell 50 extension that gives each monitor its own workspaces, like
macOS "Displays have separate Spaces". Mutter only has global workspaces, so
the extension fakes it by moving windows.

## Install

```sh
./install.sh          # runs unit tests, copies to ~/.local/share/gnome-shell/extensions/, enables
```

On Wayland a newly installed extension is only picked up after logging out and
back in. Enable it with `gnome-extensions enable independent-workspaces@chenxi`
if it isn't already. Remove it with `./uninstall.sh`.

## Behaviour

- Every workspace switch applies to **one monitor**:
  - keyboard (`Super+PgUp/PgDn`, `Ctrl+Alt+←/→`, `Super+1..`), scrolling, and
    the 4-finger swipe act on the monitor **under the pointer**. Change
    `KEYBOARD_INITIATOR` in `extension.js` to `'focus'` to use the focused
    window's monitor for the keyboard instead.
  - `move-to-workspace-*` (Shift+Super+PgUp/PgDn) acts on the moved window's monitor.
  - activating a window (dock, Alt+Tab, overview, notification) switches
    only that window's monitor.
- The other monitors stay as they are, and only the switching monitor slides.
- After a switch, focus moves to the top window on the switching monitor. If
  that monitor is empty, the focus stays where it was.
- With dynamic workspaces, numbering is per monitor: workspaces that hold none
  of a monitor's windows move to the end of that monitor's list.

## How it works

- While enabled, `org.gnome.mutter workspaces-only-on-primary` is `false`.
  The original value is saved in `~/.local/state/independent-workspaces@chenxi/`
  and restored on disable, including after a crash.
- `spaces.js` is pure bookkeeping with no GNOME imports. Each monitor has its
  own order of the physical `Meta.Workspace` objects. Monitor K's virtual
  workspace *v* is K's windows on `order(K)[v]`. When monitor M switches from
  A to N, every other monitor K swaps its windows between A and N, and A and N
  swap places in `order(K)`. K's view and numbering stay the same and no window
  is lost. Orders hold workspace objects, not indices, so opening, closing or
  moving windows needs no bookkeeping. Workspace add, remove and reorder are
  synced.
- Before an index-based action on monitor M (keybinding, scroll, swipe start,
  opening the overview), the physical workspaces are reordered to `order(M)`
  with `reorder_workspace`. This moves no windows and changes nothing on
  screen, but GNOME's "left/right/3rd workspace" logic and the swipe strip
  then use M's numbering.
- Window moves happen in `active-workspace-changed`, which mutter emits before
  it recomputes window visibility, builds the slide animation and picks focus.
  So the moves are not visible.
- Slide groups for the other monitors are set to `opacity 0`, so those
  monitors keep showing their real, unchanged windows.

## Tests

```sh
gjs -m tests/test-spaces.js     # unit + randomized property tests (~1M checks)
tests/nested/run.sh [workdir]   # headless nested gnome-shell, 2 virtual monitors
```

`run.sh` uses a private D-Bus session, a private dconf database and a private
extensions dir, so it never touches the real session or its settings. The
driver extension in `tests/nested/` simulates pointer and keys and checks what
each monitor shows, what is painted, and which window has focus.

## Limitations

- **Disabling** (or uninstalling) restores `workspaces-only-on-primary`. If
  that was `true`, mutter makes all secondary-monitor windows sticky, so every
  window from every virtual workspace on those monitors shows at once.
  Re-enabling puts them all on the current workspace. Windows on the primary
  monitor stay on their physical workspaces. The extension stays enabled on
  the lock screen (`session-modes`), so locking does not do this.
- All monitors have the same number of workspaces. A monitor can step into
  workspaces that are empty for it but used on another monitor.
- The overview and its thumbnails show physical workspaces. They are ordered
  for the monitor under the pointer when the overview opens. Clicking or
  dragging there is safe, but switching inside the overview may make other
  monitors' workspace strips slide.
- Activations that start inside mutter's C code with no JS caller (e.g. an
  app raising itself via xdg-activation) are resolved after the fact. The
  activated window's monitor switches, using the same flicker-free path.
- When monitors are added or removed, every monitor's numbering resets to the
  physical order. No window is lost, but windows from a removed monitor join
  the remaining monitor's workspaces with the same physical index.
- A window spanning two monitors belongs to the monitor holding most of it.
  Transient dialogs follow their parent.
- `KEYBOARD_INITIATOR` and debug logging are constants and environment
  variables (`INDEPENDENT_WORKSPACES_DEBUG=1`), not a settings UI.
