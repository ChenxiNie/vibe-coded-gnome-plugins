# Vibe-Coded GNOME Plugins

A collection of small desktop tools for **Ubuntu 26.04, GNOME Shell 50 and Wayland**.
I use them to make a stacked monitor setup easier to navigate, bring a few
macOS gestures to GNOME, and keep common controls in the top bar.

Each project works independently. Follow the links below for installation,
requirements and known limitations.

## Displays and workspaces

| Project | What it does |
| --- | --- |
| [Adaptive Dock](adaptive-dock/) | Shows Ubuntu Dock on both stacked displays. Move them side by side in Settings and only the leftmost keeps the dock. |
| [Independent Workspaces](independent-workspaces/) | Switches workspaces on one monitor while the windows on the others stay put. |
| [Maximize to Workspace](maximize-to-workspace/) | Moves a maximized window to its own workspace and brings it back when restored. |
| [Single Display](single-display/) | Temporarily turns off the other screens from Quick Settings and restores the layout afterwards. |
| [Mutter Scale Patch](mutter-scale-patch/) | Adds fractional scales such as 143% on a 2560 × 1600 panel. This system patch replaces a Mutter library. Read the recovery instructions before applying it. |

## Gestures and typing

| Project | What it does |
| --- | --- |
| [Three Finger Drag](three-finger-drag/) | Drag windows, select text and move files with three fingers. Workspace and overview swipes move to four fingers. |
| [Four Finger Pinch](four-finger-pinch/) | Pinch to open the app grid and spread to close it. |
| [Mac Accents](mac-accents/) | Hold a letter to choose an accented character through IBus. For example, hold `u` to type `ü`. |
| [OTP Autofill](otp-autofill/) | Detects sign-in codes in new Thunderbird mail and desktop notifications. It copies codes to the clipboard and offers to type them into the focused field. |

## Audio, hardware and apps

| Project | What it does |
| --- | --- |
| [App Volume Mixer](app-volume-mixer/) | Adds per-app volume sliders and mute buttons to Quick Settings. |
| [Audio Output Indicator](audio-output-indicator/) | Shows a headset icon in the top bar and Quick Settings when headphones are active. |
| [Razer Keyboard Backlight](razer-kbd-backlight/) | Adds a keyboard brightness slider to Quick Settings on supported OpenRazer hardware. |
| [Thunderbird for GNOME](thunderbird-gnome/) | Keeps Thunderbird in the top bar with an unread count and shows calendar events in the clock menu. Includes a Thunderbird add-on. |
| [Ulauncher Focus](ulauncher-focus/) | Gives Ulauncher keyboard focus when opened over a Wayland app. |

## Try one extension

For example, to use Adaptive Dock, keep Ubuntu Dock enabled on the left and run

```sh
git clone https://github.com/ChenxiNie/vibe-coded-gnome-plugins.git
cd vibe-coded-gnome-plugins
./adaptive-dock/install.sh
```

Adaptive Dock starts a temporary helper for the first session. GNOME loads the
extension at the next login. To remove it and restore the old dock preferences,
run `./adaptive-dock/uninstall.sh` from the repository root.

For other projects, start with the README in the project folder. On Wayland,
new Shell extensions generally need a logout and login before they appear in
**Extensions**. The IBus engine, Thunderbird add-on and Mutter patch each have
additional installation steps.

## Run the offline tests

From the repository root with GJS and Python 3 installed on Ubuntu 26.04, run

```sh
for test in */tests/test-*.js; do gjs -m "$test" || exit 1; done
/usr/bin/python3 -m unittest discover -s mac-accents/tests
/usr/bin/python3 -m unittest discover -s thunderbird-gnome/tests
```

Several projects also include integration tests that launch a separate GNOME
Shell with virtual displays. See [Adaptive Dock's checks](adaptive-dock/#checks)
for an example.

## Earlier versions

[Legacy plugins](legacy/) contains four earlier implementations from
[gnome-plugins](https://github.com/ChenxiNie/gnome-plugins). Use the versions
listed above for GNOME 50. The two versions of Three Finger Drag share an
extension ID and installing one can overwrite the other.
