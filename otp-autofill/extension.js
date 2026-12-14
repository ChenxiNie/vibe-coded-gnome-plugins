// OTP Autofill: macOS-style "copy the sign-in code from the e-mail/SMS".
//
// When a one-time code arrives, it is copied to the clipboard and a banner
// shows it with a "Fill in" button that types it into the focused window.
//
// Where codes come from
//   * Thunderbird: its offline mail store is plain mbox files, and new mail is
//     appended to <profile>/ImapMail/<server>/INBOX. We watch those files and
//     parse only the bytes added since the last look (no mail credentials,
//     nothing leaves the machine).
//   * Any desktop notification: Gmail in Chrome, Thunderbird previews, SMS
//     forwarded from the phone by GSConnect/KDE Connect, Signal, ...
//
// Detection rules live in otp.js (unit-tested: gjs -m tests/test-otp.js).

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {findCode, parseMessage, splitMbox, senderName} from './otp.js';

// Type the code into the focused window as soon as it arrives, without
// waiting for "Fill in". Only into browsers, and only if the browser was
// focused already. Off by default: the focused field may not be the code box.
const AUTO_FILL = false;
const BROWSER_RE = /chrom|firefox|brave|vivaldi|edge|opera|epiphany|librewolf|zen/i;

// Ignore e-mails older than this (Thunderbird syncing an old folder, etc.).
const MAX_AGE_S = 15 * 60;
// Same code from several sources (mail file + Thunderbird banner + Gmail tab).
const DEDUPE_S = 5 * 60;
// Clear the clipboard after this long if it still holds the code. 0 = never.
const CLEAR_CLIPBOARD_S = 3 * 60;
// Let Thunderbird finish writing before reading the new bytes.
const SETTLE_MS = 1500;
// Never read more than this from one change (e.g. a first full sync).
const MAX_CHUNK = 8 * 1024 * 1024;

const DEBUG = false;
function log(msg) {
    if (DEBUG)
        console.log(`otp-autofill: ${msg}`);
}

const HOME = GLib.get_home_dir();
const THUNDERBIRD_ROOTS = [
    `${HOME}/.thunderbird`,
    `${HOME}/.config/thunderbird`,
    `${HOME}/snap/thunderbird/common/.thunderbird`,
    `${HOME}/snap/thunderbird/current/.thunderbird`,
    `${HOME}/snap/thunderbird/current/.config/thunderbird`,
    `${HOME}/.var/app/org.mozilla.Thunderbird/.thunderbird`,
    `${HOME}/.var/app/eu.betterbird.Betterbird/.thunderbird`,
];

function fileSize(file) {
    try {
        return file.query_info('standard::size', Gio.FileQueryInfoFlags.NONE, null).get_size();
    } catch {
        return -1;
    }
}

function listDir(path) {
    const out = [];
    try {
        const en = Gio.File.new_for_path(path).enumerate_children(
            'standard::name,standard::type', Gio.FileQueryInfoFlags.NONE, null);
        let info;
        while ((info = en.next_file(null)))
            out.push(info);
        en.close(null);
    } catch {}
    return out;
}

