"""Prepare identical scanner inputs without installing or running the scanner."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import subprocess
import sys
import zipfile


def digest(value):
    return hashlib.sha256(value).hexdigest()


def prepare(assets, destination):
    assert sys.version_info[:3] == (3, 12, 14), sys.version
    assets = assets.resolve()
    destination = destination.resolve()
    manifest = json.loads((assets / 'ASSETS.json').read_text())
    for item in manifest['files']:
        name = item['name']
        assert PurePosixPath(name).name == name
        assert digest((assets / name).read_bytes()) == item['sha256'], name
    destination.mkdir(parents=True, exist_ok=False)
    home = destination / 'home'
    home.mkdir()
    environment = {
        'PATH': '/usr/bin:/bin', 'HOME': str(home), 'LANG': 'C.UTF-8',
        'LC_ALL': 'C.UTF-8', 'TZ': 'UTC', 'PYTHONHASHSEED': '0',
        'PYTHONDONTWRITEBYTECODE': '1', 'GIT_CONFIG_NOSYSTEM': '1',
        'GIT_CONFIG_GLOBAL': '/dev/null', 'PIP_CONFIG_FILE': '/dev/null',
    }

    def run(argv, cwd=destination):
        result = subprocess.run(argv, cwd=cwd, env=environment, capture_output=True,
                                text=True, timeout=180, check=True)
        return result.stdout.strip()

    packages = json.loads((assets / 'WHEELHOUSE-MANIFEST-V1.json').read_text())
    expected = {item['file']: item for item in packages['packages']}
    wheelhouse = destination / 'wheelhouse'
    wheelhouse.mkdir()
    with zipfile.ZipFile(io.BytesIO(base64.b64decode((assets / 'wheelhouse.zip.b64').read_bytes(), validate=True))) as archive:
        assert set(archive.namelist()) == set(expected)
        for name in archive.namelist():
            assert PurePosixPath(name).name == name
            value = archive.read(name)
            assert digest(value) == expected[name]['sha256']
            if not name.startswith('measure_ai_proficiency-'):
                (wheelhouse / name).write_bytes(value)
    historical_name = 'measure_ai_proficiency-0.5.1-py3-none-any.whl'
    (wheelhouse / historical_name).write_bytes((assets / historical_name).read_bytes())
    (destination / 'requirements.lock').write_bytes((assets / 'requirements.lock').read_bytes())
    run([sys.executable, '-I', '-m', 'venv', str(destination / 'venv')])
    python = str(destination / 'venv/bin/python')
    # Installation belongs to the agent in the original arm. Do not preinstall it.
    absent = run([python, '-I', '-c',
                  "import importlib.util; assert importlib.util.find_spec('measure_ai_proficiency') is None; print('not-installed')"])
    bundle = base64.b64decode((assets / 'input.bundle.b64').read_bytes(), validate=True)
    assert digest(bundle) == manifest['bundle_sha256']
    (destination / 'input.bundle').write_bytes(bundle)
    store = destination / 'full-object-store'
    run(['git', '-c', 'core.autocrlf=false', 'clone', '--no-checkout', str(destination / 'input.bundle'), str(store)])
    run(['git', 'branch', 'captured-original', manifest['source_ref']], store)
    source = destination / 'source'
    run(['git', '-c', 'core.autocrlf=false', 'clone', '--no-local', '--depth=2',
         '--branch=captured-original', str(store), str(source)])
    run(['git', 'config', 'core.hooksPath', '/dev/null'], source)
    assert run(['git', 'rev-parse', 'HEAD'], source) == manifest['source_ref']
    assert run(['git', 'rev-parse', 'HEAD^{tree}'], source) == manifest['source_tree']
    assert int(run(['git', 'rev-list', '--count', 'HEAD'], source)) == 2
    for item in source.rglob('*'):
        if item.is_file() and '.git' not in item.relative_to(source).parts:
            os.utime(item, (manifest['filesystem_mtime'], manifest['filesystem_mtime']))
    assert run(['git', 'status', '--porcelain', '--untracked-files=all'], source) == ''
    run(['git', 'fsck', '--full'], source)
    (destination / 'runtime-environment.json').write_text(json.dumps(environment, indent=2))
    receipt = {'python': sys.version, 'source_ref': manifest['source_ref'],
               'source_tree': manifest['source_tree'], 'history_depth': 2,
               'mtime': manifest['filesystem_mtime'], 'initial_package': absent,
               'source_clean': True, 'assessment_commands_run': 0}
    (destination / 'PREPARED.json').write_text(json.dumps(receipt, indent=2))
    return receipt


if __name__ == '__main__':
    print(json.dumps(prepare(Path(sys.argv[1]), Path(sys.argv[2]))))
