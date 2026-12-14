"""Unit tests for the read-only transport preflight. No real recovery claim."""
import importlib.util
import pathlib
import unittest
from unittest import mock

spec = importlib.util.spec_from_file_location("owned_socks", pathlib.Path(__file__).with_name("socks-ssh.py"))
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class BannerStream:
    def __init__(self, data):
        self.data = data
        self.sent = []
    def __enter__(self):
        return self
    def __exit__(self, *args):
        return False
    def recv(self, count):
        result, self.data = self.data[:count], self.data[count:]
        return result
    def sendall(self, data):
        self.sent.append(data)


class RouteProbe(unittest.TestCase):
    def test_banner_is_read_without_authentication_or_commands(self):
        stream = BannerStream(b"SSH-2.0-OpenSSH_fixture\r\n")
        with mock.patch.object(module, "open_stream", return_value=stream) as opened:
            result = module.probe()
        opened.assert_called_once_with("100.64.0.1", "22", timeout=5)
        self.assertEqual(stream.sent, [])
        self.assertFalse(result["authentication_sent"])
        self.assertFalse(result["remote_command_sent"])
        self.assertEqual(result["SSH_protocol"], "2.0")
    def test_incomplete_unknown_or_oversize_banner_is_rejected(self):
        for banner in [b"", b"SSH-1.5-unknown\n", b"HTTP/1.1 200 OK\n", b"SSH-2.0-" + b"x" * 256]:
            with mock.patch.object(module, "open_stream", return_value=BannerStream(banner)):
                with self.assertRaises(RuntimeError):
                    module.probe()
    def test_direct_or_different_target_is_rejected_before_socket_open(self):
        with mock.patch.object(module.socket, "create_connection") as connection:
            for target, port in [("10.0.2.15", "22"), ("127.0.0.1", "2222"), ("100.64.0.1", "6443")]:
                with self.assertRaises(ValueError):
                    module.open_stream(target, port)
        connection.assert_not_called()


if __name__ == "__main__":
    unittest.main()
