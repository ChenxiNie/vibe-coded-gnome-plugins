// Mutter GetCurrentState, recursively unpacked. Only active logical displays
// count. A mirrored pair is a single display, even with multiple connectors.
export function dockTarget([, monitors, logical, properties]) {
    if (logical.length < 2)
        return null;

    const displays = [];
    for (const [x, y, scale, transform, , [[connector]]] of logical) {
        const monitor = monitors.find(([[name]]) => name === connector);
        const mode = monitor?.[1].find(m => m.at(-1)['is-current']);
        if (!mode)
            return null;

        // A quarter turn swaps the axes, including for mirrored transforms.
        const pixels = transform % 2 ? mode[1] : mode[2];
        const height = properties['layout-mode'] === 2 ? pixels : Math.round(pixels / scale);
        displays.push({x, y, bottom: y + height, connector});
    }

    // Sort by height on the desktop, not hardware order or primary status.
    // Touching at a horizontal edge counts as stacked, even with an offset.
    displays.sort((a, b) => a.y - b.y);
    const stacked = displays.every((d, i) => i === 0 || displays[i - 1].bottom <= d.y);
    if (stacked)
        return {all: true};

    const left = displays.reduce((a, b) => a.x <= b.x ? a : b);
    return {all: false, connector: left.connector};
}
