// Pure bookkeeping for "independent workspaces per monitor".
//
// No GNOME imports: this module runs under plain `gjs -m` for unit tests and
// inside gnome-shell. Workspace and monitor "keys" are opaque values
// (Meta.Workspace objects + monitor indices in the shell, strings/numbers in
// tests); identity comparison (===) is all that is used.
//
// Model
// -----
// Mutter has one global list of physical workspaces and one active workspace.
// For every monitor K we keep `order(K)`: a permutation of the physical
// workspaces. K's *virtual* workspace number v is the physical workspace
// order(K)[v]; K's windows that live on that physical workspace are K's
// virtual workspace v. K's current virtual workspace is
// order(K).indexOf(active) -- it is derived, never stored, so the invariant
// "every monitor shows its current virtual workspace" holds by construction.
//
// Because orders hold workspace *objects*, nothing has to be updated when
// windows open/close/move or when the physical list is merely re-ordered.
//
// Switch initiated on monitor M from active A to target N:
//   * M: order unchanged, so M's current virtual becomes indexOf(N).
//   * every other monitor K: swap the positions of A and N in order(K) and
//     swap K's windows between A and N. K's current virtual index is
//     unchanged and its content moved to N, which is now active: K looks
//     unchanged and no window is lost.
//
// "Re-referencing" to monitor M = reordering the physical workspaces to equal
// order(M) (Meta.WorkspaceManager.reorder_workspace). That moves no windows
// and changes nothing on screen, but makes GNOME's index based UI
// (Super+PgUp/PgDn, "switch to workspace 3", the swipe animation strip, the
// workspace switcher popup) operate on M's virtual numbering.

export class SpacesModel {
    constructor() {
        this._orders = new Map(); // monitor -> Array<workspace>
        this._physical = [];
        this._active = null;
    }

    // Start over: every monitor uses the physical order (identity mapping).
    reset(monitors, physical, active) {
        this._physical = [...physical];
        this._active = active;
        this._orders = new Map();
        for (const m of monitors)
            this._orders.set(m, [...physical]);
    }

    get active() {
        return this._active;
    }

    get physical() {
        return [...this._physical];
    }

    get monitors() {
        return [...this._orders.keys()];
    }

    hasMonitor(m) {
        return this._orders.has(m);
    }

    hasWorkspace(ws) {
        return this._physical.includes(ws);
    }

    // Desired physical order when monitor m is the reference.
    order(m) {
        const o = this._orders.get(m);
        return o ? [...o] : null;
    }

    virtualIndex(m) {
        const o = this._orders.get(m);
        return o ? o.indexOf(this._active) : -1;
    }

    workspaceAt(m, v) {
        return this._orders.get(m)?.[v] ?? null;
    }

    // Some monitor whose order equals the physical order (if any).
    referenceMonitor() {
        for (const [m, o] of this._orders) {
            if (sameList(o, this._physical))
                return m;
        }
        return null;
    }

    // The physical list changed (workspace added / removed / reordered).
    // `physical` is the new full list; `active` the active workspace.
    sync(physical, active = this._active) {
        const old = this._physical;
        const removed = old.filter(w => !physical.includes(w));
        const added = physical.filter(w => !old.includes(w));

        if (removed.length === 0 && added.length === 0) {
            // Pure reorder. Somebody else (e.g. the overview) reordered the
            // workspaces; monitors that were following the physical order keep
            // following it, others keep their own order.
            if (!sameList(old, physical)) {
                for (const [m, o] of this._orders) {
                    if (sameList(o, old))
                        this._orders.set(m, [...physical]);
                }
            }
        } else {
            for (const [m, o] of this._orders) {
                let n = o.filter(w => !removed.includes(w));
                // Insert new workspaces at their physical index. Appending at
                // the end (the dynamic-workspace case) appends everywhere.
                for (const w of added) {
                    const idx = Math.min(physical.indexOf(w), n.length);
                    n = [...n.slice(0, idx), w, ...n.slice(idx)];
                }
                this._orders.set(m, n);
            }
        }
        this._physical = [...physical];
        this._active = active;
    }

    // We reordered the physical workspaces ourselves.
    notePhysical(physical) {
        this._physical = [...physical];
    }

    // Per-monitor dynamic workspaces: workspaces holding none of `monitor`'s
    // windows (except the active one) go to the end of its order, keeping
    // the relative order of the rest. Moves no windows, changes nothing
    // visible; it only renumbers, like GNOME dropping empty workspaces.
    normalize(monitor, isEmpty) {
        const o = this._orders.get(monitor);
        if (!o)
            return;
        const keep = o.filter(ws => ws === this._active || !isEmpty(ws));
        const rest = o.filter(ws => ws !== this._active && isEmpty(ws));
        this._orders.set(monitor, [...keep, ...rest]);
    }

    // A switch that applies to all monitors (no window moves): every monitor
    // goes to whatever virtual workspace maps to `target`.
    setActive(target) {
        this._active = target;
    }

    // A workspace switch to `target` initiated on monitor `initiator`.
    // Updates the model and returns the window swaps to perform:
    // [{monitor, a, b}] meaning "swap monitor's windows between a and b".
    switchOn(initiator, target) {
        const from = this._active;
        this._active = target;
        if (from === target || from === null || !this._physical.includes(from))
            return [];

        const swaps = [];
        for (const [m, o] of this._orders) {
            if (m === initiator)
                continue;
            const ia = o.indexOf(from);
            const ib = o.indexOf(target);
            if (ia < 0 || ib < 0)
                continue;
            o[ia] = target;
            o[ib] = from;
            swaps.push({monitor: m, a: from, b: target});
        }
        return swaps;
    }

    // Debug helper: throws if an order is not a permutation of physical.
    validate() {
        for (const [m, o] of this._orders) {
            if (o.length !== this._physical.length ||
                new Set(o).size !== o.length ||
                o.some(w => !this._physical.includes(w)))
                throw new Error(`order of monitor ${m} is not a permutation`);
        }
        if (this._active !== null && !this._physical.includes(this._active))
            throw new Error('active workspace unknown');
    }
}

// windows: [{id, monitor, workspace}] (only non-sticky windows)
// returns [{id, to}] — the window moves realising `swaps`.
export function planMoves(windows, swaps) {
    const byMonitor = new Map(swaps.map(s => [s.monitor, s]));
    const moves = [];
    for (const w of windows) {
        const s = byMonitor.get(w.monitor);
        if (!s)
            continue;
        if (w.workspace === s.a)
            moves.push({id: w.id, to: s.b});
        else if (w.workspace === s.b)
            moves.push({id: w.id, to: s.a});
    }
    return moves;
}

// Steps to make `current` equal `desired` using "move item to index i"
// operations (what Meta.WorkspaceManager.reorder_workspace offers).
export function reorderSteps(current, desired) {
    const cur = [...current];
    const steps = [];
    for (let i = 0; i < desired.length; i++) {
        if (cur[i] === desired[i])
            continue;
        const j = cur.indexOf(desired[i]);
        if (j < 0)
            continue;
        cur.splice(j, 1);
        cur.splice(i, 0, desired[i]);
        steps.push({workspace: desired[i], index: i});
    }
    return steps;
}

export function sameList(a, b) {
    return a.length === b.length && a.every((x, i) => x === b[i]);
}
