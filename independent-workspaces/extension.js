// Independent Workspaces: macOS-style "Displays have separate Spaces".
//
// Mutter only has global workspaces. We turn off workspaces-only-on-primary
// and, whenever the active workspace changes A -> N because of an action on
// monitor M, swap every *other* monitor's windows between A and N so those
// monitors look unchanged. The per-monitor bookkeeping lives in spaces.js
// (pure, unit tested); this file only wires it to gnome-shell / mutter.
//
// Hooks (all verified against gnome-shell 50.1 / mutter 50.1 sources):
//  * workspace_manager 'active-workspace-changed': emitted by
//    meta_workspace_activate_with_focus() right after the active workspace is
//    set but *before* calc-showing runs, before the compositor/shell switch
//    animation is built and before the new focus is chosen. Moving windows
//    here is therefore flicker free. Covers every trigger (JS or C).
//  * workspace_manager 'workspace-switched': emitted last; used to fix focus
//    and to resolve switches whose initiating monitor was unknown.
//  * JS-side wrappers of Meta.Workspace.activate / activate_with_focus,
//    Meta.Window.activate, Shell.App.activate* record *which monitor* a switch
//    belongs to (the activated window's monitor, else the pointer monitor).
//  * workspace keybindings, workspace scroll, 4-finger swipe begin and
//    overview 'showing': first "re-reference" to the acting monitor, i.e.
//    reorder the physical workspaces to that monitor's virtual order
//    (reorder_workspace moves no windows), so GNOME's index based logic
//    (left/right, "workspace 3", the swipe strip) uses that monitor's numbers.
//  * WorkspaceAnimationController._prepareWorkspaceSwitch: after the shell
//    builds its per-monitor slide groups, groups of non-initiating monitors
//    are frozen: their sliding strip is hidden behind a static live clone of
//    what that monitor shows right now, so only the initiating monitor slides
//    and the others stay covered (no blink from windows being re-mapped
//    underneath).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {SpacesModel, planMoves, reorderSteps} from './spaces.js';

// Which monitor a keyboard/scroll workspace switch applies to:
//   'pointer' - the monitor under the mouse pointer (macOS behaviour)
//   'focus'   - the monitor of the focused window (pointer if none)
const KEYBOARD_INITIATOR = 'pointer';

const DEBUG = !!GLib.getenv('INDEPENDENT_WORKSPACES_DEBUG');

const MUTTER_SCHEMA = 'org.gnome.mutter';
const ONLY_PRIMARY_KEY = 'workspaces-only-on-primary';

const NORMAL_OVERVIEW = Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW;
const WORKSPACE_BINDINGS = [
    ...['left', 'right', 'up', 'down', 'last'].map(d =>
        [`switch-to-workspace-${d}`, NORMAL_OVERVIEW]),
    ...['left', 'right', 'up', 'down'].map(d =>
        [`move-to-workspace-${d}`, NORMAL_OVERVIEW]),
    ...[...Array(12).keys()].map(i =>
        [`switch-to-workspace-${i + 1}`, NORMAL_OVERVIEW]),
    ...[...Array(12).keys()].map(i =>
        [`move-to-workspace-${i + 1}`, Shell.ActionMode.NORMAL]),
    ['move-to-workspace-last', Shell.ActionMode.NORMAL],
];

function log(...args) {
    if (DEBUG)
        console.log('[independent-workspaces]', ...args);
}

class IndependentWorkspaces {
    constructor(uuid) {
        this._uuid = uuid;
        this._wsm = global.workspace_manager;
        this._model = new SpacesModel();
        this._pending = null;      // {monitor, focusWindow?} for a switch being requested
        this._switch = null;       // switch between active-workspace-changed and workspace-switched
        this._gestureMonitor = null;
        this._reordering = false;
        this._patches = [];
    }

