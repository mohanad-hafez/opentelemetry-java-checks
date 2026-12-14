"""Mocked process-control tests. No VM, network or systemd operation is run."""
import importlib.util
import pathlib
import subprocess
import unittest

spec = importlib.util.spec_from_file_location("owned_fault", pathlib.Path(__file__).with_name("inject-main-fault.py"))
fault = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fault)


class Backend:
    def __init__(self, bad=None):
        self.calls = []
        self.bad = bad
        self.signalled = False

    def run(self, args):
        self.calls.append(args)
        if args[0] == "dpkg-query":
            return b"255.4-1ubuntu8.18"
        if args == ["systemctl", "--help"]:
            return b"--kill-whom=WHOM"
        if args[:3] == ["sudo", "systemctl", "show"]:
            values = {"MainPID": "0" if self.signalled else "1234",
                      "ActiveState": "failed" if self.signalled else "active",
                      "SubState": "failed" if self.signalled else "running",
                      "Result": "signal" if self.signalled else "success",
                      "ExecMainCode": "2" if self.signalled else "0",
                      "ExecMainStatus": "9" if self.signalled else "0",
                      "Restart": "no", "KillMode": "process"}
            if self.bad == "no_pid" and not self.signalled:
                values["MainPID"] = "0"
            if self.bad == "still_alive" and self.signalled:
                values["MainPID"] = "1234"
            if self.bad == "not_failed" and self.signalled:
                values["ActiveState"] = "inactive"
            return ("\n".join(k + "=" + v for k, v in values.items()) + "\n").encode()
        if args == ["sudo", "kill", "-0", "1234"]:
            return b""
        if args[:3] == ["sudo", "systemctl", "kill"]:
            assert args[3:] == ["--kill-whom=main", "--signal=SIGKILL", "k3s.service"]
            if self.bad == "kill_error":
                raise subprocess.CalledProcessError(1, args)
            self.signalled = True
            return b""
        if args == ["sudo", "journalctl", "--sync"]:
            return b""
        if args[0] == "cat":
            return b"11111111-2222-3333-4444-555555555555\n"
        if args[:3] == ["sudo", "journalctl", "-u"]:
            return b"actual-fixture-journal\n"
        raise AssertionError(args)


class FaultTests(unittest.TestCase):
    def test_main_signal_and_real_failed_state_are_required(self):
        backend = Backend()
        identity, facts = fault.inject(backend.run, lambda _: None, lambda: False)
        self.assertEqual(len(identity.splitlines()), 2)
        self.assertTrue(facts["api_port_closed"])
        self.assertFalse(any("--kill-whom=all" in call for call in backend.calls))

    def test_missing_pid_blocks_signal(self):
        backend = Backend("no_pid")
        with self.assertRaises(AssertionError):
            fault.inject(backend.run, lambda _: None, lambda: False)
        self.assertFalse(backend.signalled)

    def test_signal_failure_is_not_swallowed(self):
        backend = Backend("kill_error")
        with self.assertRaises(subprocess.CalledProcessError):
            fault.inject(backend.run, lambda _: None, lambda: False)
        self.assertFalse(backend.signalled)

    def test_running_or_not_failed_service_rejects(self):
        for bad in ["still_alive", "not_failed"]:
            with self.assertRaises(AssertionError):
                fault.inject(Backend(bad).run, lambda _: None, lambda: False)

    def test_open_api_rejects_snapshot_input(self):
        with self.assertRaises(AssertionError):
            fault.inject(Backend().run, lambda _: None, lambda: True)


if __name__ == "__main__":
    unittest.main()
