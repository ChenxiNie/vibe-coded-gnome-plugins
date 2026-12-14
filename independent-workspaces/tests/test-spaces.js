// Unit tests for spaces.js. Run with:  gjs -m tests/test-spaces.js
//
// A tiny simulated "mutter": physical workspaces, windows {monitor, ws}, an
// active workspace and GNOME's dynamic-workspace rule. The simulator drives
// SpacesModel exactly like extension.js does (re-reference, switchOn +
// planMoves, sync on add/remove/reorder) and checks the user-visible
// semantics of independent per-monitor workspaces.

import System from 'system';
import {SpacesModel, planMoves, reorderSteps, sameList} from '../spaces.js';

let failures = 0;
let checks = 0;
function assert(cond, msg) {
    checks++;
    if (!cond) {
        failures++;
        throw new Error(`ASSERTION FAILED: ${msg}`);
    }
}
function eqSet(a, b) {
    const x = [...a].sort().join(','), y = [...b].sort().join(',');
    return x === y;
}
function fmt(s) {
    return `{${[...s].sort().join(',')}}`;
}

class World {
    constructor(nMonitors, nWorkspaces, {dynamic = true} = {}) {
        this.dynamic = dynamic;
        this._wsSeq = 0;
        this.physical = [];
        for (let i = 0; i < nWorkspaces; i++)
            this.physical.push(this._newWs());
        this.active = this.physical[0];
        this.windows = new Map(); // id -> {monitor, ws, sticky}
        this.monitors = [...Array(nMonitors).keys()];
        this.model = new SpacesModel();
        this.model.reset(this.monitors, this.physical, this.active);
    }

    _newWs() {
        return `W${this._wsSeq++}`;
    }

    // --- observation -------------------------------------------------------
    visible(k) {
        return new Set([...this.windows].filter(([, w]) =>
            w.monitor === k && (w.sticky || w.ws === this.active)).map(([id]) => id));
    }

    contentOf(k, ws) {
        return new Set([...this.windows].filter(([, w]) =>
            w.monitor === k && !w.sticky && w.ws === ws).map(([id]) => id));
    }

    virtualList(k) {
        return this.model.order(k).map(ws => this.contentOf(k, ws));
    }

    // Virtual list without empty slots (dynamic workspaces may remove/add
    // empty slots; non-empty content and its order must survive).
    nonEmptyList(k) {
        return this.virtualList(k).filter(s => s.size > 0).map(fmt).join(' ');
    }

    snapshot() {
        const s = {};
        for (const k of this.monitors)
            s[k] = {visible: fmt(this.visible(k)), list: this.nonEmptyList(k)};
        return s;
    }

    // --- mutter / gnome-shell mechanics as used by extension.js ----------
    ensureReference(m) {
        if (this.dynamic)
            this.model.normalize(m, ws => this.contentOf(m, ws).size === 0);
        const desired = this.model.order(m);
        for (const step of reorderSteps(this.physical, desired)) {
            this.physical.splice(this.physical.indexOf(step.workspace), 1);
            this.physical.splice(step.index, 0, step.workspace);
        }
        assert(sameList(this.physical, desired), 'reference reorder');
        this.model.notePhysical(this.physical);
    }

    _activate(initiator, target) {
        const swaps = this.model.switchOn(initiator, target);
        const descs = [...this.windows].filter(([, w]) => !w.sticky)
            .map(([id, w]) => ({id, monitor: w.monitor, workspace: w.ws}));
        for (const mv of planMoves(descs, swaps))
            this.windows.get(mv.id).ws = mv.to;
        this.active = target;
    }

    gnomeCheck() {
        if (!this.dynamic)
            return;
        // Mirror of WorkspaceTracker._checkWorkspaces.
        const empty = this.physical.map(ws =>
            ![...this.windows.values()].some(w => !w.sticky && w.ws === ws));
        if (!empty[empty.length - 1]) {
            this.physical.push(this._newWs());
            empty.push(true);
            this.model.sync(this.physical, this.active);
        }
        const lastEmptyIndex = empty.lastIndexOf(false) + 1;
        empty[this.physical.indexOf(this.active)] = false;
        for (let i = empty.length - 1; i >= 0; i--) {
            if (empty[i] && i !== lastEmptyIndex) {
                this.physical.splice(i, 1);
                this.model.sync(this.physical, this.active);
            }
        }
        this.model.validate();
    }

