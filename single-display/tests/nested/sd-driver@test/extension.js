// Drives single-display@chenxi inside a nested test shell and logs SDTEST lines.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const log = o => console.log(`SDTEST ${JSON.stringify(o)}`);
const wait = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => (r(), GLib.SOURCE_REMOVE)));
// Async: a sync call from inside the shell to Mutter would deadlock.
async function layout() {
    const reply = await new Promise((resolve, reject) => Gio.DBus.session.call('org.gnome.Mutter.DisplayConfig',
        '/org/gnome/Mutter/DisplayConfig', 'org.gnome.Mutter.DisplayConfig', 'GetCurrentState',
        null, null, Gio.DBusCallFlags.NONE, 5000, null, (c, res) => {
            try { resolve(c.call_finish(res)); } catch (e) { reject(e); }
        }));
    const [, monitors, lms] = reply.recursiveUnpack();
    return {
        connectors: monitors.map(m => m[0][0]),
        lit: lms.map(([x, y, s, t, primary, specs]) => `${specs.map(c => c[0]).join('+')}@${x},${y}${primary ? '*' : ''}`),
    };
}

export default class Driver {
    enable() { this._run().catch(e => log({error: e.message})); }
    disable() {}
    async _run() {
        await wait(1500);
        const before = await layout();
        log({before});
        // Safety: only ever drive the nested shell's virtual monitors.
        if (!before.connectors.every(c => c.startsWith('Meta-')))
            return log({error: 'not a test session, refusing', connectors: before.connectors});
        const ext = Main.extensionManager.lookup('single-display@chenxi');
        const toggle = ext?.stateObj?._indicator?._toggle;
        if (!toggle)
            return log({error: 'toggle not found', state: ext?.state});
        log({visible: toggle.visible, checked: toggle.checked});

        toggle.emit('clicked', 1); await wait(1500);
        log({afterOn: await layout(), checked: toggle.checked, subtitle: toggle.subtitle});

        // Switch to the other display via the menu path.
        const now = await layout();
        const other = now.connectors.find(c => !now.lit[0].startsWith(c));
        await toggle.keepOnly(other); await wait(1000);
        log({afterSwitch: await layout(), checked: toggle.checked});

        toggle.emit('clicked', 1); await wait(1500);
        log({afterOff: await layout(), checked: toggle.checked, subtitle: toggle.subtitle});
        log({done: true});
    }
}
