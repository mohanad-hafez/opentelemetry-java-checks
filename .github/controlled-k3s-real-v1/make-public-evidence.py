"""Publish only the fixed sanitized evidence set. Never chmod private state."""
import hashlib
import json
import os
import pathlib
import stat
import sys

NAMES = ["PUBLIC-READABILITY.json", "CONTROL-ADDRESS.json", "resources.json", "PHASE-RESULT.json", "host-package-versions.tsv", "qemu-version.txt",
         "snapshot-save.json", "snapshot-restore.json", "failed-input-identity.txt", "PROOF.json", "REDACTION.json"]
NAMES += [arm + "/" + name for arm in ["first", "second"]
          for name in ["recovery.txt", "ROUTE.json", "SANDBOX.json", "AUTH-NEGATIVE.json", "CLIENT-PHASE.json", "client-daemon.log", "client-login.log", "client-ip.log", "client-negative-key.log", "ROUTE-PREFLIGHT.json", "client-route-probes.log"]]
NAMES += ["sanitized-" + name for name in ["qemu-private.log", "awf-private-first.log", "awf-private-second.log",
          "headscale-private.log", "headscale-config-private.log", "bootstrap-private.log", "apt-private.log",
          "apt-resolution-private.log", "resources-private.log", "serial-private.log", "fault-private.log"]]


def run(mode, folder, uid, gid):
    root = pathlib.Path(folder)
    assert root.name == "controlled-k3s-evidence" and root.is_absolute()
    assert root.is_dir() and not root.is_symlink()
    assert uid >= 1000 and gid >= 1000
    receipt = root / "EVIDENCE-READABILITY.json"
    if mode == "verify":
        assert os.geteuid() == uid, "Readback must use actual upload identity"
        data = json.loads(receipt.read_text())
        for row in data["files"]:
            assert row["name"] in NAMES
            value = (root / row["name"]).read_bytes()
            assert len(value) == row["bytes"]
            assert hashlib.sha256(value).hexdigest() == row["sha256"]
        print("Actual upload user verified every whitelisted public evidence byte")
        return
    assert mode == "publish" and os.geteuid() == 0
    rows = []
    for name in NAMES:
        p = root / name
        if not p.exists():
            continue
        for parent in p.parents:
            if parent == root:
                break
            assert not parent.is_symlink() and parent.is_dir()
        st = p.lstat()
        assert stat.S_ISREG(st.st_mode) and not p.is_symlink() and st.st_nlink == 1
        assert st.st_size <= 20 * 1024 * 1024
        value = p.read_bytes()
        os.chown(p, uid, gid)
        os.chmod(p, 0o644)
        for parent in p.parents:
            if parent == root:
                break
            os.chown(parent, uid, gid)
            os.chmod(parent, 0o755)
        rows.append({"name": name, "bytes": len(value), "sha256": hashlib.sha256(value).hexdigest(),
                     "uid": uid, "gid": gid, "mode": "0644"})
    assert any(x["name"] == "PHASE-RESULT.json" for x in rows)
    with receipt.open("x", encoding="utf-8") as file:
        json.dump({"public_whitelist_only": True, "files": rows}, file, indent=2)
    os.chown(receipt, uid, gid)
    os.chmod(receipt, 0o644)
    os.chown(root, uid, gid)
    os.chmod(root, 0o755)


if __name__ == "__main__":
    run(sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]))