    // --- user actions ------------------------------------------------------
    // Keyboard / gesture: "switch to workspace t" on monitor m (0-based).
    switchTo(m, t) {
        this.ensureReference(m);
        const target = this.physical[t];
        if (!target || target === this.active)
            return false;
        this._activate(m, target);
        return true;
    }

    // Relative: Super+PgDn / swipe on monitor m.
    switchRelative(m, delta) {
        this.ensureReference(m);
        return this.switchTo(m, this.physical.indexOf(this.active) + delta);
    }

    // Dock / alt-tab / overview click on a window.
    activateWindow(id) {
        const w = this.windows.get(id);
        if (w.sticky || w.ws === this.active)
            return;
        this._activate(w.monitor, w.ws);
    }

    // Shift+Super+PgDn style "move window to workspace t and follow".
    moveWindowTo(id, t) {
        const w = this.windows.get(id);
        if (w.sticky)
            return;
        this.ensureReference(w.monitor);
        const target = this.physical[t];
        if (!target || target === this.active)
            return;
        w.ws = target;
        this._activate(w.monitor, target);
    }

    open(id, monitor, {sticky = false} = {}) {
        this.windows.set(id, {monitor, ws: this.active, sticky});
    }

    close(id) {
        this.windows.delete(id);
    }

    moveToMonitor(id, monitor) {
        this.windows.get(id).monitor = monitor;
    }

    externalReorder(from, to) {
        const [ws] = this.physical.splice(from, 1);
        this.physical.splice(to, 0, ws);
        this.model.sync(this.physical, this.active);
    }
}

// --------------------------------------------------------------------------
function test(name, fn) {
    try {
        fn();
        print(`ok   ${name}`);
    } catch (e) {
        print(`FAIL ${name}: ${e.message}\n${e.stack}`);
        failures++;
    }
}

test('scripted: M 1->2, K 1->3, M 2->1, K 3->2 (static workspaces)', () => {
    const w = new World(2, 4, {dynamic: false});
    const M = 0, K = 1;
    // Place windows: mN on M's ws N, kN on K's ws N (1-based names).
    for (let i = 0; i < 4; i++) {
        w.active = w.physical[i];
        w.model.reset(w.monitors, w.physical, w.active);
        w.open(`m${i + 1}`, M);
        w.open(`k${i + 1}`, K);
    }
    w.active = w.physical[0];
    w.model.reset(w.monitors, w.physical, w.active);
    const vis = k => fmt(w.visible(k));
    assert(vis(M) === '{m1}' && vis(K) === '{k1}', 'start');

    w.switchTo(M, 1);
    assert(vis(M) === '{m2}', `M on 2: ${vis(M)}`);
    assert(vis(K) === '{k1}', `K stays 1: ${vis(K)}`);
    assert(w.model.virtualIndex(M) === 1 && w.model.virtualIndex(K) === 0, 'indices 1');

    w.switchTo(K, 2);
    assert(vis(K) === '{k3}', `K on 3: ${vis(K)}`);
    assert(vis(M) === '{m2}', `M stays 2: ${vis(M)}`);
    assert(w.model.virtualIndex(M) === 1 && w.model.virtualIndex(K) === 2, 'indices 2');

    w.switchTo(M, 0);
    assert(vis(M) === '{m1}', `M on 1: ${vis(M)}`);
    assert(vis(K) === '{k3}', `K stays 3: ${vis(K)}`);

    w.switchTo(K, 1);
    assert(vis(K) === '{k2}', `K on 2: ${vis(K)}`);
    assert(vis(M) === '{m1}', `M stays 1: ${vis(M)}`);

    w.switchRelative(M, +1);
    assert(vis(M) === '{m2}', `M right -> 2: ${vis(M)}`);
    w.switchRelative(M, +1);
    assert(vis(M) === '{m3}', `M right -> 3: ${vis(M)}`);
    assert(vis(K) === '{k2}', `K still 2: ${vis(K)}`);
    w.switchRelative(K, -1);
    assert(vis(K) === '{k1}', `K left -> 1: ${vis(K)}`);
    assert(vis(M) === '{m3}', `M still 3: ${vis(M)}`);

    // Every monitor still has all its workspaces in the original order.
    for (const k of [M, K]) {
        const names = w.virtualList(k).map(fmt).join(' ');
        const p = k === M ? 'm' : 'k';
        assert(names === `{${p}1} {${p}2} {${p}3} {${p}4}`, `list ${k}: ${names}`);
    }
    w.model.validate();
});

