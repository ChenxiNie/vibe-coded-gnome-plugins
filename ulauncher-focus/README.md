# Ulauncher Focus (`ulauncher-focus@chenxi`)

Fixes Cmd+Space (Toshy → `ulauncher-toggle`) showing Ulauncher without keyboard
focus on GNOME 50 Wayland.

Ulauncher runs under XWayland. When the focused app is a native Wayland client
(T3 Code, Chrome, …), mutter's focus-stealing prevention ignores the X11
activation from `wmctrl -a`. This extension watches for the Ulauncher window
(`WM_CLASS ulauncher.Ulauncher`) to be mapped and activates it from inside the
shell.

    ./install.sh     # then log out/in once and: gnome-extensions enable ulauncher-focus@chenxi
    ./uninstall.sh
