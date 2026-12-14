// Ulauncher Focus — activate the Ulauncher window as soon as it is mapped.
//
// Ulauncher runs under XWayland (GDK_BACKEND=x11). It is toggled from Toshy
// via `ulauncher-toggle` (D-Bus + `wmctrl -a`). When the focused window is a
// native Wayland client, mutter's focus-stealing prevention ignores the X11
// activation request, so the launcher appears without keyboard focus.
// Activating from inside the shell bypasses that.

import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const TITLE = 'Ulauncher - Application Launcher';

function isUlauncher(win) {
    if (!win)
        return false;
    const cls = `${win.get_wm_class() ?? ''} ${win.get_wm_class_instance() ?? ''}`.toLowerCase();
    return cls.includes('ulauncher') || win.get_title() === TITLE;
}

export default class UlauncherFocusExtension extends Extension {
    enable() {
        this._sources = new Set();
        this._createdId = global.display.connect('window-created',
            (_d, win) => this._onWindow(win));
        // Ulauncher's window is re-created on every show (hidden X11 windows
        // are unmanaged), but it may also just ask for attention when denied.
        this._attentionId = global.display.connect('window-demands-attention',
            (_d, win) => { if (isUlauncher(win)) this._activate(win); });
    }

    disable() {
        global.display.disconnect(this._createdId);
        global.display.disconnect(this._attentionId);
        for (const id of this._sources)
            GLib.source_remove(id);
        this._sources = null;
    }

    _onWindow(win) {
        // wm_class/title may not be set yet at creation; check once idle.
        const id = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._sources.delete(id);
            if (isUlauncher(win))
                this._activate(win);
            return GLib.SOURCE_REMOVE;
        });
        this._sources.add(id);
    }

    _activate(win) {
        if (win.has_focus())
            return;
        Main.activateWindow(win, global.get_current_time());
        // Retry shortly in case the first request raced the map.
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 60, () => {
            this._sources.delete(id);
            if (!win.has_focus() && win.showing_on_its_workspace?.())
                Main.activateWindow(win, global.get_current_time());
            return GLib.SOURCE_REMOVE;
        });
        this._sources.add(id);
    }
}
