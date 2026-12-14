// Thunderbird for GNOME (shell side).
//
//  * Top bar: Slack-style Thunderbird icon with the unread count, only while
//    Thunderbird runs. Left click: show/hide. Right click: menu with Quit.
//  * Calendar: Thunderbird's events in the clock / notification panel
//    (calendar.js); clicking "Today …" opens Thunderbird's calendar there.
//
// Talks to the "Thunderbird for GNOME" Thunderbird add-on over the Unix socket
// it creates in $XDG_RUNTIME_DIR (protocol: ../addon/api/implementation.js).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as Panel from 'resource:///org/gnome/shell/ui/panel.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {CalendarHook, parseEvents} from './calendar.js';

// Turn either feature off here.
const SHOW_TOPBAR_ICON = true;
const SHOW_CALENDAR = true;

const SOCKET_NAME = 'thunderbird-gnome.sock';
const RUNTIME = GLib.get_user_runtime_dir();
// THUNDERBIRD_GNOME_SOCKET (tests) replaces the list: a test shell must never
// fall back to, and remote-control, the user's real Thunderbird.
const SOCKET_PATHS = GLib.getenv('THUNDERBIRD_GNOME_SOCKET') ? [GLib.getenv('THUNDERBIRD_GNOME_SOCKET')] : [
    `${RUNTIME}/snap.thunderbird/${SOCKET_NAME}`,
    `${RUNTIME}/${SOCKET_NAME}`,
    `${RUNTIME}/app/org.mozilla.Thunderbird/${SOCKET_NAME}`,
    `${RUNTIME}/app/net.thunderbird.Thunderbird/${SOCKET_NAME}`,
    `${RUNTIME}/app/eu.betterbird.Betterbird/${SOCKET_NAME}`,
];
const APP_IDS = [
    'thunderbird_thunderbird.desktop',
    'thunderbird.desktop',
    'org.mozilla.Thunderbird.desktop',
    'net.thunderbird.Thunderbird.desktop',
    'eu.betterbird.Betterbird.desktop',
];
const RECONNECT_S = 2;
// Keep the icon through short reconnects instead of flashing it.
const ICON_GRACE_S = 6;
const DECODER = new TextDecoder('utf-8', {fatal: false});
const WM_CLASS_RE = /thunderbird|betterbird/i;

const DEBUG = !!GLib.getenv('THUNDERBIRD_GNOME_DEBUG');
function log(msg) {
    if (DEBUG)
        console.log(`thunderbird-gnome: ${msg}`);
}

/** Ubuntu AppIndicators' settings (compact mode, icon opacity), if installed. */
function appIndicatorSettings() {
    const id = 'org.gnome.shell.extensions.appindicator';
    const schema = Gio.SettingsSchemaSource.get_default()?.lookup(id, true);
    if (!schema)
        return {compact: false, opacity: 255};
    const settings = new Gio.Settings({settings_schema: schema});
    return {
        compact: schema.has_key('compact-mode-enabled') &&
            settings.get_boolean('compact-mode-enabled'),
        opacity: schema.has_key('icon-opacity') ? settings.get_int('icon-opacity') : 255,
    };
}

function thunderbirdWindows() {
    return global.display.list_all_windows()
        .filter(w => WM_CLASS_RE.test(w.get_wm_class() ?? '') &&
                     w.get_window_type() === 0 /* Meta.WindowType.NORMAL */)
        .sort((a, b) => b.get_user_time() - a.get_user_time());
}

const TrayButton = GObject.registerClass(
class TrayButton extends PanelMenu.Button {
    _init(ext) {
        super._init(0.5, 'Thunderbird', false);
        this._ext = ext;

        const app = APP_IDS.map(id => Shell.AppSystem.get_default().lookup_app(id))
            .find(a => a);
        // Same metrics as Ubuntu's AppIndicator tray icons (Slack, WeChat, …)
        // so it sits evenly among them: a plain 16px icon without the
        // system-status-icon padding, and their compact-mode padding if set.
        const box = new St.Widget({layout_manager: new Clutter.BinLayout()});
        this._icon = new St.Icon({
            gicon: app?.get_icon() ?? new Gio.ThemedIcon({name: 'mail-unread-symbolic'}),
            icon_size: Panel.PANEL_ICON_SIZE ?? 16,
            style: 'padding: 0',
        });
        const look = appIndicatorSettings();
        if (look.compact)
            this.set_style('-natural-hpadding: 10px');
        this._icon.opacity = look.opacity;
        this._badge = new St.Label({
            style_class: 'thunderbird-gnome-badge',
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.START,
            x_expand: true,
            y_expand: true,
            visible: false,
        });
        box.add_child(this._icon);
        box.add_child(this._badge);
        const indicators = new St.BoxLayout({style_class: 'panel-status-indicators-box'});
        indicators.add_child(box);
        this.add_child(indicators);

        // GNOME 50 opens the menu with a click gesture: keep that for the
        // right button only, and give the left button its own gesture.
        // Single or double left click opens Thunderbird.
        this._clickGesture.required_button = Clutter.BUTTON_SECONDARY;
        this._leftClick = new Clutter.ClickGesture({
            required_button: Clutter.BUTTON_PRIMARY,
        });
        this._leftClick.connect('recognize', () => {
            this.menu.close();
            this._ext.present();
        });
        this.add_action(this._leftClick);

        this._toggleItem = this.menu.addAction('Show Thunderbird', () => this._ext.toggle());
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction('Quit Thunderbird', () => this._ext.send('quit'));
    }

    setState(hidden, unread) {
        this._badge.text = unread > 99 ? '99+' : String(unread);
        this._badge.visible = unread > 0;
        this._toggleItem.label.text = hidden ? 'Show Thunderbird' : 'Hide Thunderbird';
        this.accessible_name = unread > 0 ? `Thunderbird, ${unread} unread` : 'Thunderbird';
    }
});