test('activate window on other monitor/workspace (dock, alt-tab)', () => {
    const w = new World(2, 3, {dynamic: false});
    w.open('m1', 0); w.open('k1', 1);
    w.switchTo(0, 1); w.open('m2', 0);
    w.switchTo(1, 2); w.open('k3', 1);
    // M shows m2 (virt 1), K shows k3 (virt 2)
    assert(fmt(w.visible(0)) === '{m2}' && fmt(w.visible(1)) === '{k3}', 'setup');
    w.activateWindow('k1');
    assert(fmt(w.visible(1)) === '{k1}', `K shows k1: ${fmt(w.visible(1))}`);
    assert(fmt(w.visible(0)) === '{m2}', `M unchanged: ${fmt(w.visible(0))}`);
    w.activateWindow('m1');
    assert(fmt(w.visible(0)) === '{m1}' && fmt(w.visible(1)) === '{k1}', 'm1');
});

test('move window to workspace and follow', () => {
    const w = new World(2, 3, {dynamic: false});
    w.open('a', 0); w.open('b', 0); w.open('k', 1);
    w.moveWindowTo('a', 2);
    assert(fmt(w.visible(0)) === '{a}', `M: ${fmt(w.visible(0))}`);
    assert(fmt(w.visible(1)) === '{k}', `K: ${fmt(w.visible(1))}`);
    w.switchTo(0, 0);
    assert(fmt(w.visible(0)) === '{b}', 'b left behind');
});

test('sticky windows untouched', () => {
    const w = new World(2, 3, {dynamic: false});
    w.open('s', 1, {sticky: true}); w.open('k', 1); w.open('m', 0);
    w.switchTo(0, 1);
    assert(fmt(w.visible(1)) === '{k,s}', 'K');
    w.switchTo(1, 2);
    assert(fmt(w.visible(1)) === '{s}', 'K moved to empty');
    assert(fmt(w.visible(0)) === '{}', 'M still on its empty ws 2');
});

test('window dragged between monitors joins target current workspace', () => {
    const w = new World(2, 3, {dynamic: false});
    w.open('m1', 0); w.open('k1', 1);
    w.switchTo(1, 1); w.open('k2', 1);
    w.moveToMonitor('k2', 0); // visible window dragged from K to M
    assert(fmt(w.visible(0)) === '{k2,m1}', 'M has it');
    w.switchTo(0, 2);
    w.switchTo(0, 0);
    assert(fmt(w.visible(0)) === '{k2,m1}', 'stays in M virt 0');
    assert(fmt(w.visible(1)) === '{}', `K still on its virt 1: ${fmt(w.visible(1))}`);
});

test('dynamic workspaces: new empty ws, removal of empties', () => {
    const w = new World(2, 1);
    w.gnomeCheck();
    w.open('m1', 0); w.open('k1', 1); w.gnomeCheck();
    assert(w.physical.length === 2, `2 ws: ${w.physical.length}`);
    w.switchRelative(0, +1); w.gnomeCheck(); // M to new empty ws
    assert(fmt(w.visible(0)) === '{}' && fmt(w.visible(1)) === '{k1}', 'M empty');
    w.open('m2', 0); w.gnomeCheck();
    w.switchRelative(1, +1); w.gnomeCheck(); // K to its empty ws
    assert(fmt(w.visible(1)) === '{}' && fmt(w.visible(0)) === '{m2}', 'K empty');
    w.open('k2', 1); w.gnomeCheck();
    w.switchRelative(0, -1); w.gnomeCheck();
    assert(fmt(w.visible(0)) === '{m1}' && fmt(w.visible(1)) === '{k2}', 'back');
    w.close('m2'); w.gnomeCheck();
    w.switchRelative(1, -1); w.gnomeCheck();
    assert(fmt(w.visible(1)) === '{k1}' && fmt(w.visible(0)) === '{m1}', 'K back');
    // last physical workspace is empty
    assert(w.contentOf(0, w.physical.at(-1)).size === 0 &&
           w.contentOf(1, w.physical.at(-1)).size === 0, 'last empty');
});

