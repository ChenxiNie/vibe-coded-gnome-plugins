// Headphone/headset detection for a Gvc.MixerStream (sink).
// Kept free of gnome-shell imports so it can be tested with plain gjs.

const HEAD_RE = /head(phone|set)|hands-?free|earphone|earbud|handset/i;
const SPEAKER_RE = /speaker|hdmi|displayport|spdif|iec958|line[- ]?out/i;
const HEAD_FORM_FACTORS = ['headset', 'headphone', 'hands-free', 'handsfree', 'handset'];

function safe(fn) {
    try {
        return fn() ?? '';
    } catch {
        return '';
    }
}

/**
 * @param {import('gi://Gvc').default.MixerControl} control
 * @param {import('gi://Gvc').default.MixerStream} stream - the default sink
 * @returns {boolean} whether the active output is headphones or a headset
 */
export function isHeadsetOutput(control, stream) {
    if (!stream)
        return false;

    // 1. Form factor (set for Bluetooth and USB headsets via device.form-factor)
    const formFactor = String(safe(() => stream.get_form_factor())).toLowerCase();
    if (HEAD_FORM_FACTORS.includes(formFactor))
        return true;

    // 2. Active port of the sink (wired jack: "analog-output-headphones",
    //    UCM "[Out] Headphones", human name "Headphones")
    const hasPorts = safe(() => stream.get_ports().length) > 0;
    const port = hasPorts ? safe(() => stream.get_port()) : null;
    if (port) {
        const portText = `${port.port ?? ''} ${port.human_port ?? ''}`;
        if (HEAD_RE.test(portText))
            return true;
        if (SPEAKER_RE.test(portText))
            return false;
    }

    // 3. The UI device GNOME uses for the output chooser
    const uiDevice = control ? safe(() => control.lookup_device_from_stream(stream)) : null;
    if (uiDevice) {
        const devText = [
            safe(() => uiDevice.get_port()),
            safe(() => uiDevice.get_description()),
            safe(() => uiDevice.get_icon_name()),
        ].join(' ');
        if (HEAD_RE.test(devText))
            return true;
    }

    // 4. Stream icon (e.g. "audio-headphones-bluetooth") and, for Bluetooth
    //    sinks, the name/description
    const iconName = String(safe(() => stream.get_icon_name()));
    if (HEAD_RE.test(iconName))
        return true;

    const name = String(safe(() => stream.get_name()));
    if (name.startsWith('bluez_')) {
        const desc = String(safe(() => stream.get_description()));
        if (HEAD_RE.test(`${name} ${desc}`))
            return true;
    }

    return false;
}
