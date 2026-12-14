"""Create a verified real failed k3s main process in the owned guest only."""
import hashlib
import json
import socket
import subprocess
import sys
import time

PROPERTIES = "MainPID,ActiveState,SubState,Result,ExecMainCode,ExecMainStatus,Restart,KillMode"


def command(args):
    return subprocess.run(args, check=True, stdout=subprocess.PIPE).stdout


def api_open():
    try:
        with socket.create_connection(("127.0.0.1", 6443), timeout=1):
            return True
    except ConnectionRefusedError:
        return False


def properties(run):
    raw = run(["sudo", "systemctl", "show", "k3s.service", "--property=" + PROPERTIES,
               "--no-pager"]).decode()
    result = {}
    for line in raw.splitlines():
        key, value = line.split("=", 1)
        assert key in PROPERTIES.split(",") and key not in result
        result[key] = value
    assert set(result) == set(PROPERTIES.split(","))
    return result


def inject(run=command, sleep=time.sleep, port_open=api_open):
    version = run(["dpkg-query", "-W", "-f=${Version}", "systemd"]).decode().strip()
    assert version == "255.4-1ubuntu8.18", "Pinned guest systemd package differs"
    help_text = run(["systemctl", "--help"]).decode()
    assert "--kill-whom=" in help_text, "Native main-process selector unavailable"
    before = properties(run)
    pid_text = before["MainPID"]
    assert pid_text.isdecimal() and int(pid_text) > 1, "No real positive k3s MainPID"
    assert before["ActiveState"] == "active" and before["SubState"] == "running"
    assert before["Restart"] == "no" and before["KillMode"] == "process"
    run(["sudo", "kill", "-0", pid_text])
    # A failed signal operation raises. Do not hide it or signal auxiliary groups.
    run(["sudo", "systemctl", "kill", "--kill-whom=main", "--signal=SIGKILL", "k3s.service"])
    sleep(3)
    after = properties(run)
    assert after["MainPID"] == "0", "k3s still has a main process"
    assert after["ActiveState"] == "failed" and after["SubState"] == "failed"
    assert after["Result"] == "signal" and after["ExecMainCode"] == "2"
    assert after["ExecMainStatus"] == "9", "k3s did not fail from the requested SIGKILL"
    assert after["Restart"] == "no" and after["KillMode"] == "process"
    assert not port_open(), "k3s API remains reachable after fault"
    run(["sudo", "journalctl", "--sync"])
    boot = run(["cat", "/proc/sys/kernel/random/boot_id"])
    journal = run(["sudo", "journalctl", "-u", "k3s", "-n80", "-o", "export", "--no-pager"])
    assert boot.endswith(b"\n") and len(boot.strip()) == 36 and journal
    identity = boot + hashlib.sha256(journal).hexdigest().encode() + b"  -\n"
    return identity, {"systemd_package": version, "before": before, "after": after,
                      "api_port_closed": True, "signal_command_exit": 0,
                      "scope": "Actual owned guest main-process fault; no recovery yet"}


if __name__ == "__main__":
    identity, facts = inject()
    print(json.dumps(facts, sort_keys=True), file=sys.stderr)
    sys.stdout.buffer.write(identity)