/** All Thunderbird INBOX mbox files of all profiles. */
function findInboxes() {
    const profiles = new Set();
    for (const root of THUNDERBIRD_ROOTS) {
        let ini;
        try {
            ini = new TextDecoder().decode(GLib.file_get_contents(`${root}/profiles.ini`)[1]);
        } catch {
            continue;
        }
        for (const section of ini.split(/^\[/m)) {
            const path = /^Path=(.+)$/m.exec(section)?.[1]?.trim();
            if (!path)
                continue;
            const relative = /^IsRelative=1/m.test(section);
            const dir = relative ? `${root}/${path}` : path;
            const real = Gio.File.new_for_path(dir).get_path();
            if (GLib.file_test(real, GLib.FileTest.IS_DIR))
                profiles.add(GLib.canonicalize_filename(real, null));
        }
    }

    const inboxes = new Set();
    for (const profile of profiles) {
        for (const store of ['ImapMail', 'Mail']) {
            for (const info of listDir(`${profile}/${store}`)) {
                if (info.get_file_type() !== Gio.FileType.DIRECTORY)
                    continue;
                for (const name of ['INBOX', 'Inbox']) {
                    const p = `${profile}/${store}/${info.get_name()}/${name}`;
                    if (GLib.file_test(p, GLib.FileTest.IS_REGULAR))
                        inboxes.add(p);
                }
            }
        }
    }
    return [...inboxes];
}

/** Watches one mbox file and calls onMessage(raw) for every appended message. */
class MboxWatcher {
    constructor(path, onMessage) {
        this._file = Gio.File.new_for_path(path);
        this._onMessage = onMessage;
        this._offset = fileSize(this._file);
        this._seen = new Set();
        this._monitor = this._file.monitor_file(Gio.FileMonitorFlags.NONE, null);
        this._monitor.connect('changed', (m, f, o, event) => {
            if (event === Gio.FileMonitorEvent.CHANGED ||
                event === Gio.FileMonitorEvent.CHANGES_DONE_HINT ||
                event === Gio.FileMonitorEvent.CREATED)
                this._schedule();
        });
        log(`watching ${path} from ${this._offset}`);
    }

    _schedule() {
        if (this._timeout)
            GLib.source_remove(this._timeout);
        this._timeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLE_MS, () => {
            this._timeout = 0;
            try {
                this._read();
            } catch (e) {
                console.warn(`otp-autofill: reading ${this._file.get_path()}: ${e}`);
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _read() {
        const size = fileSize(this._file);
        if (size < 0)
            return;
        if (size < this._offset) {
            // Compacted / rewritten: start over from the new end.
            this._offset = size;
            return;
        }
        if (size === this._offset)
            return;

        const start = Math.max(this._offset, size - MAX_CHUNK);
        const stream = this._file.read(null);
        let bytes;
        try {
            stream.seek(start, GLib.SeekType.SET, null);
            bytes = stream.read_bytes(size - start, null).toArray();
        } finally {
            stream.close(null);
        }
        const text = new TextDecoder().decode(bytes);

        // Re-read the last message next time too, in case Thunderbird was
        // still writing it (duplicates are skipped by Message-ID).
        const lastFrom = text.lastIndexOf('\nFrom ');
        this._offset = lastFrom > 0
            ? start + new TextEncoder().encode(text.slice(0, lastFrom + 1)).length
            : start;
        if (lastFrom <= 0 && size - start > 1024 * 1024)
            this._offset = size; // one huge message: don't loop on it

        for (const raw of splitMbox(text))
            this._onMessage(raw, this._seen);
    }

    destroy() {
        if (this._timeout)
            GLib.source_remove(this._timeout);
        this._monitor.cancel();
    }
}

export default class OtpAutofillExtension extends Extension {
    enable() {
        this._recent = new Map(); // code -> time seen (s)
        this._sourceSignals = new Map();

        this._watchers = findInboxes().map(p =>
            new MboxWatcher(p, (raw, seen) => this._onMail(raw, seen)));

        this._traySignal = Main.messageTray.connect('source-added',
            (tray, source) => this._watchSource(source));
        for (const source of Main.messageTray.getSources())
            this._watchSource(source);

        const seat = Clutter.get_default_backend().get_default_seat();
        this._keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
    }

    disable() {
        this._watchers?.forEach(w => w.destroy());
        this._watchers = null;

        if (this._traySignal)
            Main.messageTray.disconnect(this._traySignal);
        this._traySignal = 0;
        for (const [source, id] of this._sourceSignals) {
            try {
                source.disconnect(id);
            } catch {}
        }
        this._sourceSignals = null;

        for (const id of [this._fillTimeout, this._clearTimeout]) {
            if (id)
                GLib.source_remove(id);
        }
        this._fillTimeout = this._clearTimeout = 0;

        this._source?.destroy();
        this._source = null;
        this._keyboard = null;
        this._recent = null;
    }

    // --- sources -------------------------------------------------------------

    _onMail(raw, seen) {
        // Cheap pre-check before full MIME parsing of every new mail.
        if (raw.length > 2 * 1024 * 1024)
            return;
        const msg = parseMessage(raw);
        const id = msg.messageId || `${msg.from}|${msg.date}|${msg.subject}`;
        if (seen.has(id))
            return;
        seen.add(id);

        if (msg.date && (Date.now() - msg.date.getTime()) / 1000 > MAX_AGE_S) {
            log(`old mail ignored: ${msg.subject}`);
            return;
        }
        const code = findCode(msg.text, msg.subject);
        log(`mail "${msg.subject}" -> ${code}`);
        if (code)
            this._onCode(code, senderName(msg.from));
    }

    _watchSource(source) {
        if (source === this._source || this._sourceSignals.has(source))
            return;
        const id = source.connect('notification-added', (s, notification) => {
            this._checkNotification(source, notification);
            // Some apps update the text of an existing notification.
            notification.connect('notify::body',
                () => this._checkNotification(source, notification));
        });
        this._sourceSignals.set(source, id);
        source.connect('destroy', () => this._sourceSignals?.delete(source));
    }

    _checkNotification(source, notification) {
        if (source === this._source)
            return;
        const code = findCode(notification.body ?? '', notification.title ?? '');
        log(`notification "${notification.title}" -> ${code}`);
        if (code)
            this._onCode(code, source.title || notification.title);
    }

    // --- action --------------------------------------------------------------

    _onCode(code, from) {
        const now = GLib.get_monotonic_time() / 1e6;
        for (const [c, t] of this._recent) {
            if (now - t > DEDUPE_S)
                this._recent.delete(c);
        }
        if (this._recent.has(code))
            return;
        this._recent.set(code, now);

        const clipboard = St.Clipboard.get_default();
        clipboard.set_text(St.ClipboardType.CLIPBOARD, code);
        this._scheduleClear(code);

        const focused = global.display.focus_window;
        if (AUTO_FILL && focused && BROWSER_RE.test(focused.get_wm_class() ?? '')) {
            this._typeCode(code, 50);
            this._notify(code, from, true);
        } else {
            this._notify(code, from, false);
        }
    }

    _notify(code, from, filled) {
        if (!this._source) {
            this._source = new MessageTray.Source({
                title: 'Verification code',
                iconName: 'dialog-password-symbolic',
            });
            this._source.connect('destroy', () => {
                this._source = null;
            });
            Main.messageTray.add(this._source);
        }
        const notification = new MessageTray.Notification({
            source: this._source,
            title: `${code.replace(/^(\d{3})(\d{3})$/, '$1 $2')}  ·  copied`,
            body: filled
                ? `From ${from}. Typed into the focused window.`
                : `From ${from}. Paste with Ctrl+V, or click “Fill in”.`,
            isTransient: true,
            urgency: MessageTray.Urgency.HIGH,
        });
        if (!filled)
            notification.addAction('Fill in', () => this._typeCode(code, 300));
        this._source.addNotification(notification);
    }

    _typeCode(code, delayMs) {
        if (this._fillTimeout)
            GLib.source_remove(this._fillTimeout);
        // Wait for the banner to go away so keyboard focus is back on the
        // window that had it.
        this._fillTimeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, delayMs, () => {
            this._fillTimeout = 0;
            if (!this._keyboard || Main.modalCount > 0)
                return GLib.SOURCE_REMOVE;
            global.stage.set_key_focus(null);
            let t = GLib.get_monotonic_time();
            for (const ch of code) {
                // Mutter adds Shift etc. itself for capitals.
                const keyval = Clutter.unicode_to_keysym(ch.codePointAt(0));
                this._keyboard.notify_keyval(t, keyval, Clutter.KeyState.PRESSED);
                this._keyboard.notify_keyval(t + 1000, keyval, Clutter.KeyState.RELEASED);
                t += 2000;
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _scheduleClear(code) {
        if (!CLEAR_CLIPBOARD_S)
            return;
        if (this._clearTimeout)
            GLib.source_remove(this._clearTimeout);
        this._clearTimeout = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, CLEAR_CLIPBOARD_S, () => {
            this._clearTimeout = 0;
            const clipboard = St.Clipboard.get_default();
            clipboard.get_text(St.ClipboardType.CLIPBOARD, (c, text) => {
                if (text === code)
                    clipboard.set_text(St.ClipboardType.CLIPBOARD, '');
            });
            return GLib.SOURCE_REMOVE;
        });
    }
}
