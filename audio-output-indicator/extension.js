import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {isHeadsetOutput} from './detect.js';

const HEADSET_ICON = 'audio-headset-symbolic';
const OVERRIDDEN = ['_findHeadphones', '_updateIcon', 'getIcon', 'showOSD'];

export default class AudioOutputIndicatorExtension extends Extension {
    enable() {
        this._mutedGIcon = new Gio.FileIcon({
            file: this.dir.get_child('icons').get_child('audio-headset-muted-symbolic.svg'),
        });
        this._headsetGIcon = new Gio.ThemedIcon({name: HEADSET_ICON});
        this._tries = 0;
        this._tryHook();
    }

    disable() {
        if (this._retryId) {
            GLib.source_remove(this._retryId);
            this._retryId = 0;
        }
        this._unhook();
        this._mutedGIcon = null;
        this._headsetGIcon = null;
    }

    // Quick Settings indicators are created asynchronously at startup,
    // so retry for a few seconds if they are not there yet.
    _tryHook() {
        if (this._hook())
            return;
        if (++this._tries > 20) {
            console.warn(`${this.uuid}: volume output indicator not found`);
            return;
        }
        this._retryId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
            this._retryId = 0;
            this._tryHook();
            return GLib.SOURCE_REMOVE;
        });
    }

    _hook() {
        const indicator = Main.panel.statusArea.quickSettings?._volumeOutput;
        const output = indicator?._output;
        if (!indicator?._indicator || !output || !indicator._control)
            return false;

        this._outputIndicator = indicator;
        this._output = output;
        this._control = indicator._control;

        const ext = this;

        // Instance-level overrides shadow the prototype methods of
        // OutputStreamSlider; disable() simply deletes them again.
        output._findHeadphones = function (sink) {
            return isHeadsetOutput(this._control, sink);
        };
        output.getIcon = function () {
            const name = Object.getPrototypeOf(this).getIcon.call(this);
            if (name && this._hasHeadphones && !ext._isMuted(this))
                return HEADSET_ICON;
            return name;
        };
        output._aoiGetGIcon = function () {
            const name = this.getIcon();
            if (!name)
                return null;
            if (this._hasHeadphones)
                return ext._isMuted(this) ? ext._mutedGIcon : ext._headsetGIcon;
            return new Gio.ThemedIcon({name});
        };
        output._updateIcon = function () {
            const gicon = this._aoiGetGIcon();
            if (gicon)
                this.gicon = gicon;
            else
                this.iconName = null;
        };
        output.showOSD = function () {
            const gicon = this._aoiGetGIcon() ?? new Gio.ThemedIcon({name: 'audio-volume-muted-symbolic'});
            Main.osdWindowManager.showAll(gicon, null, this.getLevel(), this.getMaxLevel());
        };

        // Runs after GNOME's own 'stream-updated' handler (connected
        // earlier), so our gicon wins in the top bar.
        output.connectObject('stream-updated', () => this._refresh(), this);
        this._control.connectObject(
            'default-sink-changed', () => this._refresh(),
            'active-output-update', () => this._refresh(),
            this);

        this._refresh();
        return true;
    }

    _unhook() {
        const output = this._output;
        if (!output)
            return;

        output.disconnectObject(this);
        this._control?.disconnectObject(this);
        this._watchedStream?.disconnectObject(this);
        this._watchedStream = null;

        for (const name of [...OVERRIDDEN, '_aoiGetGIcon'])
            delete output[name];

        // Let GNOME recompute its own state and icons
        // Clear first: QuickSlider's 'icon-name' may still hold the old name
        // while we drove 'gicon', and re-setting an equal name is a no-op.
        output.gicon = null;
        output.iconName = null;
        this._outputIndicator._indicator.gicon = null;
        try {
            if (output.stream) {
                output._hasHeadphones = output._findHeadphones(output.stream);
                output._updateIcon();
                output.emit('stream-updated');
            }
        } catch (e) {
            console.warn(`${this.uuid}: failed to restore icons: ${e}`);
        }

        this._output = null;
        this._outputIndicator = null;
        this._control = null;
    }

    _isMuted(output) {
        const stream = output.stream;
        return !stream || stream.is_muted || stream.volume <= 0;
    }

    _watchStream(stream) {
        if (stream === this._watchedStream)
            return;
        this._watchedStream?.disconnectObject(this);
        this._watchedStream = stream;
        // GNOME's own notify::port handler only updates the slider icon,
        // not the top bar one, so refresh on port changes ourselves.
        // (mute/volume changes already arrive via 'stream-updated'.)
        stream?.connectObject('notify::port', () => this._refresh(), this);
    }

    _refresh() {
        const output = this._output;
        if (!output)
            return;

        const stream = output.stream;
        this._watchStream(stream);

        output._hasHeadphones = stream ? output._findHeadphones(stream) : false;
        output._updateIcon();

        const gicon = output._aoiGetGIcon();
        const panelIcon = this._outputIndicator._indicator;
        if (gicon)
            panelIcon.gicon = gicon;
    }
}