export default class ThunderbirdGnomeExtension extends Extension {
    enable() {
        this._hidden = false;
        this._unread = 0;
        this._button = null;
        this._cancellable = new Gio.Cancellable();
        this._writeQueue = [];
        this._eventsId = 0;
        this._calendar = SHOW_CALENDAR ? new CalendarHook(this) : null;
        this._windowSignals = new Map();
        this._windowCreatedId = global.display.connect('window-created',
            (d, win) => this._onWindowCreated(win));
        for (const win of thunderbirdWindows())
            this._watchWindow(win);
        this._tryConnect();
    }

    disable() {
        this._cancellable.cancel();
        this._disconnect();
        if (this._retryId)
            GLib.source_remove(this._retryId);
        this._retryId = 0;
        if (this._activateId)
            GLib.source_remove(this._activateId);
        this._activateId = 0;
        if (this._iconGraceId)
            GLib.source_remove(this._iconGraceId);
        this._iconGraceId = 0;
        global.display.disconnect(this._windowCreatedId);
        for (const [win, ids] of this._windowSignals)
            ids.forEach(id => win.disconnect(id));
        this._windowSignals = null;
        this._button?.destroy();
        this._button = null;
        this._calendar?.destroy();
        this._calendar = null;
    }

    // --- connection ------------------------------------------------------------