    enable() {
        this._takeOverSetting();
        this._resetModel();

        this._wsm.connectObject(
            'active-workspace-changed', () => this._onActiveChanged(),
            'workspace-switched', () => this._onWorkspaceSwitched(),
            'workspace-added', () => this._syncWorkspaces(),
            'workspace-removed', () => this._syncWorkspaces(),
            'workspaces-reordered', () => {
                if (!this._reordering)
                    this._syncWorkspaces();
            },
            this);
        Main.layoutManager.connectObject('monitors-changed',
            () => this._resetModel(), this);
        Main.overview.connectObject('showing',
            () => this._ensureReference(this._keyboardMonitor()), this);

        this._patchActivation();
        this._patchAnimation();
        this._overrideKeybindings();
    }

    disable() {
        this._restoreKeybindings();
        for (const [obj, name, orig, own] of this._patches.reverse()) {
            if (own)
                obj[name] = orig;
            else
                delete obj[name];
        }
        this._patches = [];

        this._wsm.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        Main.overview.disconnectObject(this);

        this._restoreSetting();
        this._model = null;
        this._pending = null;
        this._switch = null;
    }

    // ---------------------------------------------------------------- setting
    _stateFile() {
        return Gio.File.new_for_path(GLib.build_filenamev([
            GLib.get_user_state_dir(), this._uuid, 'original-workspaces-only-on-primary']));
    }

