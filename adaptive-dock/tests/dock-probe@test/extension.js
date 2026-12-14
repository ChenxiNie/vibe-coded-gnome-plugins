import * as UbuntuDock from 'file:///usr/share/gnome-shell/extensions/ubuntu-dock@ubuntu.com/extension.js';
import GLib from 'gi://GLib';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// Observe the actual dock actors in the isolated test shell.
export default class Probe {
    enable() {
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
            const manager = UbuntuDock.dockManager;
            const positions = manager?._allDocks.map(dock => {
                const m = Main.layoutManager.monitors[dock.monitorIndex];
                return m ? `${m.x},${m.y}` : '?';
            }).sort();
            if (positions)
                GLib.file_set_contents(GLib.getenv('PROBE_FILE'), positions.join(' '));
            return GLib.SOURCE_CONTINUE;
        });
    }

    disable() {
        GLib.Source.remove(this._timer);
    }
}
