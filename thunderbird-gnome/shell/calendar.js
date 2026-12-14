// Thunderbird calendar events in GNOME's clock / notification panel.
//
// GNOME's date menu reads events from one "event source" (normally
// evolution-data-server via DBusEventSource). We give it a source that wraps
// the normal one and adds the events Thunderbird reports, so the month grid
// gets its dots and "Today" lists Thunderbird's events next to any GNOME
// Online Accounts ones.

import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import * as Calendar from 'resource:///org/gnome/shell/ui/calendar.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// Same rule as calendar.js: zero-length events count, touching ends don't.
function overlaps(e0, e1, i0, i1) {
    if (e0 >= i0 && e1 < i1)
        return true;
    if (e1 <= i0)
        return false;
    if (i1 <= e0)
        return false;
    return true;
}

function localDay(s) {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
}

/** JSON from the add-on -> CalendarEvent-like objects. */
export function parseEvents(json) {
    return JSON.parse(json).map(e => {
        const date = e.allDay ? localDay(e.start) : new Date(e.start);
        let end = e.allDay ? localDay(e.end) : new Date(e.end);
        if (end < date)
            end = date;
        return {id: `thunderbird:${e.id}`, date, end, summary: e.summary};
    });
}

export const MergedEventSource = GObject.registerClass(
class MergedEventSource extends Calendar.EventSourceBase {
    /**
     * @param {object} bridge - has `connected`, `requestEvents(begin, end)`
     * @param {Calendar.EventSourceBase} inner - GNOME's own source
     */
    _init(bridge, inner) {
        super._init();
        this._bridge = bridge;
        this._inner = inner;
        this._events = [];
        this._range = null;
        this._innerIds = [
            inner.connect('changed', () => this.emit('changed')),
            inner.connect('notify::has-calendars', () => this.notify('has-calendars')),
            inner.connect('notify::is-loading', () => this.notify('is-loading')),
        ];
    }

    get isLoading() {
        return this._inner.isLoading;
    }

    get hasCalendars() {
        return this._inner.hasCalendars || this._bridge.connected;
    }

    get range() {
        return this._range;
    }

    /** New Thunderbird events (or [] when Thunderbird went away). */
    setEvents(events) {
        this._events = events;
        this.notify('has-calendars');
        this.emit('changed');
    }

    requestRange(begin, end) {
        this._inner.requestRange(begin, end);
        const same = this._range &&
            this._range[0].getTime() === begin.getTime() &&
            this._range[1].getTime() === end.getTime();
        this._range = [begin, end];
        if (!same)
            this._bridge.requestEvents(begin, end);
    }

    getEvents(begin, end) {
        const result = [
            ...this._inner.getEvents(begin, end),
            ...this._events.filter(e => overlaps(e.date, e.end, begin, end)),
        ];
        // Same order as GNOME's own source.
        const key = e => e.date < begin && e.end <= end ? e.end : e.date;
        return result.sort((a, b) => key(a) - key(b));
    }

    hasEvents(day) {
        if (this._inner.hasEvents(day))
            return true;
        const begin = new Date(day.getFullYear(), day.getMonth(), day.getDate());
        const end = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
        return this._events.some(e => overlaps(e.date, e.end, begin, end));
    }

    destroy() {
        this._innerIds.forEach(id => this._inner.disconnect(id));
        this._inner.destroy();
    }
});

/**
 * Puts a MergedEventSource into the date menu, and makes clicking the
 * events list ("Today …") open Thunderbird's calendar on that day.
 */
export class CalendarHook {
    constructor(bridge) {
        this._bridge = bridge;
        this._dateMenu = Main.panel.statusArea.dateMenu;
        this.source = null;

        this._dateMenu._getEventSource = () => {
            this.source = new MergedEventSource(this._bridge, new Calendar.DBusEventSource());
            return this.source;
        };
        this._dateMenu._sessionUpdated();

        const item = this._dateMenu._eventsItem;
        this._clickedId = item.connect('clicked', () => {
            if (!this._bridge.connected)
                return; // GNOME's default: launch the calendar app
            // Stop the default handler (it would just launch Thunderbird).
            GObject.signal_stop_emission_by_name(item, 'clicked');
            Main.overview.hide();
            Main.panel.closeCalendar();
            const d = item._startDate ?? new Date();
            const day = GLib.DateTime.new_local(d.getFullYear(), d.getMonth() + 1, d.getDate(), 0, 0, 0)
                .format('%Y-%m-%d');
            this._bridge.openCalendar(day);
        });
    }

    /** Thunderbird connected / disconnected / calendars changed. */
    refresh() {
        if (!this.source)
            return;
        try {
            this._refresh();
        } catch (e) {
            // e.g. while the shell is shutting down and the panel is gone
            console.debug(`thunderbird-gnome: calendar refresh: ${e}`);
        }
    }

    _refresh() {
        const range = this.source.range;
        if (!this._bridge.connected)
            this.source.setEvents([]);
        else if (range)
            this._bridge.requestEvents(range[0], range[1]);
        this._dateMenu._eventsItem._sync();
    }

    destroy() {
        const item = this._dateMenu._eventsItem;
        item.disconnect(this._clickedId);
        delete this._dateMenu._getEventSource; // back to the prototype's
        this._dateMenu._sessionUpdated();
        this.source = null;
    }
}