test('per-monitor dynamic: empty slots drop to the end of a monitor', () => {
    const w = new World(2, 1);
    w.gnomeCheck();
    w.open('a', 0); w.open('k', 1); w.gnomeCheck();          // ws0: a,k  ws1: empty
    w.switchRelative(1, +1); w.gnomeCheck();                  // K -> new empty ws
    w.open('k2', 1); w.gnomeCheck();
    w.switchRelative(0, +1); w.gnomeCheck();                  // M -> its virt 1
    w.open('b', 0); w.gnomeCheck();
    w.switchRelative(0, -1); w.gnomeCheck();
    assert(fmt(w.visible(0)) === '{a}', 'M on a');
    w.close('b'); w.gnomeCheck();                             // M's virt 1 now empty
    w.ensureReference(0);
    const names = w.virtualList(0).map(fmt).join(' ');
    assert(names.startsWith('{a} {}'), `M list ${names}`);
    w.switchRelative(0, +1); w.gnomeCheck();
    assert(fmt(w.visible(0)) === '{}', 'M right -> empty');
    assert(fmt(w.visible(1)) === '{k2}', `K unchanged ${fmt(w.visible(1))}`);
});

test('reorderSteps', () => {
    const cur = ['a', 'b', 'c', 'd'];
    const des = ['d', 'b', 'a', 'c'];
    const c = [...cur];
    for (const s of reorderSteps(cur, des)) {
        c.splice(c.indexOf(s.workspace), 1);
        c.splice(s.index, 0, s.workspace);
    }
    assert(sameList(c, des), 'reordered');
    assert(reorderSteps(des, des).length === 0, 'noop');
});

// --------------------------------------------------------------------------
// Randomised property test.
function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 2 ** 32;
    };
}

