// Integration-test driver, loaded only inside the throw-away nested shell
// started by tests/nested/run.sh. Prints "IWTEST {...}" lines.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const UUID = 'independent-workspaces@chenxi';
const sleep = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    r();
    return GLib.SOURCE_REMOVE;
}));
const out = o => console.log(`IWTEST ${JSON.stringify(o)}`);
let failed = 0;

function wins() {
    return global.get_window_actors().map(a => a.meta_window)
        .filter(w => w.get_window_type() === Meta.WindowType.NORMAL);
}
function byTitle(t) {
    return wins().find(w => w.get_title() === t);
}
function state() {
    const active = global.workspace_manager.get_active_workspace();
    const s = {};
    for (const m of Main.layoutManager.monitors) {
        s[m.index] = wins().filter(w => w.get_monitor() === m.index &&
            !w.minimized && (w.is_on_all_workspaces() || w.get_workspace() === active))
            .map(w => w.get_title()).sort().join('');
        // what is really painted (actor visibility after calc-showing)
        s[`painted${m.index}`] = wins().filter(w => w.get_monitor() === m.index &&
            w.get_compositor_private()?.visible).map(w => w.get_title()).sort().join('');
    }
    s.focus = global.display.focus_window?.get_title() ?? null;
    s.nws = global.workspace_manager.n_workspaces;
    s.active = active.index();
    return s;
}
function expect(step, exp) {
    const s = state();
    let ok = true;
    for (const [k, v] of Object.entries(exp)) {
        if (s[k] !== v)
            ok = false;
    }
    if (!ok)
        failed++;
    out({step, ok, expected: exp, got: s});
}

export default class Driver extends Extension {
    enable() {
        this._run().catch(e => {
            out({error: `${e}\n${e.stack}`});
        });
    }

    disable() {}

