// Test driver: exercises thunderbird-gnome@chenxi + the Thunderbird add-on in
// a nested shell and logs TRAYTEST lines for run.sh to check.
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const UUID = 'thunderbird-gnome@chenxi';
const out = obj => console.log(`TRAYTEST ${JSON.stringify(obj)}`);
const sleep = ms => new Promise(r => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => { r(); return GLib.SOURCE_REMOVE; }));
const tbWindows = () => global.display.list_all_windows()
    .filter(w => /thunderbird/i.test(w.get_wm_class() ?? '') && w.get_window_type() === 0);
const button = () => Main.panel.statusArea[UUID] ?? null;

async function waitFor(fn, ms, what) {
    for (let t = 0; t < ms; t += 250) {
        if (fn())
            return true;
        await sleep(250);
    }
    out({timeout: what});
    return false;
}

function snapshot(label) {
    const w = tbWindows()[0];
    const f = global.display.focus_window;
    const b = button();
    out({step: label, windows: tbWindows().length, icon: !!b,
        hidden: b?._ext._hidden ?? null, unread: b?._ext._unread ?? null,
        badge: b?._badge.visible ? b._badge.text : null,
        focused: !!f && /thunderbird/i.test(f.get_wm_class() ?? ''),
        rect: w ? (({x, y, width, height}) => ({x, y, width, height}))(w.get_frame_rect()) : null});
}

async function screenshot(name) {
    const file = Gio.File.new_for_path(`${GLib.getenv('TRAY_WORK')}/${name}.png`);
    const stream = file.replace(null, false, Gio.FileCreateFlags.NONE, null);
    await new Promise(r => new Shell.Screenshot().screenshot(false, stream, (s, res) => { try { s.screenshot_finish(res); } catch (e) { out({shotError: `${e}`}); } r(); }));
    stream.close(null);
}

let pointer = null;
async function click(x, y, {button = Clutter.BUTTON_PRIMARY, count = 1} = {}) {
    const seat = Clutter.get_default_backend().get_default_seat();
    pointer ??= seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
    const p = pointer;
    p.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
    await sleep(300);
    // A second motion so the app sees a hover before the press.
    p.notify_absolute_motion(GLib.get_monotonic_time(), x + 1, y);
    await sleep(300);
    for (let i = 0; i < count; i++) {
        p.notify_button(GLib.get_monotonic_time(), button, Clutter.ButtonState.PRESSED);
        await sleep(40);
        p.notify_button(GLib.get_monotonic_time(), button, Clutter.ButtonState.RELEASED);
        await sleep(80);
    }
}

async function clickIcon(opts) {
    const b = button();
    const [x, y] = b.get_transformed_position();
    const [w, h] = b.get_transformed_size();
    await click(Math.round(x + w / 2), Math.round(y + h / 2), opts);
}

