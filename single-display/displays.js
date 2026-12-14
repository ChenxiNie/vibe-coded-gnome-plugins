// Pure display-layout logic for Single Display (no GNOME imports, so it can
// be unit-tested with plain `gjs -m`).
//
// Works on Mutter's org.gnome.Mutter.DisplayConfig data:
//   GetCurrentState() -> (u serial,
//                         a((ssss) a(siiddada{sv}) a{sv}) monitors,
//                         a(iiduba(ssss)a{sv})           logical_monitors,
//                         a{sv}                          properties)
//   ApplyMonitorsConfig(u serial, u method,
//                       a(iiduba(ssa{sv})) logical_monitors, a{sv} properties)
//
// Nothing is hardcoded: the "main" display is whatever Mutter currently
// reports as primary, and a closed laptop lid (clamshell mode) removes the
// built-in panel from the set of usable displays.

export const LAYOUT_LOGICAL = 1;
export const LAYOUT_PHYSICAL = 2;

// recursiveUnpack()ed GetCurrentState reply -> plain object.
export function parseState([serial, monitors, logicalMonitors, properties], {lidClosed = false} = {}) {
    const mons = monitors.map(([[connector, vendor, product, serialNo], modes, props]) => {
        const parsedModes = modes.map(([id, width, height, refresh, preferredScale, scales, mprops]) => ({
            id, width, height, refresh, preferredScale, scales,
            current: !!mprops['is-current'],
            preferred: !!mprops['is-preferred'],
        }));
        const builtin = !!props['is-builtin'];
        return {
            connector,
            key: `${vendor}|${product}|${serialNo}`,
            displayName: props['display-name'] || connector,
            builtin,
            // A closed lid means the panel can't be used even though Mutter
            // still lists it.
            usable: !(builtin && lidClosed),
            modes: parsedModes,
            currentMode: parsedModes.find(m => m.current)?.id ?? null,
            preferredMode: (parsedModes.find(m => m.preferred) ?? parsedModes[0])?.id ?? null,
        };
    });
    return {
        serial,
        monitors: mons,
        logicalMonitors: logicalMonitors.map(([x, y, scale, transform, primary, specs]) => ({
            x, y, scale, transform, primary,
            connectors: specs.map(s => s[0]),
        })),
        layoutMode: properties['layout-mode'] ?? LAYOUT_LOGICAL,
    };
}

export function usableMonitors(state) {
    return state.monitors.filter(m => m.usable);
}

function enabledConnectors(state) {
    return state.logicalMonitors.flatMap(lm => lm.connectors);
}

// The display Mutter treats as primary right now (connector), or null.
export function primaryConnector(state) {
    const lm = state.logicalMonitors.find(l => l.primary) ?? state.logicalMonitors[0];
    return lm?.connectors[0] ?? null;
}

// True when exactly one display is lit although more could be.
export function isSingle(state) {
    return usableMonitors(state).length > 1 && enabledConnectors(state).length === 1;
}

// The toggle only makes sense with at least two usable displays.
export function canToggle(state) {
    return usableMonitors(state).length > 1;
}

function monitor(state, connector) {
    return state.monitors.find(m => m.connector === connector);
}

function validMode(mon, id) {
    return mon.modes.some(m => m.id === id) ? id : mon.preferredMode;
}

// Remember the current layout so it can be put back later.
export function snapshot(state) {
    return {
        // Which displays existed: a restore is only valid for the same set.
        keys: usableMonitors(state).map(m => m.key).sort(),
        logicalMonitors: state.logicalMonitors.map(lm => ({
            ...lm,
            monitors: lm.connectors.map(c => {
                const mon = monitor(state, c);
                return {connector: c, key: mon?.key, mode: mon?.currentMode};
            }),
        })),
    };
}

export function snapshotMatches(state, snap) {
    if (!snap)
        return false;
    const keys = usableMonitors(state).map(m => m.key).sort();
    if (keys.join('\n') !== snap.keys.join('\n'))
        return false;
    // Connector names can change (e.g. docks re-enumerating DP-x).
    return snap.logicalMonitors.every(lm => lm.monitors.every(m =>
        monitor(state, m.connector)?.key === m.key));
}

// Logical monitors config that lights only `connector`.
export function buildSingleConfig(state, connector) {
    const mon = monitor(state, connector);
    if (!mon)
        throw new Error(`unknown display ${connector}`);
    const mode = validMode(mon, mon.currentMode);
    const lm = state.logicalMonitors.find(l => l.connectors.includes(connector));
    const modeInfo = mon.modes.find(m => m.id === mode);
    const scale = lm?.scale ?? modeInfo?.preferredScale ?? 1;
    const transform = lm?.transform ?? 0;
    return [[0, 0, scale, transform, true, [[connector, mode, {}]]]];
}

// Logical monitors config that puts `snap` back.
export function buildRestoreConfig(state, snap) {
    return snap.logicalMonitors.map(lm => [
        lm.x, lm.y, lm.scale, lm.transform, lm.primary,
        lm.monitors.map(m => [m.connector, validMode(monitor(state, m.connector), m.mode), {}]),
    ]);
}

function logicalSize(state, modeInfo, scale, transform) {
    let w = modeInfo.width, h = modeInfo.height;
    if (transform % 2 === 1) // 90° / 270° (and flipped variants)
        [w, h] = [h, w];
    if (state.layoutMode === LAYOUT_PHYSICAL)
        return [w, h];
    return [Math.round(w / scale), Math.round(h / scale)];
}

// No usable snapshot (displays changed, or the shell restarted): light every
// usable display side by side, the kept one first and primary.
export function buildAllConfig(state, primary = primaryConnector(state)) {
    const mons = usableMonitors(state);
    mons.sort((a, b) => (b.connector === primary) - (a.connector === primary));
    let x = 0;
    return mons.map((mon, i) => {
        const lm = state.logicalMonitors.find(l => l.connectors.includes(mon.connector));
        const mode = validMode(mon, mon.currentMode);
        const modeInfo = mon.modes.find(m => m.id === mode);
        const scale = lm?.scale ?? modeInfo.preferredScale ?? 1;
        const transform = lm?.transform ?? 0;
        const conf = [x, 0, scale, transform, i === 0, [[mon.connector, mode, {}]]];
        x += logicalSize(state, modeInfo, scale, transform)[0];
        return conf;
    });
}
