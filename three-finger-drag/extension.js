// Three Finger Drag: macOS-style three-finger drag for GNOME Shell (Wayland).
//
// How it works
//   * A Clutter event filter (Clutter.Event.add_filter) sees every input event
//     before the stage dispatches it -- before any actor, capture-phase
//     handler or Clutter grab. GNOME's swipe trackers (workspace switch,
//     overview, app grid, OSK, unlock dialog) listen for TOUCHPAD_SWIPE via
//     the actor 'event::touchpad' signal and accept finger_count >= 3, so
//     swallowing every 3-finger swipe here leaves them with 4-finger swipes
//     only (they already handle 4 fingers natively).
//   * The drag itself is a virtual pointer device on the default seat: a real
//     BTN_LEFT press/release plus relative motion. It goes through Mutter's
//     seat exactly like a physical button, so window moves, text selection,
//     DnD and sliders all work.
//
// Mutter drops "repeated" presses of a button that is already held on the
// seat, so a one-finger tap / physical click while our virtual button is held
// never reaches anyone (no spurious click, but also undetectable). The grace
// period therefore ends on timeout, on one-finger motion, on a one-finger
// hold, on another button (e.g. two-finger tap = right click) or on another
// gesture.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const DRAG_FINGERS = 3;
// Mutter divides libinput finger-scroll values by this before emitting them.
const SCROLL_STEP = 10.0;

const State = {
    IDLE: 0,
    PENDING: 1, // three fingers moving, below start threshold, no press yet
    DRAGGING: 2, // button held, three-finger swipe in progress
    GRACE: 3, // button held, swipe ended (fingers lifted or count changed)
};

const StateName = ['IDLE', 'PENDING', 'DRAGGING', 'GRACE'];

