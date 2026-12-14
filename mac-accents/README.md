# mac-accents

macOS-style press-and-hold accent menu for GNOME (Wayland), as an IBus engine
"English (macOS accents)" on the US layout.

Hold `a` and a menu `à á â ä æ ã å ā` pops up, numbered 1-8. Press a number,
use ←/→ then Space/Return, or click. Esc keeps the plain letter. Any other key
closes the menu and is typed normally. Holding Shift gives capitals. Letters
don't auto-repeat (same as macOS). Other keys repeat as usual. Ctrl/Alt/Super
shortcuts and password fields pass straight through.

## Install / uninstall

    ./install.sh      # asks for sudo once to copy the IBus component XML
    ./uninstall.sh

Then press Super+Space (or use the top-bar menu) to switch to **English (macOS accents)**.

## Configure

Edit `~/.config/mac-accents/accents.py`, then run `ibus restart`:

* `ACCENTS`: the variant lists per letter, in menu order
* `HOLD_DELAY_MS`: how long to hold before the menu appears (`None` = GNOME's key-repeat delay)
* `REPEAT_LETTERS_WITHOUT_VARIANTS`: set to `True` to let e.g. `j`/`k` auto-repeat

Engine log: `~/.cache/mac-accents/engine.log`.

## How it works

`core.py` is the state machine and has no dependency on IBus. `engine.py` connects it to IBus.

* On key press, a letter is committed right away and the key event is consumed.
  Typing has no added latency, no preedit underline and keeps its order. The app
  never sees the key press, so it can't auto-repeat it.
* A timer starts on press and is cancelled on release. If it fires, the engine
  shows the variants as an IBus lookup table, which GNOME Shell draws as the popup.
* To replace the letter, the engine uses `delete_surrounding_text` when the app
  reports surrounding text and the character before the cursor is the base
  letter. Otherwise (e.g. in terminals) it forwards a real BackSpace and commits
  the accented character 40 ms later.

## Tests

    /usr/bin/python3 -m unittest discover -s tests   # state machine
    tests/run_isolated.sh                            # real ibus-daemon, private D-Bus session
