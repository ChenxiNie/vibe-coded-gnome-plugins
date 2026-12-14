import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {dockTarget} from './layout.js';

const MUTTER = 'org.gnome.Mutter.DisplayConfig';
const PATH = '/org/gnome/Mutter/DisplayConfig';
const KEYS = ['multi-monitor', 'preferred-monitor', 'preferred-monitor-by-connector'];

export class AdaptiveDock {
    constructor(state) {
        this._state = state;
        this._dock = new Gio.Settings({schema_id: 'org.gnome.shell.extensions.dash-to-dock'});
        this._dock.delay(); // Apply connector and mode together.
    }

    start() {
        this._subscription = Gio.DBus.session.signal_subscribe(MUTTER, MUTTER,
            'MonitorsChanged', PATH, null, Gio.DBusSignalFlags.NONE, () => this._refresh());
        this._position = this._dock.connect('changed::dock-position', () => this._refresh());
        this._refresh();
    }

    stop() {
        Gio.DBus.session.signal_unsubscribe(this._subscription);
        this._dock.disconnect(this._position);
        this._pending?.cancel();
        this.restore();
    }

    _refresh() {
        // A newer hotplug event or disable can supersede an in-flight reply.
        this._pending?.cancel();
        if (this._dock.get_string('dock-position') !== 'LEFT') {
            this.restore();
            return;
        }

        const pending = new Gio.Cancellable();
        this._pending = pending;
        Gio.DBus.session.call(MUTTER, PATH, MUTTER, 'GetCurrentState', null, null,
            Gio.DBusCallFlags.NONE, 5000, pending, (bus, result) => {
                try {
                    const reply = bus.call_finish(result);
                    if (!pending.is_cancelled())
                        this._apply(dockTarget(reply.recursiveUnpack()));
                } catch (error) {
                    if (!pending.is_cancelled())
                        console.error('Adaptive Dock could not update placement', error);
                }
            });
    }

    _apply(target) {
        if (!target) {
            this.restore();
            return;
        }

        const changes = {'multi-monitor': new GLib.Variant('b', target.all)};
        if (!target.all) {
            changes['preferred-monitor'] = new GLib.Variant('i', -2); // Select by connector.
            changes['preferred-monitor-by-connector'] = new GLib.Variant('s', target.connector);
        }
        const updates = Object.entries(changes).filter(([key, value]) =>
            !value.equal(this._dock.get_value(key)));
        if (!updates.length)
            return;

        // Preserve unset keys as well as explicit choices across shell restarts.
        if (this._state.get_value('original').deepUnpack() === null) {
            const original = {};
            for (const key of KEYS) {
                const value = this._dock.get_user_value(key);
                if (value !== null)
                    original[key] = value;
            }
            if (!this._state.set_value('original', new GLib.Variant('ma{sv}', original)))
                throw new Error('Unable to save the original dock settings');
        }

        for (const [key, value] of updates)
            this._dock.set_value(key, value);
        this._dock.apply();
    }

    restore() {
        const original = this._state.get_value('original').deepUnpack();
        if (original === null)
            return;

        for (const key of KEYS) {
            if (key in original)
                this._dock.set_value(key, original[key]);
            else
                this._dock.reset(key);
        }
        this._dock.apply();
        this._state.reset('original');
    }
}
