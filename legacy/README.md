# Earlier GNOME plugins

These four projects come from [ChenxiNie/gnome-plugins at 641c8bf](https://github.com/ChenxiNie/gnome-plugins/tree/641c8bfbbd78ddba722cbb5e5f2bb9ab6676454f).
They are kept here for users of the earlier versions.

| Earlier version | How it works | Current alternative |
| --- | --- | --- |
| [App Volume](app-volume@chenxi/) | A dedicated mixer in the top bar. | [App Volume Mixer](../app-volume-mixer/) |
| [Headset Indicator](headset-indicator@chenxi/) | A separate top-bar icon with an output device menu. | [Audio Output Indicator](../audio-output-indicator/) |
| [Three Finger Drag](three-finger-drag@chenxi/) | Combines three-finger dragging with a four-finger window switcher. | [Three Finger Drag](../three-finger-drag/) |
| [Long Press for German Letters](long-press-for-German-letters/) | An IBus engine for press-and-hold accents. | [Mac Accents](../mac-accents/) |

**The installer in this folder installs both Headset Indicator and the earlier
Three Finger Drag.** It can overwrite the current Three Finger Drag because both
use `three-finger-drag@chenxi`. To install just Headset Indicator, run these
commands from this folder instead.

```sh
gnome-extensions pack headset-indicator@chenxi
gnome-extensions install headset-indicator@chenxi.shell-extension.zip
```

Log out and back in, then run `gnome-extensions enable headset-indicator@chenxi`.
App Volume and the IBus engine each have their own installation instructions.
