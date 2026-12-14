// Single Display: a Quick Settings toggle that turns off every display except
// the main (primary) one, and puts the previous layout back when switched
// off. Made for Zoom on Wayland, whose annotation tools only work when a
// single display is in use.
//
// How it works
//   * Talks to Mutter over org.gnome.Mutter.DisplayConfig, the same API
//     GNOME Settings uses. GetCurrentState gives the displays and layout;
//     ApplyMonitorsConfig applies a new one.
//   * Configs are applied with method TEMPORARY: nothing is written to
//     ~/.config/monitors.xml and GNOME doesn't show "Keep these display
//     settings?". The next plug/unplug or lid change brings back your normal
//     saved layout anyway.
//   * "Main" means whatever display is primary right now (the one with the
//     top bar, set in Settings > Displays). Nothing is hardcoded. The ›
//     menu lets you keep a different display instead.
//   * When the lid is closed (UPower LidIsClosed) the laptop panel doesn't
//     count as a usable display.
//   * The layout from before going single is remembered (in module scope, so
//     it survives the lock screen disabling the extension). It's restored
//     only if the same displays are still connected; otherwise all usable
//     displays are lit side by side with the main one first.
//   * The toggle state is read from Mutter after every change, so it stays
//     right if the layout is changed elsewhere (Settings, Super+P, hotplug).

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';

import * as D from './displays.js';

const MUTTER_BUS = 'org.gnome.Mutter.DisplayConfig';
const MUTTER_PATH = '/org/gnome/Mutter/DisplayConfig';
const MUTTER_IFACE = 'org.gnome.Mutter.DisplayConfig';
const METHOD_TEMPORARY = 1;
const ICON = 'video-display-symbolic';
const TITLE = 'Single Display';

// Survives disable/enable (e.g. the lock screen), not a shell restart.
let savedLayout = null;

function call(bus, name, path, iface, method, params, replyType) {
    return new Promise((resolve, reject) => {
        bus.call(name, path, iface, method, params,
            replyType ? new GLib.VariantType(replyType) : null,
            Gio.DBusCallFlags.NONE, 5000, null,
            (conn, res) => {
                try {
                    resolve(conn.call_finish(res).recursiveUnpack());
                } catch (e) {
                    reject(e);
                }
            });
    });
}

async function lidIsClosed() {
    try {
        const [closed] = await call(Gio.DBus.system, 'org.freedesktop.UPower',
            '/org/freedesktop/UPower', 'org.freedesktop.DBus.Properties', 'Get',
            new GLib.Variant('(ss)', ['org.freedesktop.UPower', 'LidIsClosed']), '(v)');
        return !!closed;
    } catch {
        return false; // no UPower / no lid: treat as open
    }
}

async function getState() {
    const [raw, lidClosed] = await Promise.all([
        call(Gio.DBus.session, MUTTER_BUS, MUTTER_PATH, MUTTER_IFACE,
            'GetCurrentState', null, '(ua((ssss)a(siiddada{sv})a{sv})a(iiduba(ssss)a{sv})a{sv})'),
        lidIsClosed(),
    ]);
    return D.parseState(raw, {lidClosed});
}

function apply(state, logicalMonitors) {
    return call(Gio.DBus.session, MUTTER_BUS, MUTTER_PATH, MUTTER_IFACE,
        'ApplyMonitorsConfig',
        new GLib.Variant('(uua(iiduba(ssa{sv}))a{sv})',
            [state.serial, METHOD_TEMPORARY, logicalMonitors, {}]),
        null);
}

