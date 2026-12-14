// Test driver for the nested run: logs every "Verification code" banner and
// the clipboard, and presses "Fill in" on each.
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

function out(obj) {
    console.log(`OTPTEST ${JSON.stringify(obj)}`);
}

export default class Driver extends Extension {
    enable() {
        this._id = Main.messageTray.connect('source-added', (tray, source) => {
            if (source.title !== 'Verification code')
                return;
            source.connect('notification-added', (s, n) => {
                St.Clipboard.get_default().get_text(St.ClipboardType.CLIPBOARD,
                    (c, text) => out({banner: n.title, body: n.body, clipboard: text,
                        actions: n.actions.map(a => a.label)}));
                if (n.actions.length) {
                    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
                        out({press: n.actions[0].label});
                        n.actions[0].activate();
                        return GLib.SOURCE_REMOVE;
                    });
                }
            });
        });
        out({ready: true});
    }

    disable() {
        Main.messageTray.disconnect(this._id);
    }
}
