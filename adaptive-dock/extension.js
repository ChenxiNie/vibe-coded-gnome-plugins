import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {AdaptiveDock} from './dock.js';

export default class AdaptiveDockExtension extends Extension {
    enable() {
        this._controller = new AdaptiveDock(this.getSettings());
        this._controller.start();
    }

    disable() {
        this._controller.stop();
        this._controller = null;
    }
}
