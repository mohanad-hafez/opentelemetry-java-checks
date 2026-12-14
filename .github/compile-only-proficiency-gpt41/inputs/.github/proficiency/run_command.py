"""Run an agent-selected native command in the common controlled environment."""
import json
from pathlib import Path
import subprocess
import sys
import time
import uuid


def execute(runtime, argv):
    runtime = runtime.resolve()
    assert (runtime / 'PREPARED.json').is_file()
    # The wrapper supplies environment and an audit log, not assessment answers.
    assert argv[0] in [str(runtime / 'venv/bin/python'), str(runtime / 'venv/bin/measure-ai-proficiency')]
    environment = json.loads((runtime / 'runtime-environment.json').read_text())
    identifier = str(time.time_ns()) + '-' + uuid.uuid4().hex
    directory = runtime / 'native-commands'
    directory.mkdir(exist_ok=True)
    record = {'argv': argv, 'cwd': str(runtime / 'source'), 'started_epoch': time.time(), 'status': 'started'}
    receipt = directory / (identifier + '.json')
    receipt.write_text(json.dumps(record, indent=2))
    with (directory / (identifier + '.stdout.txt')).open('w') as stdout, (directory / (identifier + '.stderr.txt')).open('w') as stderr:
        try:
            result = subprocess.run(argv, cwd=runtime / 'source', env=environment,
                                    stdout=stdout, stderr=stderr, timeout=300)
            record.update(status='completed', returncode=result.returncode)
        except subprocess.TimeoutExpired:
            record.update(status='timeout', finished_epoch=time.time())
            receipt.write_text(json.dumps(record, indent=2))
            raise
    record['finished_epoch'] = time.time()
    receipt.write_text(json.dumps(record, indent=2))
    print((directory / (identifier + '.stdout.txt')).read_text(), end='')
    print((directory / (identifier + '.stderr.txt')).read_text(), end='', file=sys.stderr)
    return result.returncode


if __name__ == '__main__':
    sys.exit(execute(Path(sys.argv[1]), sys.argv[2:]))
