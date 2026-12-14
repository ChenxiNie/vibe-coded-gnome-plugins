#!/usr/bin/python3
"""End-to-end check against the live ibus-daemon, using a private input
context (does NOT change the desktop's active engine).

Run it via tests/run_isolated.sh (private daemon + private D-Bus session).
"""
import sys

import gi
gi.require_version("IBus", "1.0")
from gi.repository import GLib, IBus

R = IBus.ModifierType.RELEASE_MASK
S = IBus.ModifierType.SHIFT_MASK
KC = {"e": 18, "a": 30, "o": 24, "u": 22, "s": 31, "k": 37, "2": 3, "4": 5, "1": 2, "c": 46}

IBus.init()
bus = IBus.Bus()
ctx = bus.create_input_context("mac-accents-test")
ctx.set_capabilities(IBus.Capabilite.PREEDIT_TEXT | IBus.Capabilite.LOOKUP_TABLE |
                     IBus.Capabilite.FOCUS | IBus.Capabilite.SURROUNDING_TEXT)
events = []
buf = {"text": ""}


def on_commit(_c, t):
    buf["text"] += t.get_text()
    events.append(("commit", t.get_text()))
    ctx.set_surrounding_text(IBus.Text.new_from_string(buf["text"]), len(buf["text"]), len(buf["text"]))


def on_delete(_c, off, n):
    events.append(("delete", off, n))
    t = buf["text"]
    i = len(t) + off
    buf["text"] = t[:i] + t[i + n:]
    ctx.set_surrounding_text(IBus.Text.new_from_string(buf["text"]), len(buf["text"]), len(buf["text"]))


def on_forward(_c, kv, kc, st):
    events.append(("forward", kv, st))
    if kv == IBus.KEY_BackSpace and not st & R:
        buf["text"] = buf["text"][:-1]


def on_table(_c, table, visible):
    events.append(("table", [table.get_candidate(i).get_text()
                             for i in range(table.get_number_of_candidates())],
                   table.get_cursor_pos() if table.is_cursor_visible() else -1))


ctx.connect("commit-text", on_commit)
ctx.connect("delete-surrounding-text", on_delete)
ctx.connect("forward-key-event", on_forward)
ctx.connect("update-lookup-table", on_table)
ctx.connect("hide-lookup-table", lambda *_: events.append(("hide",)))
ctx.focus_in()
ctx.set_engine("mac-accents")
ctx.set_surrounding_text(IBus.Text.new_from_string(""), 0, 0)


def pump(ms=0):
    end = GLib.get_monotonic_time() + ms * 1000
    ctxm = GLib.MainContext.default()
    while True:
        while ctxm.pending():
            ctxm.iteration(False)
        if GLib.get_monotonic_time() >= end:
            break
        ctxm.iteration(False)
        GLib.usleep(5000)


def key(kv, kc, st=0):
    r = ctx.process_key_event(kv, kc, st)
    pump(20)
    return r


fails = 0


def check(name, cond):
    global fails
    print(("PASS " if cond else "FAIL ") + name)
    fails += not cond


pump(300)
e = ctx.get_engine()
check("engine active on test context", e is not None and e.get_name() == "mac-accents")

# fast tap
key(ord("k"), KC["k"]); key(ord("k"), KC["k"], R)
check("tap k commits k", buf["text"] == "k")

# hold a -> menu, press 4 -> ä via delete-surrounding
key(ord("a"), KC["a"]); pump(700)
check("menu shown", any(ev[0] == "table" and ev[1][3] == "ä" for ev in events))
key(ord("a"), KC["a"], R)
key(ord("4"), KC["4"]); pump(100)
check("4 -> ä replaces a (got %r)" % buf["text"], buf["text"] == "kä")
check("used delete_surrounding_text", ("delete", -1, 1) in events)

# hold Shift+u, arrows + Return
key(ord("U"), KC["u"], S); pump(700)
key(IBus.KEY_Right, 106); key(IBus.KEY_Right, 106)
check("cursor moved", events[-1][0] == "table" and events[-1][2] == 1)
key(IBus.KEY_Return, 28); pump(100)
key(ord("U"), KC["u"], S | R)
check("Shift+U -> Ü (got %r)" % buf["text"], buf["text"] == "käÜ")

# Esc keeps base
key(ord("s"), KC["s"]); pump(700); key(IBus.KEY_Escape, 1); key(ord("s"), KC["s"], R)
check("Esc keeps s (got %r)" % buf["text"], buf["text"] == "käÜs")

# Ctrl+C passes through
check("Ctrl+c not consumed", not key(ord("c"), KC["c"], IBus.ModifierType.CONTROL_MASK))

# no surrounding capability (terminal) -> deferred mode: never forwards BackSpace
ctx.set_capabilities(IBus.Capabilite.PREEDIT_TEXT | IBus.Capabilite.LOOKUP_TABLE |
                     IBus.Capabilite.FOCUS)
pump(50)
key(ord("o"), KC["o"]); pump(700); key(ord("2"), KC["2"]); pump(150)
key(ord("o"), KC["o"], R)
check("deferred: no BackSpace forwarded", not any(ev[0] == "forward" and ev[1] == IBus.KEY_BackSpace for ev in events))
check("deferred: o -> ö (got %r)" % buf["text"], buf["text"] == "käÜsö")

# fast typing: rollover of accentable + plain letters must not lose any char
start = buf["text"]
for a, b in (("u", "s"), ("s", "e"), ("e", "a")):
    key(ord(a), KC[a]); key(ord(b), KC[b])
    key(ord(a), KC[a], R); key(ord(b), KC[b], R)
pump(100)
check("fast rollover keeps all chars (got %r)" % buf["text"][len(start):], buf["text"][len(start):] == "usseea")

# password field: everything passes through
ctx.set_content_type(IBus.InputPurpose.PASSWORD, 0); pump(50)
check("password field: a not consumed", not key(ord("a"), KC["a"]))
key(ord("a"), KC["a"], R)
ctx.set_content_type(IBus.InputPurpose.FREE_FORM, 0); pump(50)
check("normal field again: a consumed", key(ord("a"), KC["a"]))
key(ord("a"), KC["a"], R)

ctx.focus_out()
ctx.destroy()
print("FAILED %d" % fails if fails else "ALL PASSED")
sys.exit(1 if fails else 0)