function fuzz(seed, nMon, steps, dynamic) {
    const r = rng(seed);
    const pick = a => a[Math.floor(r() * a.length)];
    const w = new World(nMon, dynamic ? 1 : 5, {dynamic});
    w.gnomeCheck();
    let idSeq = 0;
    for (let step = 0; step < steps; step++) {
        const before = w.snapshot();
        const ids = [...w.windows.keys()];
        const nonSticky = ids.filter(id => !w.windows.get(id).sticky);
        const op = r();
        const M = pick(w.monitors);
        let desc;
        if (op < 0.35) {
            const t = Math.floor(r() * w.physical.length);
            w.ensureReference(M);
            const stickyM = [...w.windows].filter(([, x]) => x.sticky && x.monitor === M).map(([id]) => id);
            const expected = fmt(new Set([...w.contentOf(M, w.physical[t]), ...stickyM]));
            const listsBefore = w.monitors.map(k => w.nonEmptyList(k));
            const did = w.switchTo(M, t);
            desc = `switch M${M}->${t}`;
            if (did) {
                assert(w.model.virtualIndex(M) === t, `${desc}: index`);
                assert(fmt(w.visible(M)) === expected, `${desc}: M shows target`);
                for (const k of w.monitors) {
                    assert(w.nonEmptyList(k) === listsBefore[k], `${desc}: list ${k} kept`);
                    if (k !== M)
                        assert(fmt(w.visible(k)) === before[k].visible, `${desc}: K${k} unchanged`);
                }
            }
        } else if (op < 0.45) {
            const listsBefore = w.monitors.map(k => w.nonEmptyList(k));
            w.switchRelative(M, r() < 0.5 ? -1 : 1);
            desc = `rel M${M}`;
            for (const k of w.monitors) {
                assert(w.nonEmptyList(k) === listsBefore[k], `${desc}: list ${k} kept`);
                if (k !== M)
                    assert(fmt(w.visible(k)) === before[k].visible, `${desc}: K${k} unchanged`);
            }
        } else if (op < 0.6) {
            const id = `w${idSeq++}`;
            w.open(id, M, {sticky: r() < 0.05});
            desc = `open ${id} on ${M}`;
        } else if (op < 0.68 && ids.length) {
            w.close(pick(ids));
            desc = 'close';
        } else if (op < 0.78 && nonSticky.length) {
            const id = pick(nonSticky);
            const k = w.windows.get(id).monitor;
            const listsBefore = w.monitors.map(x => w.nonEmptyList(x));
            w.activateWindow(id);
            desc = `activate ${id}`;
            assert(w.visible(k).has(id), `${desc}: visible`);
            for (const x of w.monitors) {
                assert(w.nonEmptyList(x) === listsBefore[x], `${desc}: list kept`);
                if (x !== k)
                    assert(fmt(w.visible(x)) === before[x].visible, `${desc}: others unchanged`);
            }
        } else if (op < 0.84 && nonSticky.length) {
            const id = pick(nonSticky);
            const k = w.windows.get(id).monitor;
            const t = Math.floor(r() * w.physical.length);
            w.moveWindowTo(id, t);
            desc = `moveTo ${id} ${t}`;
            if (w.windows.get(id).ws === w.active)
                assert(w.visible(k).has(id), `${desc}: visible`);
            for (const x of w.monitors) {
                if (x !== k)
                    assert(fmt(w.visible(x)) === before[x].visible, `${desc}: others unchanged`);
            }
        } else if (op < 0.92) {
            const vis = [...w.visible(M)].filter(id => !w.windows.get(id).sticky);
            if (vis.length) {
                const id = pick(vis), j = pick(w.monitors);
                w.moveToMonitor(id, j);
                desc = `drag ${id} to ${j}`;
                assert(w.visible(j).has(id), `${desc}: visible on target`);
            }
        } else if (op < 0.95 && w.physical.length > 1) {
            const vis = w.monitors.map(k => fmt(w.visible(k)));
            w.externalReorder(Math.floor(r() * w.physical.length),
                Math.floor(r() * w.physical.length));
            desc = 'external reorder';
            for (const k of w.monitors)
                assert(fmt(w.visible(k)) === vis[k], `${desc}: visible kept`);
        } else {
            // Re-reference only (e.g. overview opened on monitor M).
            const vis = w.monitors.map(k => fmt(w.visible(k)));
            w.ensureReference(M);
            desc = 'reference';
            for (const k of w.monitors)
                assert(fmt(w.visible(k)) === vis[k], `${desc}: visible kept`);
        }
        const visBeforeCheck = w.monitors.map(k => fmt(w.visible(k)));
        const listsBeforeCheck = w.monitors.map(k => w.nonEmptyList(k));
        w.gnomeCheck();
        for (const k of w.monitors) {
            assert(fmt(w.visible(k)) === visBeforeCheck[k], `gnomeCheck after ${desc}: visible`);
            assert(w.nonEmptyList(k) === listsBeforeCheck[k], `gnomeCheck after ${desc}: list`);
        }
        w.model.validate();
        assert(sameList([...w.model.physical], w.physical), 'physical tracked');
        // no window lost: every window is on a known workspace
        for (const [id, win] of w.windows)
            assert(win.sticky || w.physical.includes(win.ws), `window ${id} on known ws`);
    }
}

test('fuzz: 2 monitors, dynamic', () => {
    for (let seed = 1; seed <= 40; seed++)
        fuzz(seed, 2, 400, true);
});
test('fuzz: 3 monitors, dynamic', () => {
    for (let seed = 100; seed <= 140; seed++)
        fuzz(seed, 3, 400, true);
});
test('fuzz: 3 monitors, static', () => {
    for (let seed = 200; seed <= 220; seed++)
        fuzz(seed, 3, 400, false);
});

print(`\n${checks} checks, ${failures} failure(s)`);
if (failures)
    System.exit(1);
