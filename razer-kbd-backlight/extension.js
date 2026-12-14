// Razer Keyboard Backlight: keyboard backlight control for Razer laptops
// (e.g. Blade 14), using the OpenRazer daemon, merged into the Quick Settings
// display brightness slider's dropdown.
//
// How it works
//   * The openrazer-daemon user service owns org.razer on the session bus and
//     exposes each device at /org/razer/device/<serial>. Keyboards (laptops
//     report device type "keyboard") carry razer.device.lighting.brightness
//     with getBrightness/setBrightness, a double in 0..100.
//   * We watch the bus name, pick the first keyboard device, and show the
//     control only while one exists (device_added/device_removed re-scan).
//   * The daemon emits no signal when brightness changes elsewhere (e.g.
//     Polychromatic), so we re-read the value whenever Quick Settings opens.
//   * Slider motion is coalesced: at most one setBrightness in flight every
//     SEND_INTERVAL_MS, always carrying the latest value.
//   * UI: a "Keyboard Backlight" row is added to the menu behind the display
//     brightness slider's › arrow, and the arrow is kept visible while a
//     keyboard exists. GNOME's own per-monitor list is hidden when there is
//     only one display (it would just duplicate the main slider). If the
//     brightness slider can't be found, a standalone keyboard slider is
//     added to Quick Settings instead.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as QuickSettings from 'resource:///org/gnome/shell/ui/quickSettings.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

const BUS_NAME = 'org.razer';
const ROOT_PATH = '/org/razer';
const BRIGHTNESS_IFACE = 'razer.device.lighting.brightness';
const SEND_INTERVAL_MS = 60;
const KBD_NAME = 'Keyboard Backlight';
const KBD_ICON = 'keyboard-brightness-symbolic';

function dbusCall(path, iface, method, params, replyType) {
    return new Promise((resolve, reject) => {
        Gio.DBus.session.call(BUS_NAME, path, iface, method, params,
            replyType ? new GLib.VariantType(replyType) : null,
            Gio.DBusCallFlags.NONE, 2000, null,
            (conn, res) => {
                try {
                    resolve(conn.call_finish(res).deepUnpack());
                } catch (e) {
                    reject(e);
                }
            });
    });
}

// Finds the Razer keyboard and keeps one Slider in sync with its brightness.
// Emits 'device-changed' when the keyboard appears or disappears.
const KeyboardBacklight = GObject.registerClass({
    Signals: {'device-changed': {}},
}, class KeyboardBacklight extends GObject.Object {
    _init() {
        super._init();
        this._devicePath = null;
        this._slider = null;
        this._pending = null; // latest value (0..100) not yet sent
        this._sendTimeoutId = 0;
        this._updating = false;

        this._signalIds = [];
        this._watchId = Gio.bus_watch_name(Gio.BusType.SESSION, BUS_NAME,
            Gio.BusNameWatcherFlags.NONE,
            () => this._scan(),
            () => this._setDevicePath(null));
        for (const signal of ['device_added', 'device_removed']) {
            this._signalIds.push(Gio.DBus.session.signal_subscribe(BUS_NAME,
                'razer.devices', signal, ROOT_PATH, null,
                Gio.DBusSignalFlags.NONE, () => this._scan()));
        }
    }

    get available() {
        return this._devicePath !== null;
    }

    // Drive `slider` (0..1); replaces any previously attached slider.
    attachSlider(slider) {
        this._slider?.disconnectObject(this);
        this._slider = slider;
        slider.connectObject('notify::value', () => {
            if (this._updating)
                return;
            this._pending = Math.round(slider.value * 100);
            this._scheduleSend();
        }, this);
        this.refresh();
    }

    _setDevicePath(path) {
        if (path === this._devicePath)
            return;
        this._devicePath = path;
        this.emit('device-changed');
        if (path)
            this.refresh();
    }

    async refresh() {
        // Don't clobber the slider while the user is dragging it.
        if (!this._devicePath || !this._slider ||
            this._pending !== null || this._sendTimeoutId)
            return;
        try {
            const [value] = await dbusCall(this._devicePath, BRIGHTNESS_IFACE,
                'getBrightness', null, '(d)');
            if (!this._slider)
                return;
            this._updating = true;
            this._slider.value = Math.max(0, Math.min(1, value / 100));
            this._updating = false;
        } catch (e) {
            console.warn(`razer-kbd-backlight: getBrightness failed: ${e.message}`);
        }
    }

    _scheduleSend() {
        if (this._sendTimeoutId)
            return;
        this._send();
        this._sendTimeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SEND_INTERVAL_MS, () => {
            this._sendTimeoutId = 0;
            if (this._pending !== null)
                this._scheduleSend();
            return GLib.SOURCE_REMOVE;
        });
    }

    _send() {
        if (this._pending === null || !this._devicePath)
            return;
        const value = this._pending;
        this._pending = null;
        dbusCall(this._devicePath, BRIGHTNESS_IFACE, 'setBrightness',
            new GLib.Variant('(d)', [value]), null).catch(e =>
            console.warn(`razer-kbd-backlight: setBrightness failed: ${e.message}`));
    }

    async _scan() {
        let found = null;
        try {
            const [serials] = await dbusCall(ROOT_PATH, 'razer.devices',
                'getDevices', null, '(as)');
            for (const serial of serials) {
                const path = `${ROOT_PATH}/device/${serial}`;
                try {
                    const [type] = await dbusCall(path, 'razer.device.misc',
                        'getDeviceType', null, '(s)');
                    if (type === 'keyboard') {
                        found = path;
                        break;
                    }
                } catch (e) {
                    // Device vanished or doesn't implement misc; skip it.
                }
            }
        } catch (e) {
            console.warn(`razer-kbd-backlight: device scan failed: ${e.message}`);
        }
        if (this._watchId) // not destroyed meanwhile
            this._setDevicePath(found);
    }

    destroy() {
        if (this._watchId)
            Gio.bus_unwatch_name(this._watchId);
        this._watchId = 0;
        for (const id of this._signalIds)
            Gio.DBus.session.signal_unsubscribe(id);
        this._signalIds = [];
        if (this._sendTimeoutId)
            GLib.source_remove(this._sendTimeoutId);
        this._sendTimeoutId = 0;
        this._slider?.disconnectObject(this);
        this._slider = null;
    }
});