    _scheduleRetry() {
        if (this._retryId || this._cancellable.is_cancelled())
            return;
        this._retryId = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, RECONNECT_S, () => {
            this._retryId = 0;
            this._tryConnect();
            return GLib.SOURCE_REMOVE;
        });
    }

    _tryConnect() {
        const path = SOCKET_PATHS.find(p => GLib.file_test(p, GLib.FileTest.EXISTS));
        if (!path) {
            this._scheduleRetry();
            return;
        }
        const client = new Gio.SocketClient();
        client.connect_async(Gio.UnixSocketAddress.new(path), this._cancellable, (c, res) => {
            try {
                this._conn = c.connect_finish(res);
            } catch (e) {
                if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    this._scheduleRetry(); // stale socket: Thunderbird not running
                return;
            }
            log(`connected to ${path}`);
            this._in = new Gio.DataInputStream({base_stream: this._conn.get_input_stream()});
            this._out = this._conn.get_output_stream();
            this._ensureButton();
            this._readLine();
            this._calendar?.refresh();
        });
    }

    _readLine() {
        this._in.read_line_async(GLib.PRIORITY_DEFAULT, this._cancellable, (s, res) => {
            let line;
            try {
                // Bytes + lenient decoding: one badly encoded message must
                // not look like a lost connection.
                const [bytes] = s.read_line_finish(res);
                line = bytes === null ? null : DECODER.decode(bytes);
            } catch (e) {
                if (e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                    return;
                log(`read error: ${e}`);
                line = null;
            }
            if (line === null) {
                log('disconnected (EOF)');
                this._disconnect();
                this._scheduleRetry();
                return;
            }
            this._onLine(line.trim());
            this._readLine();
        });
    }

    _disconnect() {
        try {
            this._conn?.close(null);
        } catch {}
        this._conn = this._in = this._out = null;
        this._writeQueue = [];
        this._writing = false;
        this._calendar?.refresh();
        if (this._button && !this._iconGraceId && !this._cancellable.is_cancelled()) {
            this._iconGraceId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, ICON_GRACE_S, () => {
                this._iconGraceId = 0;
                if (!this.connected) {
                    this._button?.destroy();
                    this._button = null;
                }
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    get connected() {
        return !!this._out;
    }

    send(command) {
        if (!this._out)
            return;
        log(`send ${command}`);
        this._writeQueue.push(new TextEncoder().encode(`${command}\n`));
        this._flush();
    }

    // One write at a time: GIO refuses overlapping writes on a stream.
    _flush() {
        if (this._writing || !this._out || !this._writeQueue.length)
            return;
        this._writing = true;
        const out = this._out;
        out.write_all_async(this._writeQueue.shift(), GLib.PRIORITY_DEFAULT,
            this._cancellable, (s, res) => {
                try {
                    s.write_all_finish(res);
                } catch (e) {
                    log(`write failed: ${e}`);
                }
                if (out !== this._out)
                    return; // reconnected meanwhile
                this._writing = false;
                this._flush();
            });
    }

    // --- calendar (used by calendar.js) ------------------------------------------

    requestEvents(begin, end) {
        if (!this.connected)
            return;
        this._eventsId++;
        this.send(`events ${this._eventsId} ${begin.getTime()} ${end.getTime()}`);
    }

    openCalendar(day) {
        this._wantFocus = true;
        this.send(`calendar ${day}`);
        this._activateSoon();
    }

    _onLine(line) {
        log(`got ${line.slice(0, 200)}`);
        const ev = /^events (\d+) (.*)$/.exec(line);
        if (ev) {
            // Only the answer to the latest request (the month may have changed).
            if (Number(ev[1]) === this._eventsId && this._calendar?.source) {
                try {
                    this._calendar.source.setEvents(parseEvents(ev[2]));
                } catch (e) {
                    console.warn(`thunderbird-gnome: bad events: ${e}`);
                }
            }
            return;
        }
        if (line === 'calendar-changed') {
            this._calendar?.refresh();
            return;
        }
        const m = /^state (\d) (\d+)$/.exec(line);
        if (!m)
            return;
        const wasHidden = this._hidden;
        this._hidden = m[1] === '1';
        this._unread = Number(m[2]);
        this._button?.setState(this._hidden, this._unread);
        if (wasHidden && !this._hidden && this._wantFocus)
            this._activateSoon();
    }

    _ensureButton() {
        if (this._iconGraceId) {
            GLib.source_remove(this._iconGraceId);
            this._iconGraceId = 0;
        }
        if (this._button || !SHOW_TOPBAR_ICON)
            return;
        this._button = new TrayButton(this);
        this._button.setState(this._hidden, this._unread);
        Main.panel.addToStatusArea(this.uuid, this._button);
    }

    // --- show / hide -----------------------------------------------------------

    /** Show Thunderbird and bring it to the front (icon click). */
    present() {
        if (this._hidden) {
            this._wantFocus = true;
            this.send('show');
            return;
        }
        const [win] = thunderbirdWindows();
        if (win)
            Main.activateWindow(win);
        else
            this.send('show');
    }

    toggle() {
        const focused = global.display.focus_window;
        const tbFocused = focused && WM_CLASS_RE.test(focused.get_wm_class() ?? '');
        if (this._hidden) {
            this._wantFocus = true;
            this.send('show');
        } else if (tbFocused) {
            this.send('hide');
        } else {
            // Visible but behind other windows / minimized: bring it up.
            const [win] = thunderbirdWindows();
            if (win)
                Main.activateWindow(win);
            else
                this.send('show');
        }
    }

    _onWindowCreated(win) {
        // wm_class may only be set once the client commits; check a bit later.
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            if (this._windowSignals && WM_CLASS_RE.test(win.get_wm_class() ?? '')) {
                this._watchWindow(win);
                if (this._wantFocus)
                    this._activateSoon();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    // Minimizing Thunderbird (its – button, Super+H, ...) hides it to the
    // top bar instead, while the add-on is connected.
    _watchWindow(win) {
        if (this._windowSignals.has(win))
            return;
        const ids = [
            win.connect('notify::minimized', () => {
                if (win.minimized && this._out) {
                    log('minimized -> hide');
                    this.send('hide');
                }
            }),
            win.connect('unmanaged', () => {
                ids.forEach(id => win.disconnect(id));
                this._windowSignals?.delete(win);
            }),
        ];
        this._windowSignals.set(win, ids);
    }

    // Thunderbird can't take focus by itself on Wayland; do it for it once the
    // window is mapped again.
    _activateSoon() {
        if (this._activateId)
            GLib.source_remove(this._activateId);
        this._activateId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
            this._activateId = 0;
            const [win] = thunderbirdWindows();
            if (win) {
                this._wantFocus = false;
                Main.activateWindow(win);
            }
            return GLib.SOURCE_REMOVE;
        });
    }
}
