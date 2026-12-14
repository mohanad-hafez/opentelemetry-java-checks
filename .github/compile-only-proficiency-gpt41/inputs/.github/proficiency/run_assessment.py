"""Ordinary code execution of the source installation and two scanner commands."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import time


def assess(runtime):
    runtime = runtime.resolve()
    assert (runtime / 'PREPARED.json').is_file()
    assert not (runtime / 'ASSESSMENT.json').exists(), 'Do not overwrite a prior attempt'
    env = json.loads((runtime / 'runtime-environment.json').read_text())
    python = str(runtime / 'venv/bin/python')
    scanner = str(runtime / 'venv/bin/measure-ai-proficiency')
    commands = [
        [python, '-I', '-m', 'pip', '--isolated', 'install', '--no-index',
         '--find-links', str(runtime / 'wheelhouse'), '--require-hashes',
         '--no-cache-dir', '--disable-pip-version-check', '-r', str(runtime / 'requirements.lock')],
        [python, '-I', '-m', 'pip', '--isolated', 'check'],
        [scanner, '--format', 'json', '--output', 'proficiency-report.json'],
        [scanner, '--format', 'markdown', '--output', 'proficiency-report.md'],
    ]
    receipt = {'commands': [], 'complete': False, 'delivery_uncertain': False}
    receipt_path = runtime / 'ASSESSMENT.json'
    receipt_path.write_text(json.dumps(receipt, indent=2))
    for index, command in enumerate(commands):
        row = {'argv': command, 'started_epoch': time.time(), 'status': 'started'}
        receipt['commands'].append(row)
        receipt_path.write_text(json.dumps(receipt, indent=2))
        with (runtime / f'command-{index}.stdout.txt').open('w') as stdout, (runtime / f'command-{index}.stderr.txt').open('w') as stderr:
            try:
                result = subprocess.run(command, cwd=runtime / 'source', env=env,
                                        stdout=stdout, stderr=stderr, timeout=300)
                row.update(status='completed', returncode=result.returncode)
            except subprocess.TimeoutExpired:
                row.update(status='timeout')
                receipt_path.write_text(json.dumps(receipt, indent=2))
                raise
        row['finished_epoch'] = time.time()
        receipt_path.write_text(json.dumps(receipt, indent=2))
        assert result.returncode == 0, f'Command {index} failed: inspect retained logs'
    # Read the full reports, never a supplied expected answer.
    report_json = runtime / 'source/proficiency-report.json'
    json.loads(report_json.read_text())
    receipt['reports'] = [{
        'name': name, 'bytes': (runtime / 'source' / name).stat().st_size,
        'sha256': hashlib.sha256((runtime / 'source' / name).read_bytes()).hexdigest(),
    } for name in ['proficiency-report.json', 'proficiency-report.md']]
    receipt['complete'] = True
    receipt_path.write_text(json.dumps(receipt, indent=2))
    return receipt


if __name__ == '__main__':
    print(json.dumps(assess(Path(sys.argv[1]))))
