# Three Finger Drag (GNOME Shell 50, Wayland)

macOS-style three-finger drag. Three fingers moving = left button held + pointer
follows the fingers. Lift and re-place three fingers within the grace period
(default 600 ms) to keep dragging. GNOME's workspace/overview swipes move to
four fingers.

## Install

    ./install.sh

On Wayland the shell only discovers new extensions at login: log out/in, then
`gnome-extensions enable three-finger-drag@chenxi` (or use the Extensions app).
Settings: `gnome-extensions prefs three-finger-drag@chenxi`.

## How it works

- A `Clutter.Event.add_filter()` hook sees every input event before the stage
  dispatches it (before actors, capture handlers and grabs). Every 3-finger
  `TOUCHPAD_SWIPE` is consumed there, so GNOME's `SwipeTracker`s never see it.
  They accept `finger_count >= 3`, so 4-finger swipes keep working unchanged.
- The drag is a Clutter virtual pointer on the default seat (real BTN_LEFT
  press/release plus relative motion), so apps and Mutter (title-bar move, DnD,
  text selection, sliders) treat it as a normal click-and-hold.
- Motion uses libinput's accelerated gesture delta (the average of the fingers'
  movement), so it moves about as far as the same motion with one finger.

## What ends the drag

- the grace period runs out after all fingers are lifted
- one finger moves more than `one-finger-cancel-distance` during the grace period
- a one-finger rest (libinput hold), another button (for example a two-finger tap/right click), a pinch, or a 4-finger swipe
- a new two-finger scroll after all fingers were lifted

3 -> 2 fingers mid-drag keeps dragging (the two-finger scroll is turned back into
pointer motion). 3 -> 1 finger ends the drag once the finger moves.

## Limitations

- **A one-finger tap or physical click during the grace period can't be
  detected.** Mutter ignores a second press of a button that is already held
  on the seat, so the press never reaches the shell. The drag still ends when
  the grace period runs out, and you never get a stray extra click.
- Mutter passes events to Wayland clients before extension filters run, so the
  focused app also receives the raw 3-finger swipe (apps almost never use it).
  During the 3 -> 2 finger continuation it also receives the two-finger scroll.
- There is no access to raw finger contacts, so finger-count changes come from
  libinput's gesture END (all fingers lifted) vs CANCEL (finger count changed).

## Settings (`org.gnome.shell.extensions.three-finger-drag`)

| key | default | meaning |
|---|---|---|
| grace-period-ms | 600 | how long the drag survives after lifting fingers |
| speed | 1.0 | multiplier on the drag motion |
| start-threshold | 2.0 | unaccelerated px of movement before the button is pressed |
| one-finger-cancel-distance | 12 | one-finger px during grace that ends the drag |
| two-finger-continue | true | 3 -> 2 fingers keeps dragging |
| debug | false | log state changes (`journalctl --user -b -g three-finger-drag`) |
