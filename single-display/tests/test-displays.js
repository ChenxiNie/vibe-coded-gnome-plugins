// Unit tests for displays.js. Run with:  gjs -m tests/test-displays.js
import System from 'system';
import * as D from '../displays.js';

let failures = 0, checks = 0;
function eq(actual, expected, msg) {
    checks++;
    const a = JSON.stringify(actual), e = JSON.stringify(expected);
    if (a !== e) {
        failures++;
        print(`FAIL: ${msg}\n   expected ${e}\n   got      ${a}`);
    }
}
function throws(fn, msg) {
    checks++;
    try { fn(); failures++; print(`FAIL: ${msg} (no throw)`); } catch {}
}

// Builders for recursiveUnpack()ed GetCurrentState replies.
const mode = (id, w, h, scale, {current = false, preferred = false} = {}) =>
    [id, w, h, 60, scale, [1, scale], {...(current && {'is-current': true}), ...(preferred && {'is-preferred': true})}];
const AOC = (cur = true) => [['DP-8', 'AOC', 'U34E2M', 'SN1'],
    [mode('3440x1440@99', 3440, 1440, 1, {current: cur}), mode('3440x1440@60', 3440, 1440, 1, {preferred: true})],
    {'display-name': 'AOC 34"'}];
const LAPTOP = (cur = true) => [['eDP-1', 'BOE', '0x0b94', '0'],
    [mode('2560x1600@240', 2560, 1600, 1.6666666269302368, {current: cur, preferred: true})],
    {'display-name': 'Built-in display', 'is-builtin': true}];
const DELL = (cur = true) => [['DP-9', 'DEL', 'U2720Q', 'SN2'],
    [mode('3840x2160@60', 3840, 2160, 2, {current: cur, preferred: true})],
    {'display-name': 'Dell 27"'}];
const lm = (x, y, scale, primary, ...connectors) =>
    [x, y, scale, 0, primary, connectors.map(c => [c, '', '', '']), {}];
const raw = (monitors, lms, layout = 1) => [7, monitors, lms, {'layout-mode': layout}];

// --- the user's real layout: big AOC on top, laptop below, laptop primary ---
const s = D.parseState(raw([AOC(), LAPTOP()],
    [lm(0, 0, 1, false, 'DP-8'), lm(905, 1440, 1.3333333730697632, true, 'eDP-1')]));
eq(D.primaryConnector(s), 'eDP-1', 'primary comes from Mutter, not hardcoded');
eq(D.isSingle(s), false, 'two lit displays is not single');
eq(D.canToggle(s), true, 'two usable displays can toggle');
eq(D.buildSingleConfig(s, 'eDP-1'),
    [[0, 0, 1.3333333730697632, 0, true, [['eDP-1', '2560x1600@240', {}]]]],
    'keep primary: keeps its scale + current mode, moves to 0,0, primary');
eq(D.buildSingleConfig(s, 'DP-8'),
    [[0, 0, 1, 0, true, [['DP-8', '3440x1440@99', {}]]]], 'keep another display');
throws(() => D.buildSingleConfig(s, 'HDMI-1'), 'unknown connector throws');

// --- after going single: laptop only, AOC off ---
const snap = D.snapshot(s);
const single = D.parseState(raw([AOC(false), LAPTOP()],
    [lm(0, 0, 1.3333333730697632, true, 'eDP-1')]));
eq(D.isSingle(single), true, 'one lit of two is single');
eq(D.snapshotMatches(single, snap), true, 'same displays -> snapshot valid');
eq(D.buildRestoreConfig(single, snap), [
    [0, 0, 1, 0, false, [['DP-8', '3440x1440@99', {}]]],
    [905, 1440, 1.3333333730697632, 0, true, [['eDP-1', '2560x1600@240', {}]]],
], 'restore puts back exact positions, scales, modes, primary');

// --- clamshell: lid closed, laptop listed but unusable ---
const clam = D.parseState(raw([AOC(), LAPTOP(false)], [lm(0, 0, 1, true, 'DP-8')]), {lidClosed: true});
eq(D.isSingle(clam), false, 'lid closed + one external is not "single"');
eq(D.canToggle(clam), false, 'lid closed + one external: nothing to turn off');
eq(D.snapshotMatches(clam, snap), false, 'snapshot with laptop invalid when lid closed');
eq(D.usableMonitors(clam).map(m => m.connector), ['DP-8'], 'built-in excluded when lid closed');

// --- clamshell with two externals: primary is whatever Mutter says ---
const clam2 = D.parseState(raw([AOC(), LAPTOP(false), DELL()],
    [lm(0, 0, 1, false, 'DP-8'), lm(3440, 0, 2, true, 'DP-9')]), {lidClosed: true});
eq(D.canToggle(clam2), true, 'lid closed + two externals can toggle');
eq(D.primaryConnector(clam2), 'DP-9', 'primary is the Dell here');
eq(D.buildSingleConfig(clam2, D.primaryConnector(clam2)),
    [[0, 0, 2, 0, true, [['DP-9', '3840x2160@60', {}]]]], 'keeps the Dell');
const clam2single = D.parseState(raw([AOC(false), LAPTOP(false), DELL()],
    [lm(0, 0, 2, true, 'DP-9')]), {lidClosed: true});
eq(D.isSingle(clam2single), true, 'single in clamshell');

// --- displays changed while single: fallback layout ---
eq(D.snapshotMatches(clam2single, snap), false, 'different display set -> snapshot invalid');
eq(D.buildAllConfig(clam2single), [
    [0, 0, 2, 0, true, [['DP-9', '3840x2160@60', {}]]],
    [1920, 0, 1, 0, false, [['DP-8', '3440x1440@60', {}]]],
], 'fallback: main first at 0,0, others to the right (logical width), off ones get preferred mode');
eq(D.buildAllConfig(D.parseState(raw([AOC(), DELL(false)], [lm(0, 0, 1, true, 'DP-8')], 2))), [
    [0, 0, 1, 0, true, [['DP-8', '3440x1440@99', {}]]],
    [3440, 0, 2, 0, false, [['DP-9', '3840x2160@60', {}]]],
], 'fallback in physical layout mode uses pixel widths');

// --- connector renamed by a dock (same display, new name) ---
const renamed = D.parseState(raw([[['DP-10', 'AOC', 'U34E2M', 'SN1'], AOC()[1], AOC()[2]], LAPTOP()],
    [lm(0, 0, 1.3333333730697632, true, 'eDP-1')]));
eq(D.snapshotMatches(renamed, snap), false, 'renamed connector -> fallback instead of bad restore');

// --- single display only: no toggle ---
const one = D.parseState(raw([LAPTOP()], [lm(0, 0, 1.67, true, 'eDP-1')]));
eq(D.canToggle(one), false, 'one display: no toggle');
eq(D.isSingle(one), false, 'one display is not "single mode"');

// --- mirroring: one logical monitor, two lit displays ---
const mirror = D.parseState(raw([AOC(), LAPTOP()], [lm(0, 0, 1, true, 'DP-8', 'eDP-1')]));
eq(D.isSingle(mirror), false, 'mirrored is not single');

print(`${checks - failures}/${checks} checks passed`);
System.exit(failures ? 1 : 0);
