import {dockTarget} from '../layout.js';

function check(label, state, expected) {
    const actual = dockTarget(state);
    if (JSON.stringify(actual) !== JSON.stringify(expected))
        throw new Error(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    print(`PASS ${label}`);
}

const panel = (name, w, h) => [[name], [['id', w, h, {'is-current': true}]]];
const monitors = [panel('internal', 2560, 1600), panel('wide', 3440, 1440),
    panel('portable', 2560, 1600)];
const wide = (x, y) => [x, y, 1, 0, true, [['wide']]];
const portable = (x, y, rotation = 0) => [x, y, 10 / 7, rotation, false, [['portable']]];
const state = (...logical) => [1, monitors, logical, {'layout-mode': 1}];
const all = {all: true};
const left = connector => ({all: false, connector});

check('current stack', state(portable(823, 1440), wide(0, 0)), all);
check('portable above', state(wide(0, 1120), portable(823, 0)), all);
check('rotated and scaled above', state(portable(55, 0, 1), wide(0, 1792)), all);
check('rotated on left', state(wide(1120, 1440), portable(0, 0, 1)), left('portable'));
check('left is secondary', state(wide(1792, 0), portable(0, 300)), left('portable'));
check('left is primary', state(portable(3440, 10), wide(0, 0)), left('wide'));
check('one pixel of shared edge', state(wide(0, 0), portable(3440, 1439)), left('wide'));
check('physical coordinates', [1, monitors, [wide(1792, 1120), portable(0, 0)],
    {'layout-mode': 2}], left('portable'));
check('mirroring', state([0, 0, 1, 0, true, [['wide'], ['portable']]]), null);
check('single', state(wide(0, 0)), null);
check('disconnected', state(), null);
check('missing mode', [1, [], [wide(0, 0), portable(0, 1440)], {}], null);
