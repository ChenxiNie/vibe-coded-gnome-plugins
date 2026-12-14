#!/usr/bin/python3
"""Clean logout and manual recovery for the Thunderbird snap on GNOME Wayland."""

import os
from pathlib import Path
import re
import select
import socket
import struct
import subprocess
import sys

SCOPE = re.compile(r"/(snap\.thunderbird\.thunderbird-[0-9a-f-]+\.scope)$", re.M)
SERVICE = "thunderbird-gnome-logout.service"


def systemctl(*args):
    subprocess.run(["systemctl", "--user", *args], check=True)


def request_quit(conn, pid):
    # The add-on closes its socket before Thunderbird finishes saving the
    # profile. Wait for the process itself, leaving the compositor running.
    fd = os.pidfd_open(pid)
    try:
        poller = select.poll()
        poller.register(fd, select.POLLIN)
        conn.sendall(b"quit\n")
        return bool(poller.poll(7000))
    finally:
        os.close(fd)


def confirm_stop():
    if sys.stdin is not None and sys.stdin.isatty():
        try:
            answer = input("Stop the old Thunderbird instance? Unsaved edits may be lost. [y/N] ")
        except EOFError:
            pass
        else:
            if answer.strip().lower() == "y":
                return
            raise SystemExit("Left the old instance running.")
    raise SystemExit(
        "Left the old instance running. To stop it and reopen Thunderbird, run\n"
        "~/.local/lib/thunderbird-gnome/session.py --recover --stop-stale\n"
        "Unsaved edits in the old instance may be lost."
    )


def close_snap(path, display=None, *, stop_stale=False):
    """At logout close Thunderbird. During repair only close an older instance."""
    display_time = display.stat().st_ctime_ns if display is not None else None
    with socket.socket(socket.AF_UNIX) as conn:
        conn.settimeout(1)
        try:
            before = path.stat()
            if display_time is not None and before.st_ctime_ns >= display_time:
                return  # Already started in this session. Just activate it.
            conn.connect(str(path))
        except (FileNotFoundError, ConnectionRefusedError):
            return
        peer = conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12)
        pid, uid, _ = struct.unpack("3i", peer)
        if uid != os.getuid() or pid <= 0 or not os.path.samestat(before, path.stat()):
            raise RuntimeError("Thunderbird socket changed, please try again.")
        try:
            cgroup = Path(f"/proc/{pid}/cgroup")
            group = cgroup.read_text()
            match = SCOPE.search(group)
            if not match:
                raise RuntimeError("The socket owner is outside the Thunderbird snap scope.")
            if request_quit(conn, pid):
                return
        except (ProcessLookupError, FileNotFoundError):
            return
        print("Thunderbird did not finish quitting within 7 seconds.", flush=True)
        if display is None:
            return  # systemd stops the scope next as part of logout.
        if not stop_stale:
            confirm_stop()
        # A new Thunderbird may have started while waiting for confirmation.
        try:
            same_process = cgroup.read_text() == group
        except (FileNotFoundError, ProcessLookupError):
            return
        if not same_process or not os.path.samestat(before, path.stat()):
            raise RuntimeError("Thunderbird socket changed. Left the new instance alone.")
        print("Stopping the unresponsive Thunderbird from the previous session.", flush=True)
        systemctl("stop", match[1])


def main():
    runtime = Path(os.environ["XDG_RUNTIME_DIR"])
    path = runtime / "snap.thunderbird/thunderbird-gnome.sock"
    if sys.argv[1:] == ["--logout"]:
        close_snap(path)
    elif sys.argv[1:] in (["--recover"], ["--recover", "--stop-stale"]):
        # Also arm the logout hook for the session that was already running
        # when this fix was installed.
        display = runtime / os.environ["WAYLAND_DISPLAY"]
        systemctl("daemon-reload")
        systemctl("start", SERVICE)
        close_snap(path, display, stop_stale="--stop-stale" in sys.argv)
        subprocess.run(["gtk-launch", "thunderbird_thunderbird.desktop"], check=True)
    else:
        raise SystemExit("Use --recover to reopen Thunderbird on the current desktop.")


if __name__ == "__main__":
    try:
        main()
    except (OSError, RuntimeError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
