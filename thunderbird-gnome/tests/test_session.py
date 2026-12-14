"""Offline checks for the snap's logout hook and its one-time recovery mode."""
import os
from pathlib import Path
import struct
import subprocess
import sys
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "session"))
import session


class SessionTest(unittest.TestCase):
    def setUp(self):
        self.scope = "snap.thunderbird.thunderbird-cc514cdf-f752-43de-8d81-edd4c05f651d.scope"
        self.path = Mock()
        self.path.stat.return_value.st_ctime_ns = 10
        self.display = Mock()
        self.display.stat.return_value.st_ctime_ns = 20
        self.conn = self.enterContext(patch("socket.socket")).return_value.__enter__.return_value
        self.conn.getsockopt.return_value = struct.pack("3i", 123, os.getuid(), 1)
        self.group = self.enterContext(patch.object(Path, "read_text"))
        self.group.return_value = f"0::/user.slice/app.slice/{self.scope}\n"
        self.quit = self.enterContext(patch.object(session, "request_quit", return_value=True))
        self.ctl = self.enterContext(patch.object(session, "systemctl"))

    def test_logout(self):
        session.close_snap(self.path)
        self.quit.assert_called_once_with(self.conn, 123)
        self.ctl.assert_not_called()

    def test_old_display(self):
        session.close_snap(self.path, self.display)
        self.quit.assert_called_once_with(self.conn, 123)
        self.ctl.assert_not_called()

    def test_current_display(self):
        self.path.stat.return_value.st_ctime_ns = 30
        session.close_snap(self.path, self.display)
        self.conn.connect.assert_not_called()
        self.quit.assert_not_called()

    def test_no_server(self):
        for error in (FileNotFoundError, ConnectionRefusedError):
            self.conn.connect.side_effect = error
            session.close_snap(self.path)
        self.quit.assert_not_called()

    def test_unrelated_process(self):
        self.group.return_value = "0::/user.slice/app.slice/snap.other.other-123.scope"
        with self.assertRaises(RuntimeError):
            session.close_snap(self.path)
        self.quit.assert_not_called()

    def test_logout_timeout_leaves_stop_to_systemd(self):
        self.quit.return_value = False
        session.close_snap(self.path)
        self.ctl.assert_not_called()

    def test_recovery_requires_consent_to_stop(self):
        self.quit.return_value = False
        self.enterContext(patch.object(sys.stdin, "isatty", return_value=True))
        with patch("builtins.input", return_value=""), self.assertRaises(SystemExit):
            session.close_snap(self.path, self.display)
        self.ctl.assert_not_called()
        with patch("builtins.input", return_value="y"):
            session.close_snap(self.path, self.display)
        self.ctl.assert_called_once_with("stop", self.scope)

    def test_no_interactive_input(self):
        self.quit.return_value = False
        with patch.object(sys.stdin, "isatty", return_value=False), patch("builtins.input") as prompt:
            with self.assertRaisesRegex(SystemExit, "--recover --stop-stale"):
                session.close_snap(self.path, self.display)
            prompt.assert_not_called()
        self.ctl.assert_not_called()

    def test_eof_during_confirmation(self):
        self.quit.return_value = False
        with patch.object(sys.stdin, "isatty", return_value=True), patch("builtins.input", side_effect=EOFError):
            with self.assertRaisesRegex(SystemExit, "--recover --stop-stale"):
                session.close_snap(self.path, self.display)
        self.ctl.assert_not_called()

    def test_explicit_stop_without_stdin(self):
        self.quit.return_value = False
        with patch("sys.stdin", None), patch("builtins.input") as prompt:
            session.close_snap(self.path, self.display, stop_stale=True)
            prompt.assert_not_called()
        self.ctl.assert_called_once_with("stop", self.scope)

    def test_explicit_stop_preserves_current_session(self):
        self.path.stat.return_value.st_ctime_ns = 30
        session.close_snap(self.path, self.display, stop_stale=True)
        self.quit.assert_not_called()
        self.ctl.assert_not_called()

    def test_process_changed_during_retry(self):
        self.quit.return_value = False
        self.group.side_effect = [self.group.return_value, "0::/user.slice/other.scope"]
        with self.assertRaises(RuntimeError):
            session.close_snap(self.path, self.display, stop_stale=True)
        self.ctl.assert_not_called()


class QuitTest(unittest.TestCase):
    def test_wait_for_process_exit(self):
        # A child reads the exact wire command from a pipe instead of a snap.
        with subprocess.Popen(
            [sys.executable, "-c", "import sys; sys.exit(sys.stdin.buffer.readline() != b'quit\\n')"],
            stdin=subprocess.PIPE, bufsize=0,
        ) as child:
            conn = Mock(sendall=child.stdin.write)
            self.assertTrue(session.request_quit(conn, child.pid))
            self.assertEqual(child.wait(), 0)


if __name__ == "__main__":
    unittest.main()