const SingleDisplayToggle = GObject.registerClass(
class SingleDisplayToggle extends QuickSettings.QuickMenuToggle {
    _init() {
        super._init({title: TITLE, iconName: ICON, toggleMode: false});
        this.menu.setHeader(ICON, TITLE, 'Turn off all other displays');

        this._displaysSection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._displaysSection);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._restoreItem = this.menu.addAction('Use All Displays', () => this.restore());
        this.menu.addSettingsAction('Display Settings', 'gnome-display-panel.desktop');

        this._state = null;
        this._busy = false;
        this.visible = false;
        this.connect('clicked', () => (this.checked ? this.restore() : this.keepOnly(null)));
        this.connect('destroy', () => (this._destroyed = true));
        this.refresh();
    }

    async refresh() {
        let state;
        try {
            state = await getState();
        } catch (e) {
            console.warn(`single-display: GetCurrentState failed: ${e.message}`);
            return;
        }
        if (this._destroyed)
            return;
        this._state = state;
        this._sync();
    }

    _sync() {
        const state = this._state;
        this.visible = D.canToggle(state) || D.isSingle(state);
        this.checked = D.isSingle(state);
        const lit = state.logicalMonitors.flatMap(l => l.connectors);
        const name = c => state.monitors.find(m => m.connector === c)?.displayName ?? c;
        this.subtitle = this.checked ? name(lit[0]) : null;
        this._restoreItem.setSensitive(this.checked);

        // Which display is "main": the current primary, or, while single,
        // the primary of the layout we will restore.
        const savedPrimary = D.snapshotMatches(state, savedLayout)
            ? savedLayout.logicalMonitors.find(l => l.primary)?.connectors[0]
            : null;
        const main = this.checked ? savedPrimary : D.primaryConnector(state);

        this._displaysSection.removeAll();
        this._displaysSection.addMenuItem(
            new PopupMenu.PopupMenuItem('Keep only', {reactive: false, style_class: 'popup-subtitle-menu-item'}));
        for (const mon of D.usableMonitors(state)) {
            const label = mon.connector === main ? `${mon.displayName} (main)` : mon.displayName;
            const item = this._displaysSection.addAction(label, () => this.keepOnly(mon.connector));
            item.setOrnament(this.checked && lit[0] === mon.connector
                ? PopupMenu.Ornament.CHECK : PopupMenu.Ornament.NONE);
        }
    }

    // Keep only `connector` lit (null: the current main display).
    async keepOnly(connector) {
        await this._run(async () => {
            const state = await getState();
            if (!D.canToggle(state))
                return;
            if (!D.isSingle(state))
                savedLayout = D.snapshot(state);
            const target = connector ?? D.primaryConnector(state);
            await apply(state, D.buildSingleConfig(state, target));
        });
    }

    async restore() {
        await this._run(async () => {
            const state = await getState();
            if (!D.isSingle(state))
                return;
            const config = D.snapshotMatches(state, savedLayout)
                ? D.buildRestoreConfig(state, savedLayout)
                : D.buildAllConfig(state);
            try {
                await apply(state, config);
            } catch (e) {
                // e.g. a saved mode is gone: fall back to a plain layout.
                console.warn(`single-display: restore failed (${e.message}), using default layout`);
                const fresh = await getState();
                await apply(fresh, D.buildAllConfig(fresh));
            }
            savedLayout = null;
        });
    }

    async _run(fn) {
        if (this._busy)
            return;
        this._busy = true;
        try {
            await fn();
        } catch (e) {
            console.error(`single-display: ${e.message}`);
            Main.notifyError(TITLE, `Could not change displays: ${e.message}`);
        } finally {
            this._busy = false;
            if (!this._destroyed)
                this.refresh();
        }
    }
});

const SingleDisplayIndicator = GObject.registerClass(
class SingleDisplayIndicator extends QuickSettings.SystemIndicator {
    _init() {
        super._init();
        this._toggle = new SingleDisplayToggle();
        this.quickSettingsItems.push(this._toggle);

        // Layout changes from anywhere (us, Settings, hotplug, lid).
        this._signalId = Gio.DBus.session.signal_subscribe(MUTTER_BUS, MUTTER_IFACE,
            'MonitorsChanged', MUTTER_PATH, null, Gio.DBusSignalFlags.NONE,
            () => this._toggle.refresh());
        this._lidSignalId = Gio.DBus.system.signal_subscribe('org.freedesktop.UPower',
            'org.freedesktop.DBus.Properties', 'PropertiesChanged', '/org/freedesktop/UPower',
            null, Gio.DBusSignalFlags.NONE, () => this._toggle.refresh());
    }

    destroy() {
        Gio.DBus.session.signal_unsubscribe(this._signalId);
        Gio.DBus.system.signal_unsubscribe(this._lidSignalId);
        this.quickSettingsItems.forEach(item => item.destroy());
        super.destroy();
    }
});

export default class SingleDisplayExtension extends Extension {
    enable() {
        this._indicator = new SingleDisplayIndicator();
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._indicator);
    }

    // Displays are left as they are: disable() also runs when the screen
    // locks, and a Zoom call shouldn't get its layout changed by that.
    disable() {
        this._indicator?.destroy();
        this._indicator = null;
    }
}
