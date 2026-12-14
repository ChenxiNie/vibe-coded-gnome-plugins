// App Volume Mixer: per-application mute and volume inside the Quick Settings
// output slider's dropdown menu.
// Uses the shell's shared Gvc.MixerControl (same one the system volume
// indicator uses), so no extra PulseAudio/PipeWire connection is opened.

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gvc from 'gi://Gvc';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';
import {getMixerControl} from 'resource:///org/gnome/shell/ui/status/volume.js';

import {Extension, gettext as _} from 'resource:///org/gnome/shell/extensions/extension.js';

const UNMUTE_DEFAULT_VOLUME = 0.25;

// Streams belonging to volume-control tools themselves.
const IGNORED_APP_IDS = new Set([
    'org.gnome.VolumeControl',
    'org.PulseAudio.pavucontrol',
]);

function isAppStream(stream) {
    if (!(stream instanceof Gvc.MixerSinkInput))
        return false;
    if (stream instanceof Gvc.MixerEventRole)
        return false;
    // These are boolean properties; the same-named methods are shadowed.
    if (stream.is_event_stream || stream.is_virtual)
        return false;
    if (stream.get_name() === 'Peak detect')
        return false;
    if (IGNORED_APP_IDS.has(stream.get_application_id()))
        return false;
    return true;
}

function lookupShellApp(stream) {
    const appId = stream.get_application_id();
    if (!appId)
        return null;
    const appSystem = Shell.AppSystem.get_default();
    return appSystem.lookup_app(`${appId}.desktop`) ??
        appSystem.lookup_app(appId);
}

