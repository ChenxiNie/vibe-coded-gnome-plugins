#!/usr/bin/python3
"""IBus engine: macOS-style press-and-hold accent menu on a US layout.

  engine.py --ibus      started by ibus-daemon (via the component XML)
"""
import logging
import os
import sys

import gi
gi.require_version("IBus", "1.0")
from gi.repository import GLib, GObject, IBus  # noqa: E402

HERE = os.path.dirname(os.path.realpath(__file__))
sys.path.insert(0, HERE)
import core  # noqa: E402

ENGINE_NAME = "mac-accents"
BUS_NAME = "org.freedesktop.IBus.MacAccents"
USER_CONFIG = os.path.join(GLib.get_user_config_dir(), "mac-accents", "accents.py")
KEYCODE_BACKSPACE = 14          # evdev KEY_BACKSPACE
BACKSPACE_COMMIT_DELAY_MS = 40  # let a forwarded BackSpace land before committing
# Mutter's text-input-v3 sends commit_string immediately but the matching
# `done` from an idle; the client keeps only the LAST commit_string before a
# `done`.  Two commits arriving back-to-back (fast typing / key rollover) would
# therefore swallow the first one.  So never send two commits closer than
# this; anything typed in between is merged into one commit.
COMMIT_GAP_MS = 15

log = logging.getLogger("mac-accents")


def load_config():
    cfg = {}
    for path in (USER_CONFIG, os.path.join(HERE, "accents.py")):
        if os.path.exists(path):
            try:
                with open(path, encoding="utf-8") as f:
                    exec(compile(f.read(), path, "exec"), cfg)
                log.info("config: %s", path)
                break
            except Exception:
                log.exception("bad config %s, trying next", path)
                cfg = {}
    delay = cfg.get("HOLD_DELAY_MS")
    if delay is None:
        delay = 500
        try:
            from gi.repository import Gio
            delay = Gio.Settings.new("org.gnome.desktop.peripherals.keyboard").get_uint("delay")
        except Exception:
            pass
    return dict(table=cfg.get("ACCENTS", {}),
                hold_delay_ms=max(50, int(delay)),
                repeat_letters_without_variants=cfg.get("REPEAT_LETTERS_WITHOUT_VARIANTS", False))


CONFIG = None


