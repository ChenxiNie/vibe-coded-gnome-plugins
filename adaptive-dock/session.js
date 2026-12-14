// GNOME discovers new local extensions at login. Run the same controller
// in a transient user unit until this first Wayland session ends.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GLibUnix from 'gi://GLibUnix';
import {AdaptiveDock} from './dock.js';

const uuid = 'adaptive-dock@chenxi';
const shell = new Gio.Settings({schema_id: 'org.gnome.shell'});
const state = new Gio.Settings({schema_id: 'org.gnome.shell.extensions.adaptive-dock'});
const dock = new AdaptiveDock(state);

function setListed(key, include) {
    const list = shell.get_strv(key);
    if (list.includes(uuid) !== include)
        shell.set_strv(key, include ? [...list, uuid] : list.filter(id => id !== uuid));
}

if (ARGV[0] === 'enable') {
    setListed('disabled-extensions', false);
    setListed('enabled-extensions', true);
} else if (ARGV[0] === 'remove') {
    setListed('enabled-extensions', false);
    setListed('disabled-extensions', false);
    dock.restore();
} else if (ARGV[0] === 'run') {
    const loop = new GLib.MainLoop(null, false);
    GLibUnix.signal_add(GLib.PRIORITY_DEFAULT, 15, () => {
        loop.quit();
        return GLib.SOURCE_REMOVE;
    });
    dock.start();
    loop.run();
    dock.stop();
} else {
    throw new Error('Expected enable, remove or run');
}
Gio.Settings.sync();
