"""Press-and-hold accent state machine (no IBus/GI dependency, unit-testable).

Design: commit-on-press.
  * A letter press is consumed and the letter is committed immediately, so
    normal typing has zero latency, no preedit underline flicker, and
    rolled/overlapping keystrokes keep their order.  Because the client never
    sees the press, it never auto-repeats it (macOS behaviour).
  * If the letter has variants, a one-shot timer starts; release cancels it.
  * When it fires, the menu is shown.  Choosing a variant asks the sink to
    replace the just-committed base letter (sink decides how: delete
    surrounding text, or a forwarded BackSpace).

Deferred mode (sink.can_replace() is False, e.g. terminals, which give the
IME no surrounding text and drop forwarded BackSpaces on GNOME Wayland):
  * An accentable letter is NOT committed on press.  It is committed on
    release, or right before the next key press (keeps rollover order).
  * While the menu is open the letter is shown as preedit; choosing a
    variant commits the variant instead, so nothing ever needs deleting.
"""

# --- X keysyms --------------------------------------------------------------
KEY_space = 0x020
KEY_BackSpace = 0xff08
KEY_Return = 0xff0d
KEY_Escape = 0xff1b
KEY_Left = 0xff51
KEY_Right = 0xff53
KEY_KP_Enter = 0xff8d
KEY_KP_Left = 0xff96
KEY_KP_Right = 0xff98
KEY_KP_1 = 0xffb1
KEY_KP_9 = 0xffb9

# --- IBus / GDK modifier masks ----------------------------------------------
SHIFT_MASK = 1 << 0
LOCK_MASK = 1 << 1
CONTROL_MASK = 1 << 2
MOD1_MASK = 1 << 3     # Alt
MOD2_MASK = 1 << 4     # NumLock
MOD3_MASK = 1 << 5
MOD4_MASK = 1 << 6     # Super (X11 style)
MOD5_MASK = 1 << 7     # AltGr / Level3
SUPER_MASK = 1 << 26
HYPER_MASK = 1 << 27
META_MASK = 1 << 28
RELEASE_MASK = 1 << 30

# Any of these held -> key is a shortcut, pass it straight through.
SHORTCUT_MODS = (CONTROL_MASK | MOD1_MASK | MOD3_MASK | MOD4_MASK |
                 MOD5_MASK | SUPER_MASK | HYPER_MASK | META_MASK)


def is_modifier_keysym(keyval):
    # Shift_L..Hyper_R (0xffe1-0xffee), ISO_Lock..ISO_Level5_Lock etc (0xfe01-0xfe13),
    # Mode_switch, Num_Lock
    return (0xffe1 <= keyval <= 0xffee or 0xfe01 <= keyval <= 0xfe13
            or keyval in (0xff7e, 0xff7f))


def keyval_to_letter(keyval):
    if 0x41 <= keyval <= 0x5a or 0x61 <= keyval <= 0x7a:
        return chr(keyval)
    return None


def digit_of(keyval):
    """1..9 for '1'..'9' / KP_1..KP_9, else None."""
    if 0x31 <= keyval <= 0x39:
        return keyval - 0x30
    if KEY_KP_1 <= keyval <= KEY_KP_9:
        return keyval - KEY_KP_1 + 1
    return None


def parse_table(raw):
    table = {}
    for k, v in raw.items():
        variants = v.split() if isinstance(v, str) else list(v)
        if len(k) == 1 and variants:
            table[k] = variants[:9]
    return table