async function run() {
    out({ready: true});
    if (!await waitFor(() => tbWindows().length && button(), 90000, 'thunderbird + icon'))
        return out({done: true});
    await sleep(6000); // let Thunderbird finish starting
    snapshot('started');
    await screenshot('started');

    // Width vs. an AppIndicator-style tray button (Slack, WeChat, ...)
    const ref = new PanelMenu.Button(0.5, 'ref', true);
    // as ubuntu-appindicators' BaseStatusIcon (compact mode is Ubuntu's default)
    const aiSchema = Gio.SettingsSchemaSource.get_default().lookup('org.gnome.shell.extensions.appindicator', true);
    if (aiSchema && new Gio.Settings({settings_schema: aiSchema}).get_boolean('compact-mode-enabled'))
        ref.set_style('-natural-hpadding: 10px');
    const refBox = new St.BoxLayout({style_class: 'panel-status-indicators-box'});
    refBox.add_child(new St.Icon({icon_name: 'mail-unread-symbolic', icon_size: 16, style: 'padding: 0'}));
    ref.add_child(refBox);
    Main.panel.addToStatusArea('tbg-ref', ref, 1);
    await sleep(500);
    out({step: 'width', ours: button().width, appindicator: ref.width,
        theme: St.Settings.get().gtk_theme ?? null});
    ref.destroy();

    // Calendar: open the clock menu and read the "Today" list
    const dm = Main.panel.statusArea.dateMenu;
    dm.menu.open();
    const rows = () => dm._eventsItem._eventsList.get_children()
        .filter(c => c.get_children().length >= 2)
        .map(c => c.get_children().map(l => l.text).join(' @ '));
    await waitFor(() => rows().length >= 4, 15000, 'calendar events');
    await sleep(1000);
    const now = new Date();
    const day = n => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n, 12);
    out({step: 'calendar', events: rows(), visible: dm._eventsItem.visible,
        hasTomorrow: dm._eventSource.hasEvents(day(1)),
        hasYesterday: dm._eventSource.hasEvents(day(-1))});
    await screenshot('calendar');
    dm.menu.close();
    await sleep(500);

    // Calendar startup when the add-on starts inside an already running
    // Thunderbird (installed / updated at runtime).
    button()._ext.send('restart-calendar');
    await sleep(1500);
    dm._eventSource.setEvents([]);
    button()._ext._calendar.refresh();
    await sleep(3000);
    out({step: 'calendar-after-restart',
        events: dm._eventSource.getEvents(day(0 - 0.5), day(0.5)).map(e => e.summary)});

    // 1. Window-manager close (Alt+F4 / overview X)
    tbWindows()[0].delete(global.get_current_time());
    await waitFor(() => !tbWindows().length, 5000, 'hide after close');
    await sleep(500);
    snapshot('after-wm-close');

    // 2. Real left click on the top-bar icon -> shows + focused, no menu
    await clickIcon();
    await waitFor(() => tbWindows().length, 5000, 'show after icon click');
    await sleep(1500);
    snapshot('after-toggle-show');
    out({step: 'menu-after-left-click', open: button().menu.isOpen});
    await screenshot('shown');

    // Double click while shown -> stays shown and focused
    await clickIcon({count: 2});
    await sleep(1500);
    snapshot('after-double-click');

    // Hidden + double click -> shown
    button()._ext.send('hide');
    await waitFor(() => !tbWindows().length, 5000, 'hide before double click');
    await sleep(500);
    await clickIcon({count: 2});
    await waitFor(() => tbWindows().length, 5000, 'show after double click');
    await sleep(1500);
    snapshot('after-double-click-hidden');

    // Right click -> menu
    await clickIcon({button: Clutter.BUTTON_SECONDARY});
    await sleep(800);
    out({step: 'menu-after-right-click', open: button().menu.isOpen,
        items: button().menu._getMenuItems().map(i => i.label?.text).filter(Boolean)});
    button().menu.close();
    await sleep(500);

    // 3. Click the icon while focused -> hides
    button()._ext.toggle();
    await waitFor(() => !tbWindows().length, 5000, 'hide after toggle');
    await sleep(500);
    snapshot('after-toggle-hide');
    button()._ext.toggle();
    await waitFor(() => tbWindows().length, 5000, 'show again');
    await sleep(1500);

    // 4. Window-manager minimize (Super+H)
    tbWindows()[0].minimize();
    await waitFor(() => !tbWindows().length, 5000, 'hide after minimize');
    await sleep(500);
    snapshot('after-minimize');
    button()._ext.toggle();
    await waitFor(() => tbWindows().length, 5000, 'show after minimize');
    await sleep(1500);
    snapshot('after-minimize-show');

    // 5. Thunderbird's own title-bar buttons (client-side): click them
    const r = tbWindows()[0].get_frame_rect();
    const pts = JSON.parse(GLib.getenv('TRAY_CSD_BUTTONS') || 'null');
    if (pts) {
        await click(r.x + pts.close[0], r.y + pts.close[1]);
        await waitFor(() => !tbWindows().length, 5000, 'hide after CSD X');
        await sleep(500);
        snapshot('after-csd-close');
        button()._ext.toggle();
        await waitFor(() => tbWindows().length, 5000, 'show after CSD X');
        await sleep(1500);
        const r2 = tbWindows()[0].get_frame_rect();
        await click(r2.x + pts.min[0], r2.y + pts.min[1]);
        await waitFor(() => !tbWindows().length, 5000, 'hide after CSD –');
        await sleep(500);
        snapshot('after-csd-minimize');
    } else {
        tbWindows()[0].delete(global.get_current_time());
        await waitFor(() => !tbWindows().length, 5000, 'hide');
    }

    // Clicking the "Today" events opens Thunderbird's calendar (and shows it)
    dm.menu.open();
    await sleep(500);
    dm._eventsItem.emit('clicked', 1);
    await waitFor(() => tbWindows().length, 5000, 'show after events click');
    await sleep(2500);
    snapshot('after-events-click');
    await screenshot('calendar-tab');
    const f = global.display.focus_window;
    out({calendarTab: f?.get_title()});
    button()._ext.toggle(); // hide again for the relaunch test
    await waitFor(() => !tbWindows().length, 5000, 'hide before relaunch');
    await sleep(500);

    // 6. Launching Thunderbird again while hidden shows it
    GLib.spawn_command_line_async(GLib.getenv('TRAY_TB_CMD'));
    await waitFor(() => tbWindows().length, 20000, 'show after relaunch');
    await sleep(2000);
    snapshot('after-relaunch');

    // 7. Quit from the icon menu -> Thunderbird exits, icon disappears
    button()._ext.send('quit');
    await waitFor(() => !button() && !tbWindows().length, 20000, 'quit');
    await sleep(500);
    snapshot('after-quit');
    out({done: true});
}

export default class Driver extends Extension {
    enable() {
        run().catch(e => out({error: `${e}\n${e.stack}`}));
    }
    disable() {}
}
