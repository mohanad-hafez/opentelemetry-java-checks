import json
import hashlib
import os
import subprocess
from pathlib import Path


def git(*args):
    return subprocess.check_output(["git", "-c", "core.hooksPath=/controller/empty-hooks", "-c", "core.fsmonitor=false", *args])


def capture_baseline(filename):
    root = Path.cwd().resolve()
    if git("status", "--porcelain"):
        raise RuntimeError("The controlled input must be clean before the agent starts")
    config = root / git("rev-parse", "--git-path", "config").decode().strip()
    head = git("rev-parse", "HEAD").decode().strip()
    if git("rev-parse", "origin/main").decode().strip() != head:
        raise RuntimeError("The isolated base alias must match the controlled checkout")
    record = {"root": str(root), "head": head, "git_config": str(config), "git_config_sha256": hashlib.sha256(config.read_bytes()).hexdigest()}
    path = Path(filename)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(record))
    return record


def finalize(filename, short_name, output_directory):
    root = Path.cwd().resolve()
    baseline = json.loads(Path(filename).read_text())
    if baseline["root"] != str(root):
        raise RuntimeError("Baseline belongs to another workspace")
    config = Path(baseline["git_config"])
    if config.is_symlink() or hashlib.sha256(config.read_bytes()).hexdigest() != baseline["git_config_sha256"]:
        raise RuntimeError("Git configuration changed during the agent phase")
    base = baseline["head"]
    subprocess.run(["git", "merge-base", "--is-ancestor", base, "HEAD"], check=True)
    # Match the native exporter's recovery for an accidental local commit.
    git("reset", "--mixed", base)
    new_files = [os.fsdecode(p) for p in git("ls-files", "--others", "--exclude-standard", "-z").split(b"\0") if p]
    git("add", "--intent-to-add", ".")
    substantive = bool(git("diff", "--no-ext-diff", "--no-textconv", "--ignore-all-space", "--ignore-blank-lines"))
    if not substantive:
        git("reset", "--mixed")
        git("restore", "--worktree", "--", ".")
        # The recorded input was clean. These paths were created during cleanup.
        # Unlink a symlink itself; never follow the link to delete its target.
        for value in new_files:
            candidate = root / value
            candidate.parent.resolve().relative_to(root)
            if candidate.is_symlink() or candidate.is_file():
                candidate.unlink()
        print("No issues found.")
    output = Path(output_directory).resolve()
    output.mkdir(parents=True, exist_ok=True)
    environment = dict(os.environ, OUT_DIR=str(output), GIT_CONFIG_COUNT="2", GIT_CONFIG_KEY_0="core.hooksPath", GIT_CONFIG_VALUE_0="/controller/empty-hooks", GIT_CONFIG_KEY_1="core.fsmonitor", GIT_CONFIG_VALUE_1="false")
    exporter = os.environ.get("CONTROLLED_EXPORTER", ".github/scripts/module-cleanup/export-cleanup-patch.sh")
    subprocess.run(["bash", exporter, short_name], env=environment, check=True)
    patch = output / "cleanup.patch"
    noop = output / "cleanup.noop"
    if substantive:
        if not patch.is_file() or patch.stat().st_size == 0 or noop.exists():
            raise RuntimeError("Native exporter did not produce the expected patch")
    elif patch.exists() or not noop.is_file() or noop.read_text().strip() != short_name:
        raise RuntimeError("Native exporter did not produce the expected no-op marker")
    result = {"baseline_head": base, "substantive_changes": substantive, "result": "patch" if substantive else "noop", "exporter": ".github/scripts/module-cleanup/export-cleanup-patch.sh", "model_calls_in_controller": 0}
    (output / "post-controller-result.json").write_text(json.dumps(result, indent=2))
    return result


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["capture", "finalize"])
    parser.add_argument("--baseline", required=True)
    parser.add_argument("--short-name")
    parser.add_argument("--output", default="/tmp/gh-aw/agent")
    args = parser.parse_args()
    if args.mode == "capture":
        capture_baseline(args.baseline)
    else:
        if not args.short_name:
            parser.error("--short-name is required for finalize")
        print(json.dumps(finalize(args.baseline, args.short_name, args.output)))
