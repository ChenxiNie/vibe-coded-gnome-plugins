# Audio Output Indicator

The volume icon in the top bar and Quick Settings changes to a headset when
headphones are active. Detection uses the device type, port and output name.
A separate headset icon shows when the output is muted.

## Install on GNOME Shell 50

Run these commands from the repository root to include the detection module
and muted headset icon.

```sh
gnome-extensions pack --extra-source=detect.js --extra-source=icons audio-output-indicator
gnome-extensions install audio-output-indicator@chenxi.shell-extension.zip
```

Log out and back in, then run `gnome-extensions enable audio-output-indicator@chenxi`.
To remove it, run `gnome-extensions uninstall audio-output-indicator@chenxi`.