    async _run() {
        const seat = Clutter.get_default_backend().get_default_seat();
        const ptr = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        const kbd = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        const now = () => GLib.get_monotonic_time();
        const pointerTo = async idx => {
            const m = Main.layoutManager.monitors[idx];
            ptr.notify_absolute_motion(now(), m.x + m.width / 2, m.y + m.height / 2);
            await sleep(150);
            out({pointerTo: idx, pointer: global.get_pointer().slice(0, 2), current: global.display.get_current_monitor()});
        };
        const keys = async (...keyvals) => {
            for (const k of keyvals)
                kbd.notify_keyval(now(), k, Clutter.KeyState.PRESSED);
            await sleep(30);
            // sample the slide animation groups while it runs
            const groups = Main.wm._workspaceAnimation._switchData?.monitors
                ?.map(g => `${g.index}:${g._iwFrozen ? "frozen" : "slide"}:${g.opacity}:${g._container?.opacity}`) ?? null;
            for (const k of keyvals.reverse())
                kbd.notify_keyval(now(), k, Clutter.KeyState.RELEASED);
            await sleep(900);
            return groups;
        };

        for (let i = 0; i < 100 && !['A', 'B', 'C', 'D'].every(byTitle); i++)
            await sleep(200);
        await sleep(1000);
        Main.overview.hide();
        await sleep(1000);
        out({monitors: Main.layoutManager.monitors.map(m => [m.index, m.x, m.y, m.width, m.height]),
            onlyPrimary: new Gio.Settings({schema_id: 'org.gnome.mutter'}).get_boolean('workspaces-only-on-primary'),
            animations: Main.wm._shouldAnimate(),
            ext: Main.extensionManager.lookup(UUID)?.state,
            extError: `${Main.extensionManager.lookup(UUID)?.error ?? ''}`});

        const wsm = global.workspace_manager;
        const [A, B, C, D] = ['A', 'B', 'C', 'D'].map(byTitle);
        A.move_to_monitor(0); B.move_to_monitor(0);
        C.move_to_monitor(1); D.move_to_monitor(1);
        await sleep(300);
        B.change_workspace(wsm.get_workspace_by_index(1));
        D.change_workspace(wsm.get_workspace_by_index(1));
        await sleep(500);
        expect('setup', {0: 'A', 1: 'C'});

        await pointerTo(0);
        let g = await keys(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
        out({step: 'groups during switch on M0', groups: g});
        expect('M0 right', {0: 'B', 1: 'C', painted0: 'B', painted1: 'C', focus: 'B'});

        await pointerTo(1);
        g = await keys(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
        out({step: 'groups during switch on M1', groups: g});
        expect('M1 right', {0: 'B', 1: 'D', painted0: 'B', painted1: 'D', focus: 'D'});

        await pointerTo(0);
        await keys(Clutter.KEY_Super_L, Clutter.KEY_Page_Up);
        expect('M0 left', {0: 'A', 1: 'D', painted0: 'A', painted1: 'D', focus: 'A'});

        Main.activateWindow(C);
        await sleep(900);
        expect('activateWindow(C) (alt-tab/dock)', {0: 'A', 1: 'C', focus: 'C'});

        await pointerTo(1);
        await keys(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
        expect('M1 right again', {0: 'A', 1: 'D'});
        await keys(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
        expect('M1 right to empty', {0: 'A', 1: ''});

        await pointerTo(0);
        A.activate(global.get_current_time());
        await sleep(200);
        await keys(Clutter.KEY_Super_L, Clutter.KEY_Shift_L, Clutter.KEY_Page_Down);
        expect('move A right on M0', {0: 'AB', 1: '', focus: 'A'});

        // C-internal activation (no JS context): call the unpatched
        // Meta.Window.activate, which switches workspaces from C.
        const impl = Main.extensionManager.lookup(UUID)?.stateObj?._impl;
        const entry = impl?._patches.find(([o, n]) => o === Meta.Window.prototype && n === 'activate');
        if (entry) {
            await pointerTo(0);
            entry[2].call(C, global.display.get_current_time_roundtrip());
            await sleep(900);
            expect('C-path activate(C) [deferred]', {0: 'AB', 1: 'C', focus: 'C'});
        }

        // Overview thumbnail-like activation: plain Workspace.activate from
        // the pointer monitor.
        await pointerTo(1);
        await keys(Clutter.KEY_Super_L, Clutter.KEY_Page_Down);
        expect('M1 right (from C)', {0: 'AB', 1: 'D'});
        await pointerTo(0);
        wsm.get_workspace_by_index(0).activate(global.get_current_time());
        await sleep(900);
        expect('Workspace.activate(0) on M0 (M1 must not change)', {1: 'D'});
        out({order: [...Array(wsm.n_workspaces).keys()].map(i =>
            wins().filter(w => w.get_workspace() === wsm.get_workspace_by_index(i))
                .map(w => `${w.get_title()}@${w.get_monitor()}`).join(','))});

        Main.activateWindow(A);
        await sleep(900);
        expect('activateWindow(A) on M0', {0: 'AB', 1: 'D', focus: 'A'});

        // Simulated 4-finger swipe on M1 (drive the real SwipeTracker signals).
        await pointerTo(1);
        const anim = Main.wm._workspaceAnimation;
        const tracker = anim._swipeTracker;
        const before = state();
        tracker.emit('begin', 1);
        const base = anim._switchData?.baseMonitorGroup;
        const points = base?.getSnapPoints() ?? [];
        const startP = base?.progress ?? 0;
        const target = points.find(p => p > startP + 0.5) ?? startP;
        const gGroups = anim._switchData?.monitors.map(m => `${m.index}:${m._iwFrozen ? "frozen" : "slide"}:${m.opacity}:${m._container?.opacity}`);
        for (let i = 1; i <= 5; i++) {
            tracker.emit('update', startP + (target - startP) * i / 5);
            await sleep(16);
        }
        tracker.emit('end', 200, target);
        await sleep(900);
        out({step: 'swipe groups', groups: gGroups, startP, target, points});
        expect('swipe on M1 to next workspace (M0 unchanged)', {0: 'AB', 1: '', painted0: 'AB'});
        out({swipeBefore: before, swipeAfter: state()});

        // Overview open on M0, switch from there.
        await pointerTo(0);
        Main.overview.show();
        await sleep(800);
        const beforeOv = state();
        await keys(Clutter.KEY_Super_L, Clutter.KEY_Page_Up);
        Main.overview.hide();
        await sleep(800);
        expect('switch on M0 (left) while overview open (M1 unchanged)', {1: '', painted1: ''});
        out({ovBefore: beforeOv, ovAfter: state()});

        // Dock-style ShellApp.activate() of a hidden window on M1, pointer on M0.
        await pointerTo(0);
        const m0 = state()[0];
        imports.gi.Shell.WindowTracker.get_default().get_window_app(D).activate_full(-1, global.display.get_current_time_roundtrip());
        await sleep(900);
        expect('ShellApp.activate(D) from dock (M0 unchanged)', {0: m0, 1: 'D', focus: 'D'});

        Main.extensionManager.disableExtension(UUID);
        await sleep(500);
        out({step: 'after disable',
            onlyPrimary: new Gio.Settings({schema_id: 'org.gnome.mutter'}).get_boolean('workspaces-only-on-primary'),
            ext: Main.extensionManager.lookup(UUID)?.state});
        out({done: true, failed});
    }
}
