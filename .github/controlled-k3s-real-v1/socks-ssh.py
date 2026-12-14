"""Fixed tailnet SSH transport. No direct-host fallback."""
import ipaddress
import os
import select
import socket
import struct
import sys
import hashlib
import json


def recv_exact(stream, count):
    result = b""
    while len(result) < count:
        chunk = stream.recv(count - len(result))
        if not chunk:
            raise RuntimeError("Incomplete SOCKS reply")
        result += chunk
    return result


def open_stream(target, port, timeout=30):
    address = ipaddress.ip_address(target)
    if address != ipaddress.ip_address("100.64.0.1") or port != "22":
        raise ValueError("Only owned guest SSH is allowed")
    stream = socket.create_connection(("127.0.0.1", 1055), timeout=timeout)
    stream.sendall(b"\x05\x01\x00")
    if recv_exact(stream, 2) != b"\x05\x00":
        raise RuntimeError("SOCKS authentication negotiation failed")
    stream.sendall(b"\x05\x01\x00\x01" + address.packed + struct.pack("!H", 22))
    response = recv_exact(stream, 4)
    if len(response) != 4 or response[:2] != b"\x05\x00":
        raise RuntimeError("Owned tailnet SSH refused")
    if response[3] == 1:
        remaining = 6
    elif response[3] == 4:
        remaining = 18
    else:
        raise RuntimeError("Unexpected SOCKS address")
    while remaining:
        data = stream.recv(remaining)
        if not data:
            raise RuntimeError("Incomplete SOCKS reply")
        remaining -= len(data)
    return stream


def probe():
    # Read the owned SSH banner through the SAME encrypted userspace tailnet.
    # No SSH key, credentials, authentication packet or remote command is sent.
    with open_stream("100.64.0.1", "22", timeout=5) as stream:
        banner = b""
        while not banner.endswith(b"\n") and len(banner) < 256:
            byte = stream.recv(1)
            if not byte:
                raise RuntimeError("Owned SSH banner incomplete")
            banner += byte
        if not banner.startswith(b"SSH-2.0-") or not banner.endswith(b"\n"):
            raise RuntimeError("Owned SSH protocol banner not ready")
    return {"target": "100.64.0.1", "port": 22,
            "socks5": "127.0.0.1:1055", "SSH_protocol": "2.0",
            "banner_sha256": hashlib.sha256(banner).hexdigest(),
            "authentication_sent": False, "remote_command_sent": False}


def connect(target, port):
    stream = open_stream(target, port)
    stream.settimeout(None)
    input_open = True
    while True:
        ready, _, _ = select.select([stream, sys.stdin.buffer] if input_open else [stream], [], [])
        for source in ready:
            if source is stream:
                data = stream.recv(65536)
                if not data:
                    return
                sys.stdout.buffer.write(data)
                sys.stdout.buffer.flush()
            else:
                data = os.read(sys.stdin.fileno(), 65536)
                if not data:
                    stream.shutdown(socket.SHUT_WR)
                    input_open = False
                    continue
                stream.sendall(data)


if __name__ == "__main__":
    if sys.argv[1:] == ["--probe"]:
        print(json.dumps(probe(), sort_keys=True))
    else:
        connect(sys.argv[1], sys.argv[2])
