#!/usr/bin/python3
"""Unit tests for the state machine.  Run: /usr/bin/python3 -m unittest discover -s tests"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import core  # noqa: E402
from core import RELEASE_MASK, SHIFT_MASK, CONTROL_MASK, SUPER_MASK, MOD1_MASK  # noqa: E402

ns = {}
exec(open(os.path.join(os.path.dirname(__file__), "..", "accents.py"), encoding="utf-8").read(), ns)
TABLE = ns["ACCENTS"]

# keycodes (evdev) - only need to be distinct
KC = {c: 100 + i for i, c in enumerate("abcdefghijklmnopqrstuvwxyz")}
KC_1, KC_SPACE, KC_ESC, KC_LEFT, KC_RIGHT, KC_RET, KC_BS, KC_SHIFT = 2, 57, 1, 105, 106, 28, 14, 42


class FakeSink:
    def __init__(self):
        self.text = ""
        self.menu = None          # (variants, cursor) or None
        self.timers = {}
        self.next_id = 1

    def commit(self, t):
        self.text += t

    def replace_last(self, base, chosen):
        assert self.text.endswith(base), (self.text, base)
        self.text = self.text[:-1] + chosen

    def show_menu(self, variants, cursor):
        self.menu = (list(variants), cursor)

    def hide_menu(self):
        self.menu = None

    def start_timer(self, ms, cb):
        i = self.next_id
        self.next_id += 1
        self.timers[i] = cb
        return i

    def cancel_timer(self, h):
        del self.timers[h]

    def fire(self):
        for h, cb in list(self.timers.items()):
            del self.timers[h]
            cb()


class Base(unittest.TestCase):
    def setUp(self, **kw):
        self.s = FakeSink()
        self.m = core.AccentMachine(self.s, TABLE, 500, **kw)
        self.passed = []

    def key(self, keyval, keycode, state=0):
        if isinstance(keyval, str):
            keyval = ord(keyval)
        r = self.m.process_key(keyval, keycode, state)
        if not r and not state & RELEASE_MASK and keyval < 0x100:
            # emulate the app typing a passed-through printable key
            self.s.text += chr(keyval)
        if not r:
            self.passed.append((keyval, state & RELEASE_MASK))
        return r

    def press(self, ch, state=0):
        return self.key(ch, KC[ch.lower()], state)

    def release(self, ch, state=0):
        return self.key(ch, KC[ch.lower()], state | RELEASE_MASK)

    def tap(self, ch, state=0):
        self.press(ch, state)
        self.release(ch, state)

    def hold(self, ch, state=0):
        self.press(ch, state)
        self.s.fire()


class TypingTests(Base):
    def test_plain_typing(self):
        for c in "hello":
            self.tap(c)
        self.assertEqual(self.s.text, "hello")
        self.assertEqual(self.s.timers, {})
        self.assertIsNone(self.s.menu)

    def test_rolled_keys_keep_order(self):
        # a down, b down, a up, b up
        self.press("a"); self.press("b"); self.release("a"); self.release("b")
        self.assertEqual(self.s.text, "ab")
        self.assertIsNone(self.s.menu)
        self.assertEqual(self.s.timers, {})

    def test_release_consumed_for_consumed_press(self):
        self.assertTrue(self.press("a"))
        self.assertTrue(self.release("a"))

    def test_autorepeat_presses_swallowed(self):
        self.press("k")
        for _ in range(5):
            self.assertTrue(self.press("k"))
        self.release("k")
        self.assertEqual(self.s.text, "k")

    def test_no_variants_no_menu(self):
        self.press("k")
        self.assertEqual(self.s.timers, {})
        self.assertIsNone(self.s.menu)

    def test_non_letters_pass_through(self):
        for kv in (core.KEY_BackSpace, core.KEY_space, core.KEY_Left, ord("1"), ord(",")):
            self.assertFalse(self.key(kv, 50))
            self.assertFalse(self.key(kv, 50, RELEASE_MASK))

    def test_shortcuts_pass_through(self):
        for mod in (CONTROL_MASK, MOD1_MASK, SUPER_MASK, CONTROL_MASK | SHIFT_MASK):
            self.assertFalse(self.press("c", mod))
            self.assertFalse(self.release("c", mod))
        self.assertEqual(self.s.timers, {})

    def test_password_passthrough(self):
        self.m.passthrough = True
        self.assertFalse(self.press("a"))
        self.assertEqual(self.s.timers, {})

    def test_modifier_key_does_not_cancel_hold(self):
        self.press("a")
        self.key(0xffe1, KC_SHIFT)  # Shift_L
        self.s.fire()
        self.assertIsNotNone(self.s.menu)

    def test_other_key_cancels_hold(self):
        self.press("a")
        self.key(core.KEY_space, KC_SPACE)
        self.s.fire()
        self.assertIsNone(self.s.menu)

    def test_repeat_option(self):
        self.setUp(repeat_letters_without_variants=True)
        self.assertFalse(self.press("k"))
        self.assertTrue(self.press("a"))


class MenuTests(Base):
    def test_hold_opens_menu(self):
        self.hold("a")
        self.assertEqual(self.s.text, "a")
        self.assertEqual(self.s.menu, ("à á â ä æ ã å ā".split(), -1))

    def test_release_before_delay_no_menu(self):
        self.press("u"); self.release("u")
        self.s.fire()
        self.assertIsNone(self.s.menu)
        self.assertEqual(self.s.text, "u")

    def test_menu_stays_after_release(self):
        self.hold("u")
        self.release("u")
        self.assertIsNotNone(self.s.menu)

    def test_number_selects(self):
        self.s.text = "x"
        self.hold("u"); self.release("u")
        self.assertTrue(self.key(ord("2"), KC_1 + 1))
        self.assertEqual(self.s.text, "xü")
        self.assertIsNone(self.s.menu)
        # release of digit: we did not track it -> passes through, harmless
        self.key(ord("2"), KC_1 + 1, RELEASE_MASK)
        self.assertEqual(self.s.text, "xü")

    def test_number_while_still_holding(self):
        self.hold("o")
        self.key(ord("2"), KC_1 + 1)
        self.assertTrue(self.release("o"))
        self.assertEqual(self.s.text, "ö")

    def test_keypad_number(self):
        self.hold("s")
        self.key(core.KEY_KP_1, 79)
        self.assertEqual(self.s.text, "ß")

    def test_out_of_range_number_closes_and_types(self):
        self.hold("s")
        self.assertFalse(self.key(ord("9"), 10))
        self.assertIsNone(self.s.menu)
        self.assertEqual(self.s.text, "s9")

    def test_arrows_and_return(self):
        self.hold("a"); self.release("a")
        self.key(core.KEY_Right, KC_RIGHT)
        self.assertEqual(self.s.menu[1], 0)
        self.key(core.KEY_Right, KC_RIGHT)
        self.key(core.KEY_Right, KC_RIGHT)
        self.key(core.KEY_Right, KC_RIGHT)
        self.assertEqual(self.s.menu[1], 3)
        self.assertTrue(self.key(core.KEY_Return, KC_RET))
        self.assertEqual(self.s.text, "ä")

    def test_left_wraps_and_space_selects(self):
        self.hold("a"); self.release("a")
        self.key(core.KEY_Left, KC_LEFT)
        self.assertEqual(self.s.menu[1], 7)
        self.assertTrue(self.key(core.KEY_space, KC_SPACE))
        self.assertEqual(self.s.text, "ā")

    def test_space_without_highlight_closes_and_types_space(self):
        self.hold("e"); self.release("e")
        self.assertFalse(self.key(core.KEY_space, KC_SPACE))
        self.assertIsNone(self.s.menu)
        self.assertEqual(self.s.text, "e ")

    def test_escape_keeps_base(self):
        self.hold("e"); self.release("e")
        self.assertTrue(self.key(core.KEY_Escape, KC_ESC))
        self.assertIsNone(self.s.menu)
        self.assertEqual(self.s.text, "e")

    def test_other_letter_closes_and_types(self):
        self.hold("e"); self.release("e")
        self.assertTrue(self.press("x"))
        self.assertIsNone(self.s.menu)
        self.assertEqual(self.s.text, "ex")

    def test_same_letter_again_after_release(self):
        self.hold("e"); self.release("e")
        self.press("e")
        self.assertIsNone(self.s.menu)
        self.assertEqual(self.s.text, "ee")
        self.s.fire()
        self.assertIsNotNone(self.s.menu)   # second hold opens a new menu

    def test_repeats_while_menu_open_swallowed(self):
        self.hold("a")
        for _ in range(10):
            self.assertTrue(self.press("a"))
        self.assertIsNotNone(self.s.menu)
        self.assertEqual(self.s.text, "a")

    def test_shift_uppercase(self):
        self.hold("A", SHIFT_MASK)
        self.assertEqual(self.s.menu[0][3], "Ä")
        self.key(ord("4"), 5)
        self.assertEqual(self.s.text, "Ä")

    def test_uppercase_s_matches_macos(self):
        self.hold("S", SHIFT_MASK)
        self.assertEqual(self.s.menu[0], ["Ś", "Š"])

    def test_click(self):
        self.hold("u")
        self.assertTrue(self.m.select(1))
        self.assertEqual(self.s.text, "ü")
        self.assertFalse(self.m.select(0))  # menu closed

    def test_ctrl_closes_menu_and_passes(self):
        self.hold("a"); self.release("a")
        self.assertFalse(self.press("c", CONTROL_MASK))
        self.assertIsNone(self.s.menu)

    def test_backspace_closes_and_passes(self):
        self.hold("a"); self.release("a")
        self.assertFalse(self.key(core.KEY_BackSpace, KC_BS))
        self.assertIsNone(self.s.menu)

    def test_focus_out(self):
        self.press("a")
        self.m.focus_out()
        self.assertEqual(self.s.timers, {})
        self.s.fire()
        self.assertIsNone(self.s.menu)
        self.assertEqual(self.s.text, "a")
        # stray release after focus change passes through
        self.assertFalse(self.release("a"))

    def test_reset_closes_menu_keeps_letter(self):
        self.hold("a")
        self.m.reset()
        self.assertIsNone(self.s.menu)
        self.assertEqual(self.s.text, "a")

    def test_reset_keeps_hold_timer(self):
        self.press("a")
        self.m.reset()
        self.s.fire()
        self.assertIsNotNone(self.s.menu)

    def test_german_all(self):
        for ch, idx, want in (("a", 4, "ä"), ("o", 2, "ö"), ("u", 2, "ü"), ("s", 1, "ß"),
                              ("A", 4, "Ä"), ("O", 2, "Ö"), ("U", 2, "Ü")):
            self.setUp()
            st = SHIFT_MASK if ch.isupper() else 0
            self.hold(ch, st); self.release(ch, st)
            self.key(ord(str(idx)), 2 + idx)
            self.assertEqual(self.s.text, want)


class TableTests(unittest.TestCase):
    def test_table_matches_macos(self):
        t = core.parse_table(TABLE)
        self.assertEqual(t["e"], "è é ê ë ē ė ę".split())
        self.assertEqual(t["o"], "ô ö ò ó œ ø ō õ".split())
        self.assertEqual(t["s"], ["ß", "ś", "š"])
        for k, v in t.items():
            self.assertLessEqual(len(v), 9)
            if k.islower() and k != "s":
                self.assertEqual([x.upper() for x in v], t[k.upper()])


if __name__ == "__main__":
    unittest.main()


class TermSink(FakeSink):
    """Client without surrounding text (terminal): deferred mode."""
    def __init__(self):
        super().__init__()
        self.preedit = ""

    def can_replace(self):
        return False

    def set_preedit(self, t):
        self.preedit = t

    def replace_last(self, base, chosen):
        raise AssertionError("deferred mode must never replace")


class Deferred(Base):
    def setUp(self):
        self.s = TermSink()
        self.m = core.AccentMachine(self.s, TABLE, 500)
        self.passed = []

    def test_tap_commits_on_release(self):
        self.press("a")
        self.assertEqual(self.s.text, "")
        self.release("a")
        self.assertEqual(self.s.text, "a")

    def test_plain_letter_immediate(self):
        self.press("k")
        self.assertEqual(self.s.text, "k")

    def test_rollover_keeps_order(self):
        self.press("a")
        self.press("k")
        self.release("a")
        self.release("k")
        self.assertEqual(self.s.text, "ak")

    def test_rollover_two_accentables(self):
        self.press("u")
        self.press("e")
        self.release("u")
        self.release("e")
        self.assertEqual(self.s.text, "ue")

    def test_hold_select_digit(self):
        self.s.text = "x"
        self.press("a"); self.s.fire()
        self.assertEqual(self.s.preedit, "a")
        self.release("a")
        self.assertEqual(self.s.text, "x")       # still pending while menu open
        self.key("4", KC_1 + 3)
        self.assertEqual(self.s.text, "xä")
        self.assertEqual(self.s.preedit, "")
        self.assertIsNone(self.s.menu)

    def test_hold_escape_keeps_base(self):
        self.press("u"); self.s.fire(); self.release("u")
        self.key(core.KEY_Escape, KC_ESC)
        self.assertEqual(self.s.text, "u")
        self.assertEqual(self.s.preedit, "")

    def test_hold_other_key_types_base_then_key(self):
        self.press("o"); self.s.fire(); self.release("o")
        self.press("k")
        self.assertEqual(self.s.text, "ok")

    def test_hold_arrow_space(self):
        self.press("s"); self.s.fire(); self.release("s")
        self.key(core.KEY_Right, KC_RIGHT)
        self.key(core.KEY_space, KC_SPACE)
        self.assertEqual(self.s.text, "ß")

    def test_shift_upper(self):
        self.press("U", SHIFT_MASK); self.s.fire(); self.release("U", SHIFT_MASK)
        self.key("2", KC_1 + 1)
        self.assertEqual(self.s.text, "Ü")

    def test_focus_out_commits_pending(self):
        self.press("a"); self.s.fire()
        self.m.focus_out()
        self.assertEqual(self.s.text, "a")
        self.assertIsNone(self.s.menu)

    def test_ctrl_shortcut_while_held(self):
        self.press("a")
        r = self.key("c", KC["c"], CONTROL_MASK)
        self.assertFalse(r)
        self.assertTrue(self.s.text.startswith("a"))