const AppStreamItem = GObject.registerClass({
    Signals: {'mute-changed': {}},
}, class AppStreamItem extends PopupMenu.PopupBaseMenuItem {
    _init(control, stream) {
        super._init({activate: false, style_class: 'app-volume-mixer-row'});

        this._control = control;
        this._stream = stream;

        this._appIcon = new St.Icon({
            style_class: 'app-volume-mixer-app-icon',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(this._appIcon);

        const column = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(column);

        this._label = new St.Label({style_class: 'app-volume-mixer-name'});
        this._label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        column.add_child(this._label);

        this._slider = new Slider(0);
        this._slider.accessible_name = _('Volume');
        this._sliderChangedId = this._slider.connect('notify::value',
            () => this._onSliderChanged());
        column.add_child(this._slider);

        this._muteIcon = new St.Icon({icon_name: 'audio-volume-high-symbolic'});
        this._muteButton = new St.Button({
            style_class: 'button app-volume-mixer-mute-button',
            toggle_mode: true,
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
            child: this._muteIcon,
        });
        this._muteButton.connect('clicked', () => this._toggleMute());
        this.add_child(this._muteButton);

        // Keyboard: let arrow keys on the row drive the slider.
        this.connect('key-press-event', (_actor, event) =>
            this._slider.emit('key-press-event', event));

        stream.connectObject(
            'notify::is-muted', () => this._syncVolume(),
            'notify::volume', () => this._syncVolume(),
            'notify::name', () => this._syncInfo(),
            'notify::icon-name', () => this._syncInfo(),
            'notify::application-id', () => this._syncInfo(),
            this);

        this.connect('destroy', () => {
            this._stream?.disconnectObject(this);
            this._stream = null;
        });

        this._syncInfo();
        this._syncVolume();
    }

    get stream() {
        return this._stream;
    }

    _syncInfo() {
        const stream = this._stream;
        const app = lookupShellApp(stream);
        const name = stream.get_name() || app?.get_name() ||
            stream.get_application_id() || stream.get_description() ||
            _('Unknown application');
        this._label.text = name;
        this._muteButton.accessible_name = `${_('Mute')} ${name}`;

        const iconName = stream.get_icon_name();
        if (iconName && iconName !== 'application-x-executable')
            this._appIcon.gicon = stream.get_gicon();
        else if (app)
            this._appIcon.gicon = app.get_icon();
        else
            this._appIcon.icon_name = iconName || 'application-x-executable';
    }

    _syncVolume() {
        const stream = this._stream;
        // Ignore the synchronous notifications caused by our own writes from
        // the slider; otherwise the slider snaps back while the mute change
        // is still in flight.
        if (!stream || this._writingFromSlider)
            return;
        const muted = stream.is_muted;
        const value = Math.min(1,
            stream.volume / this._control.get_vol_max_norm());

        this._slider.block_signal_handler(this._sliderChangedId);
        this._slider.value = muted ? 0 : value;
        this._slider.unblock_signal_handler(this._sliderChangedId);

        this._syncMuteButton();
    }

    _syncMuteButton() {
        const muted = this._stream?.is_muted ?? false;
        this._muteButton.checked = muted;
        this._muteIcon.icon_name = muted
            ? 'audio-volume-muted-symbolic'
            : 'audio-volume-high-symbolic';
        this.emit('mute-changed');
    }

    _toggleMute() {
        const stream = this._stream;
        if (!stream)
            return;
        const muted = stream.is_muted;
        if (muted && stream.volume === 0) {
            stream.volume = UNMUTE_DEFAULT_VOLUME * this._control.get_vol_max_norm();
            stream.push_volume();
        }
        stream.change_is_muted(!muted);
    }

    _onSliderChanged() {
        const stream = this._stream;
        if (!stream)
            return;
        const volume = this._slider.value * this._control.get_vol_max_norm();
        const prevMuted = stream.is_muted;
        this._writingFromSlider = true;
        try {
            if (volume < 1) {
                stream.volume = 0;
                if (!prevMuted)
                    stream.change_is_muted(true);
            } else {
                stream.volume = volume;
                if (prevMuted)
                    stream.change_is_muted(false);
            }
            stream.push_volume();
        } finally {
            this._writingFromSlider = false;
        }
        this._syncMuteButton();
    }
});

// "Applications" block living inside the Quick Settings output slider's menu.
class AppMixerSection {
    constructor(control) {
        this._control = control;
        this._items = new Map(); // stream id -> AppStreamItem

        this.separator = new PopupMenu.PopupSeparatorMenuItem();

        this.section = new PopupMenu.PopupMenuSection();

        const header = new PopupMenu.PopupMenuItem(_('Applications'),
            {reactive: false, can_focus: false});
        header.label.add_style_class_name('app-volume-mixer-header');
        this.section.addMenuItem(header);

        this._rows = new PopupMenu.PopupMenuSection();
        this.section.addMenuItem(this._rows);

        this._placeholder = new PopupMenu.PopupMenuItem(
            _('No apps playing audio'), {reactive: false, can_focus: false});
        this._placeholder.label.add_style_class_name('app-volume-mixer-placeholder');
        this.section.addMenuItem(this._placeholder);

        this._control.connectObject(
            'state-changed', () => this._onStateChanged(),
            'stream-added', (_c, id) => this._onStreamAdded(id),
            'stream-removed', (_c, id) => this._removeStream(id),
            this);

        this._onStateChanged();
    }

    _onStateChanged() {
        this._clear();
        if (this._control.get_state() === Gvc.MixerControlState.READY) {
            for (const stream of this._control.get_sink_inputs())
                this._addStream(stream);
        }
        this._sync();
    }

    _onStreamAdded(id) {
        const stream = this._control.lookup_stream_id(id);
        if (stream)
            this._addStream(stream);
        this._sync();
    }

    _addStream(stream) {
        if (!isAppStream(stream))
            return;
        const id = stream.get_id();
        if (this._items.has(id))
            return;
        const item = new AppStreamItem(this._control, stream);
        this._items.set(id, item);
        this._rows.addMenuItem(item);
    }

    _removeStream(id) {
        const item = this._items.get(id);
        if (!item)
            return;
        this._items.delete(id);
        item.destroy();
        this._sync();
    }

    _clear() {
        for (const item of this._items.values())
            item.destroy();
        this._items.clear();
    }

    _sync() {
        this._placeholder.visible = this._items.size === 0;
    }

    destroy() {
        // Shared singleton: only disconnect, never close it.
        this._control?.disconnectObject(this);
        this._control = null;
        this._clear();
        this.section.destroy();
        this.separator.destroy();
    }
}

export default class AppVolumeMixerExtension extends Extension {
    enable() {
        this._tries = 0;
        this._tryHook();
    }

    disable() {
        if (this._retryId) {
            GLib.source_remove(this._retryId);
            this._retryId = 0;
        }
        this._unhook();
    }

    // Quick Settings indicators are created asynchronously at startup,
    // so retry for a few seconds if the output slider is not there yet.
    _tryHook() {
        if (this._hook())
            return;
        if (++this._tries > 20) {
            console.warn(`${this.uuid}: Quick Settings output slider not found`);
            return;
        }
        this._retryId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            this._retryId = 0;
            this._tryHook();
            return GLib.SOURCE_REMOVE;
        });
    }

    _hook() {
        const output = Main.panel.statusArea.quickSettings?._volumeOutput?._output;
        if (!output?.menu)
            return false;

        this._output = output;
        this._mixer = new AppMixerSection(getMixerControl());

        // Slider menu is [devices, separator, "Sound Settings"]; slot the
        // app list in right after the device list.
        output.menu.addMenuItem(this._mixer.separator, 1);
        output.menu.addMenuItem(this._mixer.section, 2);

        // GNOME only shows the › menu arrow with more than one output
        // device; keep it visible so the app mixer is always reachable.
        // Instance override shadows the prototype; disable() deletes it.
        output._sync = function () {
            Object.getPrototypeOf(this)._sync.call(this);
            this.menuEnabled = true;
        };
        output._sync();
        return true;
    }

    _unhook() {
        if (!this._output)
            return;
        this._output.menu.close();
        this._mixer?.destroy();
        this._mixer = null;
        delete this._output._sync;
        this._output._sync();
        this._output = null;
    }
}
