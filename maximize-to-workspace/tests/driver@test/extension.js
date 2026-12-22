import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const wait = (ms = 550) => new Promise(resolve =>
    GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, ms, resolve));
const find = title => global.get_window_actors().map(a => a.meta_window)
    .find(win => win.get_title() === title);

function check(label, result) {
    if (!result)
        throw new Error(label);
    console.log(`MTW OK ${label}`);
}

export default class Driver extends Extension {
    enable() {
        if (this._started)
            return;
        this._started = true;
        this._run().catch(e => console.error(`MTW FAIL ${e}\n${e.stack}`));
    }

    disable() {}

    async _run() {
        for (let i = 0; i < 80 && !['A', 'B', 'C'].every(find); i++)
            await wait(100);
        await wait(800);
        Main.overview.hide();
        await wait();
        const [a, b, c] = ['A', 'B', 'C'].map(find);
        const manager = global.workspace_manager;
        const active = () => manager.get_active_workspace();
        const focus = win => win.activate(global.get_current_time());
        const home = active();
        a.move_to_monitor(0);
        b.move_to_monitor(0);
        c.move_to_monitor(1);
        focus(a);
        await wait();
        check('setup', [a, b, c].every(w => w.get_workspace() === home) && a.has_focus());

        b.maximize();
        await wait();
        check('background maximize leaves focus alone', a.has_focus() && b.get_workspace() === home);
        b.unmaximize();
        a.make_fullscreen();
        await wait();
        check('fullscreen stays in place', a.fullscreen && active() === home);
        a.unmake_fullscreen();
        await wait();
        a.maximize();
        await wait();
        const solo = active();
        check('maximize moves and follows', solo !== home && a.get_workspace() === solo &&
            a.has_focus() && a.is_maximized() && b.get_workspace() === home);
        check('second display stays visible', c.get_workspace() === solo && c.get_compositor_private().visible);
        a.unmaximize();
        await wait();
        check('restore returns and focuses', active() === home && a.get_workspace() === home && a.has_focus());
        check('empty workspace reclaimed', manager.n_workspaces === 2);

        focus(c);
        await wait();
        c.maximize();
        await wait();
        check('already alone on monitor', active() === home && c.get_workspace() === home);
        c.unmaximize();
        focus(a);
        await wait();
        a.set_maximize_flags(Meta.MaximizeFlags.VERTICAL);
        await wait();
        check('one axis only', active() === home && a.get_workspace() === home);
        a.unmaximize();
        await wait();

        a.maximize();
        await wait();
        Main.wm.actionMoveWindow(c, home);
        await wait();
        check('other monitor switch keeps maximized window visible', a.get_workspace() === active());
        focus(a);
        await wait();
        a.unmaximize();
        await wait();
        check('restore after monitor swap', a.get_workspace() === b.get_workspace() && a.has_focus());
        a.maximize();
        await wait();
        const manual = manager.get_workspace_by_index(manager.n_workspaces - 1);
        Main.wm.actionMoveWindow(a, manual);
        await wait();
        a.unmaximize();
        await wait();
        check('manual move wins', a.get_workspace() === manual && active() === manual);
        // Use stock GNOME for the remaining checks.
        Main.extensionManager.disableExtension('independent-workspaces@chenxi');
        await wait();
        const mutter = new Gio.Settings({schema_id: 'org.gnome.mutter'});
        mutter.set_boolean('workspaces-only-on-primary', false);
        await wait();
        b.change_workspace(manual);
        c.change_workspace(manual);
        focus(a);
        await wait();
        a.stick();
        a.maximize();
        await wait();
        check('sticky window stays pinned', a.is_on_all_workspaces() && active() === manual);
        a.unmaximize();
        a.unstick();
        await wait();
        const prefs = new Gio.Settings({schema_id: 'org.gnome.desktop.wm.preferences'});
        prefs.set_int('num-workspaces', 2);
        mutter.set_boolean('dynamic-workspaces', false);
        await wait();
        const spare = manager.get_workspace_by_index(1);
        c.change_workspace(spare);
        await wait();
        a.maximize();
        await wait();
        check('full fixed layout leaves window in place', manager.n_workspaces === 2 &&
            a.get_workspace() === manual && a.has_focus() && a.is_maximized());
        a.unmaximize();
        c.change_workspace(manual);
        await wait();
        a.maximize();
        await wait();
        check('fixed layout uses spare workspace', active() === spare && a.get_workspace() === spare);
        a.unmaximize();
        await wait();
        check('fixed layout returns', active() === manual && a.get_workspace() === manual);
        mutter.set_boolean('dynamic-workspaces', true);
        await wait();
        a.maximize();
        await wait();
        const alone = active();
        check('stock GNOME moves to a free workspace', alone !== manual && a.get_workspace() === alone &&
            b.get_workspace() === manual && c.get_workspace() === manual);
        b.delete(global.get_current_time());
        c.delete(global.get_current_time());
        await wait();
        a.unmaximize();
        await wait();
        check('removed home is ignored', active() === alone && a.get_workspace() === alone &&
            manager.n_workspaces === 2);
        console.log('MTW DONE');
    }
}
