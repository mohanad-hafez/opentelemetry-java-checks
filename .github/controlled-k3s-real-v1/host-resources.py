import errno
import fcntl
import json
import os
import platform
import stat
import sys

KVM_GET_API_VERSION = 0xAE00
KVM_CREATE_VM = 0xAE01


def probe_kvm():
    result = {"device": "/dev/kvm", "opened_read_write": False,
              "api_version": None, "empty_vm_created": False,
              "guest_executed": False, "status": "unsupported"}
    device_fd = None
    vm_fd = None
    try:
        device_stat = os.lstat("/dev/kvm")
        if not stat.S_ISCHR(device_stat.st_mode):
            result["status"] = "not_character_device"
            return result
        result["device_owner_uid"] = device_stat.st_uid
        result["device_owner_gid"] = device_stat.st_gid
        result["device_mode"] = stat.S_IMODE(device_stat.st_mode)
        result["probe_euid"] = os.geteuid()
        result["probe_egid"] = os.getegid()
        result["device_major"] = os.major(device_stat.st_rdev)
        result["device_minor"] = os.minor(device_stat.st_rdev)
        device_fd = os.open("/dev/kvm", os.O_RDWR | os.O_CLOEXEC | os.O_NOFOLLOW)
        opened_stat = os.fstat(device_fd)
        if not stat.S_ISCHR(opened_stat.st_mode) or opened_stat.st_rdev != device_stat.st_rdev:
            result["status"] = "device_identity_changed"
            return result
        result["opened_read_write"] = True
        result["api_version"] = fcntl.ioctl(device_fd, KVM_GET_API_VERSION, 0)
        if result["api_version"] != 12:
            result["status"] = "unexpected_api_version"
            return result
        vm_fd = fcntl.ioctl(device_fd, KVM_CREATE_VM, 0)
        if not isinstance(vm_fd, int) or vm_fd < 0:
            result["status"] = "invalid_vm_descriptor"
            return result
        result["empty_vm_created"] = True
        result["status"] = "passed"
        return result
    except OSError as error:
        result["errno"] = error.errno
        result["status"] = "missing_device" if error.errno == errno.ENOENT else (
            "access_denied" if error.errno in (errno.EACCES, errno.EPERM) else "ioctl_or_device_error")
        return result
    finally:
        if vm_fd is not None and isinstance(vm_fd, int) and vm_fd >= 0:
            os.close(vm_fd)
        if device_fd is not None:
            os.close(device_fd)


def collect_resources():
    os_release = {}
    with open("/etc/os-release", encoding="utf-8") as file:
        for line in file:
            key, sep, value = line.strip().partition("=")
            if sep and key in ("ID", "VERSION_ID"):
                os_release[key] = value.strip('"')
    with open("/proc/cpuinfo", encoding="utf-8") as file:
        flags = set()
        for line in file:
            key, sep, value = line.partition(":")
            if sep and key.strip() == "flags":
                flags.update(value.split())
    memory_kib = None
    with open("/proc/meminfo", encoding="utf-8") as file:
        for line in file:
            if line.startswith("MemTotal:"):
                memory_kib = int(line.split()[1])
    disk = os.statvfs("/tmp")
    target_disk = os.statvfs("/var/lib/controlled-k3s-private-v1")
    return {"os": os_release, "architecture": platform.machine(),
            "kernel_release": platform.release(), "logical_cpus": os.cpu_count(),
            "memory_total_kib": memory_kib, "tmp_free_bytes": disk.f_bavail * disk.f_frsize,
            "target_root": "/var/lib/controlled-k3s-private-v1",
            "target_free_bytes": target_disk.f_bavail * target_disk.f_frsize,
            "cpu_vmx": "vmx" in flags, "cpu_svm": "svm" in flags}


def main():
    report = {"scope": "Read-only runner resources and empty KVM handle capability",
              "resources": collect_resources(), "kvm": probe_kvm(),
              "model_calls": 0, "guest_booted": False, "services_started": False,
              "packages_installed": False, "network_probe": False}
    if len(sys.argv) != 2 or not sys.argv[1].endswith("/controlled-k3s-evidence/resources.json"):
        raise ValueError("Unexpected public resource path")
    with open(sys.argv[1], "x", encoding="utf-8") as file:
        json.dump(report, file, indent=2)
        file.write("\n")
    print(json.dumps(report))
    return 0 if report["kvm"]["status"] == "passed" else 1


if __name__ == "__main__":
    sys.exit(main())
