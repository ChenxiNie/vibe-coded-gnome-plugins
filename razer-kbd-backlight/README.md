# Razer Keyboard Backlight

A GNOME Shell 50 extension that adds a keyboard backlight slider to Quick
Settings on Razer laptops (tested target: Blade 14 2023).

The slider lives in the dropdown of the display brightness slider: Quick
Settings shows only display brightness, and the › arrow next to it reveals
the keyboard backlight. (If the brightness slider can't be found, a
standalone keyboard slider is shown instead.)

## Requirements

- OpenRazer driver + `openrazer-daemon` user service running
  (`systemctl --user status openrazer-daemon`), user in `plugdev`.

## Install

    ./install.sh

Then log out and back in (Wayland), and `gnome-extensions enable razer-kbd-backlight@chenxi`.

## Notes

- The keyboard row (and the › arrow, on single-monitor setups) appears only while the daemon reports a keyboard device.
- Changes made elsewhere (Polychromatic, `polychromatic-cli`) show up the next
  time Quick Settings is opened; the daemon has no change signal.
- If the backlight stays dark at non-zero brightness, the lighting effect may
  be "none": set a static colour once in Polychromatic.
