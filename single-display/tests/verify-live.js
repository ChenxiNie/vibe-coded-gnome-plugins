// Safe check against the running session: builds the configs the extension
// would apply and asks Mutter to VERIFY them (method 0). Nothing changes on
// screen.  Run with:  gjs -m tests/verify-live.js
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';
import * as D from '../displays.js';

const bus = Gio.DBus.session;
const dc = (method, params, type) => bus.call_sync('org.gnome.Mutter.DisplayConfig',
    '/org/gnome/Mutter/DisplayConfig', 'org.gnome.Mutter.DisplayConfig', method, params,
    type ? new GLib.VariantType(type) : null, Gio.DBusCallFlags.NONE, 5000, null);
let lidClosed = false;
try {
    lidClosed = Gio.DBus.system.call_sync('org.freedesktop.UPower', '/org/freedesktop/UPower',
        'org.freedesktop.DBus.Properties', 'Get', new GLib.Variant('(ss)', ['org.freedesktop.UPower', 'LidIsClosed']),
        null, Gio.DBusCallFlags.NONE, 2000, null).recursiveUnpack()[0];
} catch {}
const state = D.parseState(dc('GetCurrentState', null, null).recursiveUnpack(), {lidClosed});
print(`lid closed: ${lidClosed}; displays: ${state.monitors.map(m => `${m.connector}${m.usable ? '' : '(unusable)'}`).join(', ')}`);
print(`main (primary): ${D.primaryConnector(state)}; single now: ${D.isSingle(state)}`);

let fail = 0;
function verify(name, config) {
    try {
        dc('ApplyMonitorsConfig', new GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})', [state.serial, 0, config, {}]), null);
        print(`ok   - Mutter accepts ${name}: ${JSON.stringify(config)}`);
    } catch (e) {
        fail = 1;
        print(`FAIL - ${name}: ${e.message}`);
    }
}
if (!D.canToggle(state)) {
    print('only one usable display; nothing to verify');
} else {
    for (const m of D.usableMonitors(state))
        verify(`keep only ${m.connector}`, D.buildSingleConfig(state, m.connector));
    if (!D.isSingle(state))
        verify('restore from snapshot', D.buildRestoreConfig(state, D.snapshot(state)));
    verify('fallback all-displays layout', D.buildAllConfig(state));
}
System.exit(fail);