export default class ThreeFingerDragExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._touchpadSettings = new Gio.Settings({
            schema_id: 'org.gnome.desktop.peripherals.touchpad',
        });

        const seat = Clutter.get_default_backend().get_default_seat();
        this._device = seat.create_virtual_device(
            Clutter.InputDeviceType.POINTER_DEVICE);

        this._state = State.IDLE;
        this._buttonHeld = false;
        this._graceId = 0;
        this._graceAfterCancel = false;
        this._pendingDist = 0;
        this._pendingDx = 0;
        this._pendingDy = 0;
        this._oneFingerDist = 0;
        this._lastPointer = null;

        this._filterId = Clutter.Event.add_filter(global.stage,
            event => this._filterEvent(event));
    }

    disable() {
        if (this._filterId) {
            Clutter.Event.remove_filter(this._filterId);
            this._filterId = 0;
        }

        this._endDrag('disable');

        this._device = null;
        this._settings = null;
        this._touchpadSettings = null;
    }

    _log(msg) {
        if (this._settings?.get_boolean('debug'))
            console.log(`three-finger-drag: ${msg}`);
    }

    _setState(state, why) {
        if (state !== this._state)
            this._log(`${StateName[this._state]} -> ${StateName[state]} (${why})`);
        this._state = state;
    }

    // ---- emulated pointer --------------------------------------------------

    _press() {
        if (this._buttonHeld)
            return;
        this._buttonHeld = true;
        this._device.notify_button(GLib.get_monotonic_time(),
            Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
    }

    _release() {
        if (!this._buttonHeld)
            return;
        this._buttonHeld = false;
        this._device?.notify_button(GLib.get_monotonic_time(),
            Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
    }

    _move(dx, dy) {
        if (dx === 0 && dy === 0)
            return;
        const speed = this._settings.get_double('speed');
        this._device.notify_relative_motion(GLib.get_monotonic_time(),
            dx * speed, dy * speed);
    }

    // ---- grace timer -------------------------------------------------------

    _clearGrace() {
        if (this._graceId) {
            GLib.source_remove(this._graceId);
            this._graceId = 0;
        }
    }

    _armGrace() {
        this._clearGrace();
        const ms = this._settings.get_int('grace-period-ms');
        this._graceId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._graceId = 0;
            this._endDrag('grace period expired');
            return GLib.SOURCE_REMOVE;
        });
    }

    _endDrag(why) {
        this._clearGrace();
        this._release();
        this._setState(State.IDLE, why);
    }

    // ---- event filter ------------------------------------------------------

    _filterEvent(event) {
        try {
            switch (event.type()) {
            case Clutter.EventType.TOUCHPAD_SWIPE:
                return this._onSwipe(event);
            case Clutter.EventType.MOTION:
                return this._onMotion(event);
            case Clutter.EventType.SCROLL:
                return this._onScroll(event);
            case Clutter.EventType.TOUCHPAD_HOLD:
                return this._onHold(event);
            case Clutter.EventType.TOUCHPAD_PINCH:
                return this._onPinch(event);
            case Clutter.EventType.BUTTON_PRESS:
                return this._onButtonPress(event);
            default:
                return Clutter.EVENT_PROPAGATE;
            }
        } catch (e) {
            console.error(`three-finger-drag: ${e}\n${e.stack}`);
            return Clutter.EVENT_PROPAGATE;
        }
    }

    _onSwipe(event) {
        const fingers = event.get_touchpad_gesture_finger_count();
        const phase = event.get_gesture_phase();

        if (fingers !== DRAG_FINGERS) {
            // Any other swipe (e.g. 4-finger workspace switch) ends a drag
            // and goes to GNOME untouched.
            if (phase === Clutter.TouchpadGesturePhase.BEGIN &&
                this._state !== State.IDLE)
                this._endDrag(`${fingers}-finger swipe`);
            return Clutter.EVENT_PROPAGATE;
        }

        const [dx, dy] = event.get_gesture_motion_delta();
        const [ux, uy] = event.get_gesture_motion_delta_unaccelerated();

        switch (phase) {
        case Clutter.TouchpadGesturePhase.BEGIN:
        case Clutter.TouchpadGesturePhase.UPDATE:
            if (this._state === State.GRACE) {
                // Fingers back down within the grace period: keep dragging.
                this._clearGrace();
                this._setState(State.DRAGGING, 'fingers re-landed');
            } else if (this._state === State.IDLE) {
                this._pendingDist = 0;
                this._pendingDx = 0;
                this._pendingDy = 0;
                this._setState(State.PENDING, 'three-finger swipe');
            }

            if (this._state === State.PENDING) {
                this._pendingDist += Math.hypot(ux, uy);
                this._pendingDx += dx;
                this._pendingDy += dy;
                if (this._pendingDist >=
                    this._settings.get_double('start-threshold')) {
                    this._press();
                    this._setState(State.DRAGGING, 'start threshold');
                    this._move(this._pendingDx, this._pendingDy);
                }
            } else {
                this._move(dx, dy);
            }
            break;

        case Clutter.TouchpadGesturePhase.END:
        case Clutter.TouchpadGesturePhase.CANCEL:
            if (this._state === State.PENDING) {
                this._setState(State.IDLE, 'swipe ended before threshold');
            } else if (this._state === State.DRAGGING) {
                // libinput: END = all fingers lifted, CANCEL = finger count
                // changed while fingers remain (3->2, 3->1, 3->4).
                this._graceAfterCancel =
                    phase === Clutter.TouchpadGesturePhase.CANCEL;
                this._oneFingerDist = 0;
                this._setState(State.GRACE,
                    this._graceAfterCancel ? 'swipe cancelled' : 'fingers lifted');
                this._armGrace();
            }
            break;
        }

        // Never let GNOME's 3-finger swipe trackers see these.
        return Clutter.EVENT_STOP;
    }

    _isTouchpad(event) {
        const dev = event.get_source_device();
        return dev?.get_device_type() === Clutter.InputDeviceType.TOUCHPAD_DEVICE;
    }

    _onMotion(event) {
        const [x, y] = event.get_coords();
        const last = this._lastPointer;
        this._lastPointer = [x, y];

        if (this._state !== State.GRACE || !this._isTouchpad(event))
            return Clutter.EVENT_PROPAGATE;

        // One finger moving on the touchpad during the grace period ends the
        // drag (pointer motion then continues normally). Small motion from
        // the last finger while lifting is tolerated.
        if (last)
            this._oneFingerDist += Math.hypot(x - last[0], y - last[1]);
        if (this._oneFingerDist >
            this._settings.get_double('one-finger-cancel-distance'))
            this._endDrag('one-finger motion');

        return Clutter.EVENT_PROPAGATE;
    }

    _onScroll(event) {
        if (this._state !== State.GRACE || !this._isTouchpad(event) ||
            event.get_scroll_source() !== Clutter.ScrollSource.FINGER)
            return Clutter.EVENT_PROPAGATE;

        if (!this._graceAfterCancel ||
            !this._settings.get_boolean('two-finger-continue')) {
            // Fresh two-finger scroll after all fingers were lifted: the user
            // moved on, drop the drag and let the scroll through.
            this._endDrag('two-finger scroll');
            return Clutter.EVENT_PROPAGATE;
        }

        // 3 -> 2 fingers: keep the button held and translate the two-finger
        // movement back into pointer motion.
        if (event.get_scroll_direction() === Clutter.ScrollDirection.SMOOTH) {
            let [dx, dy] = event.get_scroll_delta();
            const sign = this._touchpadSettings.get_boolean('natural-scroll') ? -1 : 1;
            this._move(dx * SCROLL_STEP * sign, dy * SCROLL_STEP * sign);
        }
        // Keep the drag alive while two fingers stay down; after the final
        // (zero-delta) scroll-stop event this becomes the normal grace period.
        this._armGrace();
        return Clutter.EVENT_STOP;
    }

    _onHold(event) {
        if (this._state === State.GRACE &&
            event.get_gesture_phase() === Clutter.TouchpadGesturePhase.BEGIN &&
            event.get_touchpad_gesture_finger_count() === 1)
            this._endDrag('one-finger touch');
        return Clutter.EVENT_PROPAGATE;
    }

    _onPinch(event) {
        if (this._state !== State.IDLE &&
            event.get_gesture_phase() === Clutter.TouchpadGesturePhase.BEGIN)
            this._endDrag('pinch');
        return Clutter.EVENT_PROPAGATE;
    }

    _onButtonPress(event) {
        // Presses of the held primary button are swallowed by Mutter's seat
        // (repeated-press dedup) and never get here; any other button ends
        // the drag.
        if ((this._state === State.DRAGGING || this._state === State.GRACE) &&
            event.get_button() !== Clutter.BUTTON_PRIMARY)
            this._endDrag(`button ${event.get_button()} pressed`);
        return Clutter.EVENT_PROPAGATE;
    }
}
