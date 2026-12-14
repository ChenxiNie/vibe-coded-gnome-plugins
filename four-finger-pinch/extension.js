// Four Finger Pinch: macOS Launchpad-style pinch for GNOME Shell (Wayland).
//
//   * Pinch in with four (or more) fingers  -> app grid opens
//   * Spread four fingers out                -> overview / app grid closes
//
// How it works
//   * A Clutter event filter sees TOUCHPAD_PINCH events before anything else.
//     GNOME Shell itself doesn't use touchpad pinches, so 4+ finger pinches
//     are swallowed here and never reach apps.
//   * The pinch drives the overview through the same entry points GNOME's own
//     4-finger swipe uses (Overview._gestureBegin/_gestureUpdate/_gestureEnd),
//     with a small stand-in for the SwipeTracker. That way the grid follows
//     your fingers and snaps open/closed on release, exactly like the swipe.
//
// Overview states: 0 = hidden (desktop), 1 = window picker, 2 = app grid.

import Clutter from 'gi://Clutter';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const MIN_FINGERS = 4;
// Overview progress per unit of pinch scale: pinching to 0.5x the starting
// finger spread moves the full 0 -> 2 (desktop -> app grid).
const SENSITIVITY = 4.0;
// Ignore jitter before deciding the gesture is a real pinch.
const DEAD_ZONE = 0.06;
// On release, commit if moved at least this far (in overview states)...
const COMMIT_DISTANCE = 0.35;
// ...or if still moving at least this fast (states per ms) in that direction.
const COMMIT_VELOCITY = 0.002;
const STATE_ANIMATION_MS = 250; // per overview state, as in overview.js
const MIN_ANIMATION_MS = 100;
const MAX_ANIMATION_MS = 400;

const HIDDEN = 0;
const APP_GRID = 2;

const DEBUG = false;

function log(msg) {
    if (DEBUG)
        console.log(`four-finger-pinch: ${msg}`);
}

export default class FourFingerPinchExtension extends Extension {
    enable() {
        this._reset();
        this._filterId = Clutter.Event.add_filter(global.stage,
            event => this._filterEvent(event));
    }

    disable() {
        if (this._filterId) {
            Clutter.Event.remove_filter(this._filterId);
            this._filterId = 0;
        }
        if (this._begun)
            this._finish(this._cancelProgress);
        this._reset();
    }

    _reset() {
        this._tracking = false; // inside a 4+ finger pinch we own
        this._begun = false; // overview gesture started
        this._start = 0;
        this._cancelProgress = 0;
        this._progress = 0;
        this._velocity = 0;
        this._lastTime = 0;
    }

    _currentProgress() {
        return Main.overview._overview.controls._stateAdjustment.value;
    }

    _allowed() {
        const modes = Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW;
        return (Main.actionMode & modes) !== 0;
    }

    _filterEvent(event) {
        if (event.type() !== Clutter.EventType.TOUCHPAD_PINCH)
            return Clutter.EVENT_PROPAGATE;

        try {
            return this._onPinch(event);
        } catch (e) {
            console.error(`four-finger-pinch: ${e}\n${e.stack}`);
            this._reset();
            return Clutter.EVENT_PROPAGATE;
        }
    }

    _onPinch(event) {
        const phase = event.get_gesture_phase();

        if (phase === Clutter.TouchpadGesturePhase.BEGIN) {
            if (event.get_touchpad_gesture_finger_count() < MIN_FINGERS ||
                !this._allowed())
                return Clutter.EVENT_PROPAGATE;
            this._reset();
            this._tracking = true;
            this._start = this._currentProgress();
            this._lastTime = event.get_time();
            log(`begin at progress ${this._start.toFixed(2)}`);
            return Clutter.EVENT_STOP;
        }

        if (!this._tracking)
            return Clutter.EVENT_PROPAGATE;

        switch (phase) {
        case Clutter.TouchpadGesturePhase.UPDATE:
            this._onUpdate(event);
            break;

        case Clutter.TouchpadGesturePhase.END:
            if (this._begun)
                this._finish(this._pickTarget());
            this._reset();
            break;

        case Clutter.TouchpadGesturePhase.CANCEL:
            // libinput: finger count changed mid-gesture. Snap back.
            if (this._begun)
                this._finish(this._cancelProgress);
            this._reset();
            break;
        }
        return Clutter.EVENT_STOP;
    }

    _onUpdate(event) {
        // get_gesture_pinch_scale() is cumulative: 1.0 at BEGIN, < 1 when
        // the fingers move together, > 1 when they spread apart.
        const delta = (1 - event.get_gesture_pinch_scale()) * SENSITIVITY;
        const progress = Math.clamp(this._start + delta, HIDDEN, APP_GRID);

        if (!this._begun) {
            // Wait for a clear pinch that actually moves somewhere (pinching
            // in on the app grid, or out on the desktop, does nothing).
            if (Math.abs(delta) < DEAD_ZONE || progress === this._start)
                return;
            this._begin();
        }

        const time = event.get_time();
        const dt = time - this._lastTime;
        if (dt > 0)
            this._velocity = (progress - this._progress) / dt;
        this._lastTime = time;
        this._progress = progress;

        Main.overview._gestureUpdate(this._tracker(), progress);
    }

    _tracker() {
        // Minimal stand-in for SwipeTracker: OverviewControls.gestureBegin()
        // only calls confirmSwipe() on it.
        return {
            confirmSwipe: (baseDistance, points, progress, cancelProgress) => {
                this._start = progress;
                this._progress = progress;
                this._cancelProgress = cancelProgress;
            },
        };
    }

    _begin() {
        Main.overview._gestureBegin(this._tracker());
        this._begun = true;
        log(`overview gesture started from ${this._start.toFixed(2)}`);
    }

    _pickTarget() {
        const moved = this._progress - this._start;
        const v = this._velocity;
        const closing = moved < 0;

        // Flicked back the other way at the end: cancel.
        if ((closing && v > COMMIT_VELOCITY) || (!closing && v < -COMMIT_VELOCITY))
            return this._cancelProgress;

        if (Math.abs(moved) >= COMMIT_DISTANCE || Math.abs(v) >= COMMIT_VELOCITY)
            return closing ? HIDDEN : APP_GRID;
        return this._cancelProgress;
    }

    _finish(target) {
        const duration = Math.clamp(
            Math.abs(target - this._progress) * STATE_ANIMATION_MS,
            MIN_ANIMATION_MS, MAX_ANIMATION_MS);
        log(`end at ${this._progress.toFixed(2)} -> ${target} (${duration | 0} ms)`);
        Main.overview._gestureEnd(this._tracker(), duration, target);
    }
}
