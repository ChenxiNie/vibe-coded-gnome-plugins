// Read-only check against the active Mutter session.
import Gio from 'gi://Gio';
import {dockTarget} from '../layout.js';

const iface = 'org.gnome.Mutter.DisplayConfig';
const state = Gio.DBus.session.call_sync(iface, '/org/gnome/Mutter/DisplayConfig',
    iface, 'GetCurrentState', null, null, Gio.DBusCallFlags.NONE, 5000, null).recursiveUnpack();
const dock = new Gio.Settings({schema_id: 'org.gnome.shell.extensions.dash-to-dock'});
const left = dock.get_string('dock-position') === 'LEFT';
print(JSON.stringify({
    displays: state[2].map(([x, y, scale, , primary, [[connector]]]) =>
        ({connector, x, y, scale, primary})),
    target: left ? dockTarget(state) : null,
    multiMonitor: dock.get_boolean('multi-monitor'),
    preferredMonitor: dock.get_int('preferred-monitor'),
    preferredConnector: dock.get_string('preferred-monitor-by-connector'),
}, null, 2));
