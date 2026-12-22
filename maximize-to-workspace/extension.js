import GLib from 'gi://GLib';
import Meta from 'gi://Meta';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {ExtensionState} from 'resource:///org/gnome/shell/misc/extensionUtils.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

function independentDisplays() {
    return Main.extensionManager.lookup('independent-workspaces@chenxi')?.state ===
        ExtensionState.ACTIVE;
}

function occupied(workspace, win, perMonitor) {
    return workspace.list_windows().some(other =>
        other !== win && !other.is_on_all_workspaces() && !other.is_override_redirect() &&
        !other.skip_taskbar && other.find_root_ancestor() !== win &&
        (!perMonitor || other.get_monitor() === win.get_monitor()));
}

// Calling index() on a workspace removed by Mutter triggers a critical.
function stillExists(workspace) {
    const manager = global.workspace_manager;
    for (let i = 0; i < manager.n_workspaces; i++) {
        if (manager.get_workspace_by_index(i) === workspace)
            return true;
    }
    return false;
}

function destination(win, home) {
    const perMonitor = independentDisplays();
    if (!occupied(home, win, perMonitor))
        return null;

    // Prefer the next free workspace, wrapping around for fixed layouts.
    const manager = global.workspace_manager;
    for (let offset = 1; offset < manager.n_workspaces; offset++) {
        const index = (home.index() + offset) % manager.n_workspaces;
        const ws = manager.get_workspace_by_index(index);
        if (!occupied(ws, win, perMonitor))
            return ws;
    }
    // Shell may not have had a chance to replenish the trailing workspace.
    return Meta.prefs_get_dynamic_workspaces()
        ? manager.append_new_workspace(false, global.get_current_time())
        : null;
}

export default class MaximizeToWorkspace extends Extension {
    enable() {
        this._windows = new Map();
        this._swapped = new Set();
        this._active = global.workspace_manager.get_active_workspace();
        this._switchId = global.workspace_manager.connect_after('workspace-switched', () => {
            this._active = global.workspace_manager.get_active_workspace();
            this._swapped.clear();
        });

        global.display.connectObject(
            'grab-op-begin', (_display, win) => { this._grab = win; },
            'grab-op-end', () => {
                const win = this._grab;
                this._grab = null;
                if (this._windows.has(win))
                    this._queue(win);
            }, this);
        global.window_manager.connectObject('map', (_wm, actor) =>
            this._watch(actor.meta_window, true), this);
        for (const actor of global.get_window_actors())
            this._watch(actor.meta_window, false);
    }

    disable() {
        global.window_manager.disconnectObject(this);
        global.display.disconnectObject(this);
        global.workspace_manager.disconnect(this._switchId);
        for (const win of this._windows.keys())
            this._forget(win);
        this._active = this._grab = null;
        this._swapped.clear();
    }

    _watch(win, opening) {
        if (!win || this._windows.has(win) || win.is_override_redirect() ||
            win.get_window_type() !== Meta.WindowType.NORMAL || win.get_transient_for())
            return;

        this._windows.set(win, {
            maximized: !opening && win.is_maximized(),
            pending: 0,
            home: null,
        });
        win.connectObject(
            'notify::maximized-horizontally', () => this._queue(win),
            'notify::maximized-vertically', () => this._queue(win),
            'notify::fullscreen', () => this._queue(win),
            'workspace-changed', () => this._workspaceChanged(win),
            'unmanaged', () => this._forget(win), this);
        if (opening && win.is_maximized())
            this._queue(win);
    }

    _forget(win) {
        const state = this._windows.get(win);
        if (state.pending)
            GLib.Source.remove(state.pending);
        win.disconnectObject(this);
        this._windows.delete(win);
    }

    _workspaceChanged(win) {
        const active = global.workspace_manager.get_active_workspace();
        const monitor = win.get_monitor();
        // Independent Workspaces swaps other monitors' windows between the
        // old and new workspaces during a switch. Follow the saved homes once
        // per monitor, even when the maximized window itself didn't move.
        if (active !== this._active && independentDisplays()) {
            if (this._swapped.has(monitor))
                return;
            this._swapped.add(monitor);
            for (const [other, state] of this._windows) {
                if (!state.home || other.get_monitor() !== monitor)
                    continue;
                if (state.home === this._active)
                    state.home = active;
                else if (state.home === active)
                    state.home = this._active;
            }
        } else {
            // A deliberate workspace move takes precedence over auto-return.
            this._windows.get(win).home = null;
        }
    }

    _queue(win) {
        const state = this._windows.get(win);
        if (state.pending || this._grab === win)
            return;
        // Mutter notifies each axis separately. Wait for both, and for
        // pointer grabs to end, before switching workspaces.
        state.pending = GLib.idle_add_once(GLib.PRIORITY_DEFAULT_IDLE, () => {
            state.pending = 0;
            this._sync(win, state);
        });
    }

    _sync(win, state) {
        if (this._grab === win || win.fullscreen)
            return;
        const maximized = win.is_maximized();
        if (state.maximized === maximized)
            return;
        state.maximized = maximized;

        const current = win.get_workspace();
        const home = state.home;
        state.home = null;
        if (!current || win.is_on_all_workspaces() || win.skip_taskbar || win.minimized)
            return;

        if (maximized) {
            if (!current.active || !win.has_focus())
                return;
            const target = destination(win, current);
            if (target) {
                Main.wm.actionMoveWindow(win, target);
                if (win.get_workspace() === target)
                    state.home = current;
            }
        } else if (home && home !== current && stillExists(home)) {
            if (current.active && win.has_focus())
                Main.wm.actionMoveWindow(win, home);
            else
                win.change_workspace(home);
        }
    }
}
