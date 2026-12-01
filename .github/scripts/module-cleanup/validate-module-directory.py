from pathlib import Path
import os


def validate_directory(value, workspace=None):
    root = Path(workspace or Path.cwd()).resolve(strict=True)
    target = Path(value) if value else None
    if target is not None and not target.is_absolute():
        target = root / target
    if target is None or not target.is_dir():
        raise ValueError("Module directory missing: " + value)
    resolved = target.resolve(strict=True)
    try:
        resolved.relative_to(root)
    except ValueError:
        raise ValueError("Module directory resolves outside workspace: " + value)
    return resolved


if __name__ == "__main__":
    value = os.environ["MODULE_DIR"]
    try:
        validate_directory(value)
    except ValueError as error:
        raise SystemExit(str(error))
    print("Cleaning up module: " + value)
