#!/bin/bash
# Removes the GNOME Shell extension. Remove the Thunderbird add-on from
# Thunderbird's Add-ons Manager ("Thunderbird for GNOME").
set -eu
UUID="thunderbird-gnome@chenxi"
gnome-extensions disable "$UUID" 2>/dev/null || true
rm -rf "${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$UUID"
units="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
name=thunderbird-gnome-logout.service
if [[ -f "$units/$name" ]]; then
    # Do not stop the hook here, as that would close Thunderbird.
    rm -f "$units/graphical-session.target.wants/$name" "$units/$name" \
        "$units/snap.thunderbird.thunderbird-.scope.d/50-thunderbird-gnome.conf" \
        "$HOME/.local/lib/thunderbird-gnome/session.py"
    systemctl --user daemon-reload || true
fi
echo "Removed $UUID. Remove 'Thunderbird for GNOME' in Thunderbird → Add-ons and Themes."