    _takeOverSetting() {
        this._mutterSettings = new Gio.Settings({schema_id: MUTTER_SCHEMA});
        const file = this._stateFile();
        // If a previous session crashed while we were enabled, the saved
        // value is the user's real original one.
        let original = null;
        try {
            const [, bytes] = file.load_contents(null);
            original = new TextDecoder().decode(bytes).trim() === 'true';
        } catch {
            original = this._mutterSettings.get_boolean(ONLY_PRIMARY_KEY);
            try {
                file.get_parent().make_directory_with_parents(null);
            } catch {}
            try {
                file.replace_contents(new TextEncoder().encode(`${original}\n`),
                    null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
            } catch (e) {
                console.warn(`[independent-workspaces] cannot save state: ${e.message}`);
            }
        }
        this._originalOnlyPrimary = original;
        if (this._mutterSettings.get_boolean(ONLY_PRIMARY_KEY))
            this._mutterSettings.set_boolean(ONLY_PRIMARY_KEY, false);
    }

    _restoreSetting() {
        if (this._originalOnlyPrimary &&
            !this._mutterSettings.get_boolean(ONLY_PRIMARY_KEY))
            this._mutterSettings.set_boolean(ONLY_PRIMARY_KEY, true);
        try {
            this._stateFile().delete(null);
        } catch {}
        this._mutterSettings = null;
    }

    // ------------------------------------------------------------------ model
    _physicalList() {
        const n = this._wsm.get_n_workspaces();
        const list = [];
        for (let i = 0; i < n; i++)
            list.push(this._wsm.get_workspace_by_index(i));
        return list;
    }

    _resetModel() {
        const monitors = Main.layoutManager.monitors.map(m => m.index);
        this._model.reset(monitors, this._physicalList(),
            this._wsm.get_active_workspace());
        this._switch = null;
        log('reset', monitors);
    }

    _syncWorkspaces() {
        const physical = this._physicalList();
        let active = this._model.active;
        if (!this._switch?.deferred || !physical.includes(active))
            active = this._wsm.get_active_workspace();
        this._model.sync(physical, active);
    }

    // ---------------------------------------------------------------- helpers
    _monitorOf(win) {
        const root = win.find_root_ancestor() ?? win;
        return root.get_monitor();
    }

    _isMovable(win) {
        if (!win || win.is_override_redirect() || win.is_on_all_workspaces())
            return false;
        const type = win.get_window_type();
        if (type === Meta.WindowType.DESKTOP || type === Meta.WindowType.DOCK)
            return false;
        return win.get_workspace() !== null;
    }

    _pointerMonitor() {
        return global.display.get_current_monitor();
    }

    _keyboardMonitor() {
        if (KEYBOARD_INITIATOR === 'focus') {
            const f = global.display.focus_window;
            if (f && f.get_monitor() >= 0)
                return this._monitorOf(f);
        }
        return this._pointerMonitor();
    }

    _gestureActive() {
        return !!Main.wm._workspaceAnimation?._switchData?.gestureActivated;
    }

    _activateMonitor() {
        if (this._gestureActive() && this._gestureMonitor !== null)
            return this._gestureMonitor;
        return this._pointerMonitor();
    }

    // Run fn with a pending switch context. A "strong" context (one that names
    // the window being activated) overrides an outer one.
    _withContext(ctx, strong, fn) {
        const prev = this._pending;
        if (!prev || strong)
            this._pending = ctx;
        try {
            return fn();
        } finally {
            this._pending = prev;
        }
    }

    // Reorder the physical workspaces to monitor's virtual order. Moves no
    // windows and changes nothing on screen.
    _ensureReference(monitor) {
        if (!this._model?.hasMonitor(monitor) || this._switch)
            return;
        if (Main.wm._workspaceAnimation?._switchData)
            return; // never reorder under a running slide animation
        if (Meta.prefs_get_dynamic_workspaces()) {
            this._model.normalize(monitor, ws => !ws.list_windows().some(w =>
                this._isMovable(w) && this._monitorOf(w) === monitor));
        }
        const steps = reorderSteps(this._physicalList(), this._model.order(monitor));
        if (!steps.length)
            return;
        log('re-reference to monitor', monitor, steps.length, 'steps');
        this._reordering = true;
        try {
            for (const s of steps)
                this._wsm.reorder_workspace(s.workspace, s.index);
        } finally {
            this._reordering = false;
        }
        this._model.notePhysical(this._physicalList());
    }

    // ------------------------------------------------------------- switching
    _applySwitch(initiator, target) {
        if (!this._model.hasMonitor(initiator)) {
            this._model.setActive(target); // unknown monitor: plain global switch
            return;
        }
        const from = this._model.active;
        const swaps = this._model.switchOn(initiator, target);
        if (!swaps.length)
            return;

        const wins = new Set([...from.list_windows(), ...target.list_windows()]);
        const descs = [];
        for (const w of wins) {
            if (this._isMovable(w))
                descs.push({id: w, monitor: this._monitorOf(w), workspace: w.get_workspace()});
        }
        const moves = planMoves(descs, swaps);
        log(`switch on ${initiator}: ${from.index()} -> ${target.index()}, moving ${moves.length}`);
        for (const {id: win, to} of moves) {
            // change_workspace also moves transients/ancestors; skip members
            // of a family that already moved along.
            if (win.get_workspace() !== to)
                win.change_workspace(to);
        }
    }

    _onActiveChanged() {
        // reorder_workspace() also emits active-workspace-changed when the
        // active *index* changes; the active workspace itself did not change.
        if (this._reordering)
            return;
        const to = this._wsm.get_active_workspace();
        const from = this._model.active;
        if (from === to)
            return;
        if (!from || !this._model.hasWorkspace(from) || !this._model.hasWorkspace(to)) {
            this._syncWorkspaces();
            this._model.setActive(to);
            return;
        }

        const ctx = this._pending;
        if (ctx) {
            this._switch = {
                from, to, deferred: false,
                initiator: ctx.monitor,
                explicitFocus: !!ctx.focusWindow,
                prevFocus: global.display.focus_window,
            };
            this._applySwitch(ctx.monitor, to);
        } else {
            // Switch started from C (e.g. a client activating itself via
            // xdg-activation). Decide once mutter has focused the window —
            // still before anything is painted.
            this._switch = {
                from, to, deferred: true,
                initiator: null,
                explicitFocus: false,
                prevFocus: global.display.focus_window,
            };
        }
    }

    _onWorkspaceSwitched() {
        const sw = this._switch;
        this._switch = null;
        if (!sw || !this._model)
            return;

        if (sw.deferred) {
            const f = global.display.focus_window;
            if (f && f !== sw.prevFocus && this._isMovable(f) && f.get_workspace() === sw.to) {
                sw.initiator = this._monitorOf(f);
                sw.explicitFocus = true;
            } else {
                sw.initiator = this._pointerMonitor();
            }
            if (this._model.active === sw.from && this._model.hasWorkspace(sw.to))
                this._applySwitch(sw.initiator, sw.to);
            else
                this._model.setActive(this._wsm.get_active_workspace());
            this._fadeOtherGroups(sw.initiator);
        }

        if (!sw.explicitFocus)
            this._focusMonitor(sw.initiator, sw.prevFocus);
    }

    // After a switch on M, keyboard focus belongs on M (not on a window of
    // another monitor that mutter picked as "default focus").
    // If that monitor has no window, keep the previously focused window when
    // it is still visible (it was on another monitor and did not move).
    _focusMonitor(monitor, prevFocus) {
        const f = global.display.focus_window;
        if (f && this._monitorOf(f) === monitor)
            return;
        const active = this._wsm.get_active_workspace();
        const cand = global.display.get_tab_list(Meta.TabList.NORMAL, active)
            .find(w => this._monitorOf(w) === monitor && !w.minimized);
        if (cand) {
            cand.activate(global.get_current_time());
        } else if (prevFocus && prevFocus !== f && !prevFocus.minimized &&
                   prevFocus.located_on_workspace(active)) {
            try {
                prevFocus.focus(global.get_current_time());
            } catch {} // window may have been unmanaged meanwhile
        }
    }

    // Freeze every non-initiating monitor's slide group: its sliding strip is
    // hidden and replaced by a static, live clone of the workspace group that
    // shows what that monitor displays right now. The monitor stays covered
    // (no see-through to the real windows mutter is re-mapping/re-stacking
    // underneath during the switch), so nothing on it moves or blinks.
    _fadeOtherGroups(initiator) {
        const groups = Main.wm._workspaceAnimation?._switchData?.monitors ?? [];
        for (const g of groups) {
            if (g.index === initiator || g._iwFrozen)
                continue;
            g._iwFrozen = true;
            // The group's clones may now be stale (we just moved windows);
            // stop its 'restacked' syncing, which would otherwise trip over
            // windows it has no clone for.
            const wsGroups = g._workspaceGroups ?? [];
            for (const wg of [...wsGroups,
                ...g.get_children().filter(c => c !== g._container)])
                global.display.disconnectObject(wg);

            const best = this._visibleWorkspaceGroup(wsGroups);
            if (!best || !g._container) {
                g.opacity = 0; // fallback: old behaviour
                continue;
            }
            const frozen = new Clutter.Clone({source: best, x: 0, y: 0});
            g.insert_child_above(frozen, g._container);
            g._container.opacity = 0;
        }
    }

    // The workspace group whose window clones are the windows currently
    // visible on screen. Hides are deferred by mutter while a switch is in
    // progress and new shows have not been processed yet, so actor
    // visibility still reflects what the user sees right now.
    _visibleWorkspaceGroup(wsGroups) {
        let best = null;
        let bestScore = -1;
        const activeWs = this._wsm.get_active_workspace();
        for (const wg of wsGroups) {
            const recs = wg._windowRecords ?? [];
            let score = recs.filter(r => r.windowActor.visible).length * 2;
            if (wg.workspace === activeWs)
                score += 1; // tie-break (e.g. no windows: just wallpaper)
            if (score > bestScore) {
                best = wg;
                bestScore = score;
            }
        }
        return best;
    }

    // --------------------------------------------------------------- patches
    _patch(obj, name, replacement) {
        const own = Object.prototype.hasOwnProperty.call(obj, name);
        const orig = obj[name];
        this._patches.push([obj, name, orig, own]);
        obj[name] = replacement(orig);
    }

    _patchActivation() {
        const self = this;

        this._patch(Meta.Workspace.prototype, 'activate', orig => function (...args) {
            return self._withContext({monitor: self._activateMonitor()}, false,
                () => orig.apply(this, args));
        });

        this._patch(Meta.Workspace.prototype, 'activate_with_focus', orig => function (win, ...args) {
            const strong = self._isMovable(win);
            const ctx = strong
                ? {monitor: self._monitorOf(win), focusWindow: win}
                : {monitor: self._activateMonitor()};
            return self._withContext(ctx, strong, () => orig.call(this, win, ...args));
        });

        const windowCtx = win => {
            if (!self._isMovable(win) || win.get_workspace() === self._wsm.get_active_workspace())
                return null;
            return {monitor: self._monitorOf(win), focusWindow: win};
        };
        for (const name of ['activate', 'activate_with_workspace']) {
            this._patch(Meta.Window.prototype, name, orig => function (...args) {
                const ctx = windowCtx(this);
                if (!ctx)
                    return orig.apply(this, args);
                return self._withContext(ctx, true, () => orig.apply(this, args));
            });
        }

        // Dock / app grid: ShellApp activates its most recent window from C.
        const appCtx = (app, win) => windowCtx(win ?? app.get_windows()[0] ?? null);
        for (const name of ['activate', 'activate_full']) {
            this._patch(Shell.App.prototype, name, orig => function (...args) {
                const ctx = appCtx(this, null);
                if (!ctx)
                    return orig.apply(this, args);
                return self._withContext(ctx, true, () => orig.apply(this, args));
            });
        }
        this._patch(Shell.App.prototype, 'activate_window', orig => function (win, ...args) {
            const ctx = appCtx(this, win);
            if (!ctx)
                return orig.call(this, win, ...args);
            return self._withContext(ctx, true, () => orig.call(this, win, ...args));
        });

        // Scrolling on the panel / overview background.
        this._patch(Main.wm, 'handleWorkspaceScroll', orig => function (...args) {
            const monitor = self._pointerMonitor();
            self._ensureReference(monitor);
            return self._withContext({monitor}, false, () => orig.apply(this, args));
        });
    }

    _patchAnimation() {
        const self = this;
        const anim = Main.wm._workspaceAnimation;
        this._patch(anim, '_prepareWorkspaceSwitch', orig => function (workspaceIndices) {
            if (this._switchData)
                return orig.call(this, workspaceIndices);

            let initiator = null;
            if (workspaceIndices === undefined) {
                // Touchpad swipe begins: the swipe tracker reports the monitor
                // under the pointer. Re-reference so the slide strip shows
                // this monitor's workspaces in its own order.
                initiator = self._pointerMonitor();
                self._gestureMonitor = initiator;
                self._ensureReference(initiator);
            } else if (self._switch && !self._switch.deferred) {
                initiator = self._switch.initiator;
            }

            const ret = orig.call(this, workspaceIndices);
            if (initiator !== null)
                self._fadeOtherGroups(initiator);
            return ret;
        });
    }

    _overrideKeybindings() {
        const handler = (display, window, event, binding) => {
            const isMove = binding.get_name().startsWith('move-');
            const monitor = isMove && window ? this._monitorOf(window) : this._keyboardMonitor();
            this._ensureReference(monitor);
            this._withContext({monitor}, false,
                () => Main.wm._showWorkspaceSwitcher(display, window, event, binding));
        };
        for (const [name, modes] of WORKSPACE_BINDINGS)
            Main.wm.setCustomKeybindingHandler(name, modes, handler);
    }

    _restoreKeybindings() {
        const orig = Main.wm._showWorkspaceSwitcher.bind(Main.wm);
        for (const [name, modes] of WORKSPACE_BINDINGS)
            Main.wm.setCustomKeybindingHandler(name, modes, orig);
    }
}

export default class IndependentWorkspacesExtension extends Extension {
    enable() {
        this._impl = new IndependentWorkspaces(this.uuid);
        this._impl.enable();
    }

    disable() {
        this._impl?.disable();
        this._impl = null;
    }
}