// Menu section in the same style as GNOME's per-monitor brightness rows.
class KeyboardMenuSection extends PopupMenu.PopupMenuSection {
    constructor() {
        super();
        this.addMenuItem(new PopupMenu.PopupMenuItem(KBD_NAME, {reactive: false}));

        this.slider = new Slider(0);
        this.slider.accessible_name = KBD_NAME;

        const sliderBin = new St.Bin({
            style_class: 'slider-bin',
            child: this.slider,
            reactive: true,
            can_focus: true,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const row = new PopupMenu.PopupBaseMenuItem({reactive: false});
        row.add_child(new St.Icon({
            icon_name: KBD_ICON,
            style_class: 'popup-menu-icon',
            y_align: Clutter.ActorAlign.CENTER,
        }));
        row.add_child(sliderBin);
        this.addMenuItem(row);
    }
}

// Fallback: standalone Quick Settings slider (the pre-merge behaviour).
const StandaloneIndicator = GObject.registerClass(
class StandaloneIndicator extends QuickSettings.SystemIndicator {
    _init(backlight) {
        super._init();
        this._slider = new QuickSettings.QuickSlider({iconName: KBD_ICON});
        this._slider.slider.accessible_name = KBD_NAME;
        this.quickSettingsItems.push(this._slider);
        backlight.attachSlider(this._slider.slider);
        const sync = () => (this._slider.visible = backlight.available);
        backlight.connectObject('device-changed', sync, this);
        sync();
    }

    destroy() {
        this.quickSettingsItems.forEach(item => item.destroy());
        super.destroy();
    }
});

export default class RazerKbdBacklightExtension extends Extension {
    enable() {
        this._backlight = new KeyboardBacklight();
        const quickSettings = Main.panel.statusArea.quickSettings;
        quickSettings.menu.connectObject('open-state-changed', (_menu, open) => {
            if (open)
                this._backlight?.refresh();
        }, this);
        this._tries = 0;
        this._tryHook();
    }

    disable() {
        if (this._retryId) {
            GLib.source_remove(this._retryId);
            this._retryId = 0;
        }
        Main.panel.statusArea.quickSettings.menu.disconnectObject(this);
        this._unhook();
        this._standalone?.destroy();
        this._standalone = null;
        this._backlight?.destroy();
        this._backlight = null;
    }

    // Quick Settings indicators are created asynchronously at startup,
    // so retry for a few seconds if the brightness slider is not there yet.
    _tryHook() {
        if (this._hook())
            return;
        if (++this._tries > 20) {
            console.warn(`${this.uuid}: brightness slider not found, using a standalone slider`);
            this._standalone = new StandaloneIndicator(this._backlight);
            Main.panel.statusArea.quickSettings.addExternalIndicator(this._standalone, 2);
            return;
        }
        this._retryId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            this._retryId = 0;
            this._tryHook();
            return GLib.SOURCE_REMOVE;
        });
    }

    _hook() {
        const item = Main.panel.statusArea.quickSettings?._brightness?.quickSettingsItems?.[0];
        if (!item?.menu || !item._monitorBrightnessSection)
            return false;

        this._item = item;
        this._section = new KeyboardMenuSection();
        item.menu.addMenuItem(this._section);
        this._backlight.attachSlider(this._section.slider);

        // GNOME's handlers for these run first (connected earlier) and reset
        // menuEnabled, so we re-apply ours afterwards.
        this._backlight.connectObject('device-changed', () => this._sync(), this);
        Main.brightnessManager.connectObject('changed', () => this._sync(), this);
        this._sync();
        return true;
    }

    _sync() {
        const item = this._item;
        if (!item)
            return;
        const multiMonitor = Main.brightnessManager.scales.length > 1;
        const kbd = this._backlight.available;
        item._monitorBrightnessSection.actor.visible = multiMonitor;
        this._section.actor.visible = kbd;
        item.menuEnabled = multiMonitor || kbd;
    }

    _unhook() {
        const item = this._item;
        if (!item)
            return;
        this._backlight?.disconnectObject(this);
        Main.brightnessManager.disconnectObject(this);
        item.menu.close();
        this._section.destroy();
        this._section = null;
        item._monitorBrightnessSection.actor.visible = true;
        item.menuEnabled = Main.brightnessManager.scales.length > 1;
        this._item = null;
    }
}