class AccentMachine:
    """sink must provide:
        commit(text)
        replace_last(base, chosen)     replace the just-committed base char
        can_replace() -> bool          (optional) False = use deferred mode
        set_preedit(text)              (optional) "" clears it
        show_menu(variants, cursor)    cursor = -1 for "nothing highlighted"
        hide_menu()
        start_timer(ms, callback) -> handle
        cancel_timer(handle)
    """

    def __init__(self, sink, table, hold_delay_ms=500,
                 repeat_letters_without_variants=False):
        self.sink = sink
        self.table = parse_table(table)
        self.hold_delay_ms = int(hold_delay_ms)
        self.repeat_plain = bool(repeat_letters_without_variants)
        self.passthrough = False      # e.g. password fields

        self._down = set()            # keycodes whose press we consumed
        self._held_keycode = None     # letter waiting for long-press
        self._held_char = None
        self._timer = None
        self._menu = None             # dict(base, variants, cursor)
        self._deferred = None         # accentable letter not committed yet

    # -- public ---------------------------------------------------------------
    @property
    def menu_open(self):
        return self._menu is not None

    def process_key(self, keyval, keycode, state):
        """Return True if the key was consumed."""
        if state & RELEASE_MASK:
            if keycode in self._down:
                self._down.discard(keycode)
                if keycode == self._held_keycode:
                    self._cancel_hold()
                    if self._menu is None:
                        self._flush_deferred()
                return True
            return False

        if is_modifier_keysym(keyval):
            return False

        # Auto-repeat of a key whose press we consumed (X11 clients send these).
        if keycode in self._down and keycode != 0:
            return True

        if self._menu is not None:
            r = self._menu_key(keyval, state)
            if r is not None:
                return r
            self.close_menu()        # any other key: close, then handle normally

        self._cancel_hold()
        self._flush_deferred()      # keep order: pending letter before this key

        if self.passthrough or (state & SHORTCUT_MODS):
            return False
        ch = keyval_to_letter(keyval)
        if ch is None:
            return False
        variants = self.table.get(ch)
        if not variants and self.repeat_plain:
            return False

        self._down.add(keycode)
        if variants and not self._can_replace():
            self._deferred = ch
        else:
            self.sink.commit(ch)
        if variants:
            self._held_keycode = keycode
            self._held_char = ch
            self._timer = self.sink.start_timer(self.hold_delay_ms, self._on_timer)
        return True

    def select(self, index):
        """Pick variant `index` (0-based) from the open menu."""
        m = self._menu
        if m is None or not 0 <= index < len(m["variants"]):
            return False
        chosen = m["variants"][index]
        self.close_menu()
        if self._deferred is not None:
            self._deferred = None
            self._set_preedit("")
            self.sink.commit(chosen)
        else:
            self.sink.replace_last(m["base"], chosen)
        return True

    def close_menu(self):
        if self._menu is not None:
            self._menu = None
            self.sink.hide_menu()

    def reset(self):
        """Client reset (cursor moved by mouse etc.): close the menu.
        The base letter is already committed, so nothing is lost.  An
        in-flight hold timer is kept: the key may still be physically down.
        A deferred letter is committed so it is never lost."""
        self.close_menu()
        self._flush_deferred()

    def focus_out(self):
        self.close_menu()
        self._flush_deferred()
        self._cancel_hold()
        self._down.clear()

    # -- internals ------------------------------------------------------------
    def _can_replace(self):
        f = getattr(self.sink, "can_replace", None)
        return True if f is None else bool(f())

    def _set_preedit(self, text):
        f = getattr(self.sink, "set_preedit", None)
        if f is not None:
            f(text)

    def _flush_deferred(self):
        ch = self._deferred
        if ch is not None:
            self._deferred = None
            self._set_preedit("")
            self.sink.commit(ch)

    def _cancel_hold(self):
        if self._timer is not None:
            self.sink.cancel_timer(self._timer)
            self._timer = None
        self._held_keycode = None
        self._held_char = None

    def _on_timer(self):
        self._timer = None
        ch = self._held_char
        if ch is None or self._menu is not None:
            return False
        self._menu = {"base": ch, "variants": self.table[ch], "cursor": -1}
        if self._deferred is not None:
            self._set_preedit(self._deferred)
        self.sink.show_menu(self._menu["variants"], -1)
        return False

    def _menu_key(self, keyval, state):
        """Handle a press while the menu is open.  None = not a menu key."""
        if state & SHORTCUT_MODS:
            return None
        m = self._menu
        n = len(m["variants"])
        if keyval == KEY_Escape:
            self.close_menu()
            self._flush_deferred()
            return True
        d = digit_of(keyval)
        if d is not None:
            return True if self.select(d - 1) else None
        if keyval in (KEY_Right, KEY_KP_Right):
            m["cursor"] = 0 if m["cursor"] < 0 else (m["cursor"] + 1) % n
            self.sink.show_menu(m["variants"], m["cursor"])
            return True
        if keyval in (KEY_Left, KEY_KP_Left):
            m["cursor"] = n - 1 if m["cursor"] < 0 else (m["cursor"] - 1) % n
            self.sink.show_menu(m["variants"], m["cursor"])
            return True
        if keyval in (KEY_Return, KEY_KP_Enter, KEY_space) and m["cursor"] >= 0:
            self.select(m["cursor"])
            return True
        return None
