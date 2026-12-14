import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class ThreeFingerDragPrefs extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window._settings = settings;

        const page = new Adw.PreferencesPage();
        const group = new Adw.PreferencesGroup({
            title: 'Three Finger Drag',
            description: 'GNOME workspace and overview swipes use four fingers while this extension is enabled.',
        });
        page.add(group);

        const spin = (key, title, subtitle, lower, upper, step, digits) => {
            const row = new Adw.SpinRow({
                title,
                subtitle,
                digits,
                adjustment: new Gtk.Adjustment({
                    lower, upper, step_increment: step, page_increment: step * 10,
                }),
            });
            settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
            group.add(row);
        };

        const toggle = (key, title, subtitle) => {
            const row = new Adw.SwitchRow({title, subtitle});
            settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
            group.add(row);
        };

        spin('grace-period-ms', 'Grace period (ms)',
            'How long the drag survives after lifting fingers. macOS is about 500.',
            0, 3000, 50, 0);
        spin('speed', 'Drag speed',
            'Multiplier on three-finger motion. 1.0 matches one-finger pointer speed.',
            0.1, 5.0, 0.05, 2);
        spin('start-threshold', 'Start threshold (px)',
            'Movement needed before the button is pressed.',
            0, 50, 0.5, 1);
        spin('one-finger-cancel-distance', 'One-finger cancel distance (px)',
            'One-finger motion during the grace period that ends the drag.',
            0, 200, 1, 0);
        toggle('two-finger-continue', 'Continue with two fingers',
            'Lifting one of three fingers keeps dragging (libinput behaviour).');
        toggle('debug', 'Debug logging', 'Log state changes to the journal.');

        window.add(page);
    }
}