class MacAccentsEngine(IBus.Engine):
    __gtype_name__ = "MacAccentsEngine"

    def __init__(self, bus, object_path):
        super().__init__(connection=bus.get_connection(), object_path=object_path)
        self._caps = 0
        self._purpose = 0
        self._surr = ("", 0, 0)
        self._surr_seq = 0          # bumps on every surrounding-text update
        self._commit_seq = -1       # _surr_seq when the last letter was committed
        self._pending = None        # (timer id, text) delayed commit after BackSpace
        self._outbuf = ""           # text waiting to be committed (coalescing)
        self._out_timer = None
        self._last_commit_ms = -10**9
        self._table = IBus.LookupTable.new(10, 0, False, False)
        self._table.set_orientation(IBus.Orientation.HORIZONTAL)
        self.m = core.AccentMachine(self, **CONFIG)

    # ---- sink interface used by core.AccentMachine -------------------------
    def commit(self, text):
        self._outbuf += text
        if self._out_timer is not None:
            return
        wait = self._last_commit_ms + COMMIT_GAP_MS - GLib.get_monotonic_time() // 1000
        if wait <= 0:
            self._send_out()
        else:
            self._out_timer = GLib.timeout_add(wait, self._on_out_timer)

    def _on_out_timer(self):
        self._out_timer = None
        self._send_out()
        return False

    def _send_out(self):
        if self._out_timer is not None:
            GLib.source_remove(self._out_timer)
            self._out_timer = None
        if self._outbuf:
            text, self._outbuf = self._outbuf, ""
            self._raw_commit(text)

    def _raw_commit(self, text):
        self.commit_text(IBus.Text.new_from_string(text))
        self._last_commit_ms = GLib.get_monotonic_time() // 1000
        self._commit_seq = self._surr_seq

    def can_replace(self):
        # Only apps that report surrounding text can have a committed letter
        # replaced reliably; forwarded BackSpace is dropped by GNOME Wayland
        # in some clients (e.g. VTE terminals), so those use deferred mode.
        return bool(self._caps & IBus.Capabilite.SURROUNDING_TEXT
                    and self._purpose != getattr(IBus.InputPurpose, "TERMINAL", -1))

    def set_preedit(self, text):
        if text:
            self.update_preedit_text(IBus.Text.new_from_string(text), len(text), True)
        else:
            self.hide_preedit_text()
            self.update_preedit_text(IBus.Text.new_from_string(""), 0, False)

    def replace_last(self, base, chosen):
        text, cursor, anchor = self._surr
        surrounding_ok = (
            self._caps & IBus.Capabilite.SURROUNDING_TEXT
            and self._surr_seq > self._commit_seq      # updated after our commit
            and cursor == anchor and cursor >= 1
            and text[cursor - 1:cursor] == base
            and self._purpose != getattr(IBus.InputPurpose, "TERMINAL", -1))
        log.info("replace_last base=%r chosen=%r caps=%#x surr=%r seq=%d commit_seq=%d purpose=%s -> %s",
                 base, chosen, self._caps, self._surr, self._surr_seq, self._commit_seq,
                 self._purpose, "surrounding" if surrounding_ok else "backspace")
        self._send_out()
        if surrounding_ok:
            # delete + commit must land in the same `done` batch: send directly
            self.delete_surrounding_text(-1, 1)
            self._raw_commit(chosen)
            return
        # Fallback (terminals, apps without surrounding text): real BackSpace.
        self.forward_key_event(IBus.KEY_BackSpace, KEYCODE_BACKSPACE, 0)
        self.forward_key_event(IBus.KEY_BackSpace, KEYCODE_BACKSPACE,
                               IBus.ModifierType.RELEASE_MASK)
        self._flush_pending()
        tid = GLib.timeout_add(BACKSPACE_COMMIT_DELAY_MS, self._on_pending_timer)
        self._pending = (tid, chosen)

    def show_menu(self, variants, cursor):
        t = self._table
        t.clear()
        for i, v in enumerate(variants):
            t.append_candidate(IBus.Text.new_from_string(v))
            t.set_label(i, IBus.Text.new_from_string(str(i + 1)))
        t.set_cursor_visible(cursor >= 0)
        t.set_cursor_pos(max(cursor, 0))
        self.update_lookup_table(t, True)

    def hide_menu(self):
        self.hide_lookup_table()

    def start_timer(self, ms, callback):
        return GLib.timeout_add(ms, callback)

    def cancel_timer(self, handle):
        GLib.source_remove(handle)

    # ---- helpers ---------------------------------------------------------------
    def _flush_pending(self, from_timer=False):
        if self._pending is not None:
            tid, text = self._pending
            self._pending = None
            if not from_timer:
                GLib.source_remove(tid)
            self.commit(text)

    def _on_pending_timer(self):
        self._flush_pending(from_timer=True)
        return False

    # ---- IBus vfuncs ---------------------------------------------------------
    def do_process_key_event(self, keyval, keycode, state):
        try:
            if self._pending is not None:
                self._flush_pending()
            handled = self.m.process_key(keyval, keycode, state)
            if handled or not self._outbuf or state & IBus.ModifierType.RELEASE_MASK:
                return handled
            # A key is about to go to the app while our text is still queued.
            # Printable keys join the queue so order is kept and nothing is
            # swallowed; other keys (BackSpace, Return, shortcuts...) flush it.
            ch = IBus.keyval_to_unicode(keyval)
            if (ch and ch.isprintable() and not self.m.passthrough
                    and not state & core.SHORTCUT_MODS):
                self.commit(ch)
                return True
            self._send_out()
            return False
        except Exception:
            log.exception("process_key_event")
            return False

    def do_candidate_clicked(self, index, button, state):
        try:
            self.m.select(index)
        except Exception:
            log.exception("candidate_clicked")

    def do_set_capabilities(self, caps):
        self._caps = caps

    def do_set_content_type(self, purpose, hints):
        self._purpose = purpose
        self.m.passthrough = purpose in (IBus.InputPurpose.PASSWORD, IBus.InputPurpose.PIN)
        if self.m.passthrough:
            self.m.focus_out()

    def do_set_surrounding_text(self, text, cursor, anchor):
        try:
            IBus.Engine.do_set_surrounding_text(self, text, cursor, anchor)
        except Exception:
            pass
        self._surr = (text.get_text() if text else "", cursor, anchor)
        self._surr_seq += 1

    def do_enable(self):
        # Tells clients this engine wants surrounding text (IBus docs).
        self.get_surrounding_text()

    def do_focus_in(self):
        self._surr = ("", 0, 0)
        self._surr_seq += 1
        self.get_surrounding_text()

    def do_focus_out(self):
        self._flush_pending()
        self._send_out()
        self.m.focus_out()

    def do_reset(self):
        self._flush_pending()
        self._send_out()
        self.m.reset()

    def do_disable(self):
        self._flush_pending()
        self._send_out()
        self.m.focus_out()


def main():
    global CONFIG
    logging.basicConfig(level=logging.INFO, format="mac-accents: %(levelname)s %(message)s")
    try:  # ibus-daemon may discard engine stderr; keep a small per-run log file
        logdir = os.path.join(GLib.get_user_cache_dir(), "mac-accents")
        os.makedirs(logdir, exist_ok=True)
        fh = logging.FileHandler(os.path.join(logdir, "engine.log"), mode="w", encoding="utf-8")
        fh.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
        log.addHandler(fh)
    except OSError:
        pass
    CONFIG = load_config()
    IBus.init()
    bus = IBus.Bus()
    if not bus.is_connected():
        log.error("cannot connect to ibus-daemon")
        sys.exit(1)
    loop = GLib.MainLoop()
    bus.connect("disconnected", lambda *_: loop.quit())

    factory = IBus.Factory.new(bus.get_connection())
    counter = [0]

    def create_engine(_factory, name):
        counter[0] += 1
        log.info("create engine #%d", counter[0])
        return MacAccentsEngine(bus, "/org/freedesktop/IBus/Engine/MacAccents/%d" % counter[0])

    factory.connect("create-engine", create_engine)
    factory.add_engine(ENGINE_NAME, GObject.type_from_name("MacAccentsEngine"))

    bus.request_name(BUS_NAME, 0)
    log.info("started (hold delay %d ms)", CONFIG["hold_delay_ms"])
    loop.run()


if __name__ == "__main__":
    main()
