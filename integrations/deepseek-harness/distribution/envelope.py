"""Verify the npm payload and produce one reproducible, self-contained quick-start envelope."""
from __future__ import annotations

from hashlib import sha256
from pathlib import Path, PurePosixPath
import io
import json
import posixpath
import re
import sys
import tarfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PREFIX = 'BrainPilot Lab/'
MANUAL = (
    'LICENSE', 'NOTICE.md', 'README.md', 'README.zh-CN.md', 'docs/installation.md',
    'docs/real-datasets.md', 'docs/brainpilot-guide.md', 'docs/research-tasks.md',
    'brainpilot-assets/AGPL-3.0-only.txt', 'brainpilot-assets/README.md',
    'brainpilot-assets/build-public-atlas.cjs', 'brainpilot-assets/SHA256SUMS',
    'scripts/brainpilot-tasks/verify.mjs',
    *('design-demos/brainpilot/' + p + '.png' for p in ('atlas', 'sources', 'methods', 'handoff', 'tasks', 'tasks-review')),
)
SAMPLES = (
    'synthetic-calcium.csv', 'synthetic-eeg.edf', 'synthetic-fmri-4d.nii.gz',
    'synthetic-matrix-a.csv', 'synthetic-matrix-b.csv', 'synthetic-mri-3d.nii', 'synthetic-spikes.csv',
)


def check(ok, message):
    if not ok:
        raise ValueError(message)


def digest(blob):
    return sha256(blob).hexdigest()


def read(root, name):
    path = root / name
    check(path.is_file() and path.resolve() == root.resolve() / name, 'Expected regular file: ' + name)
    check(0 < path.stat().st_size <= 8_000_000, 'Unexpected file size: ' + name)
    return path.read_bytes()


def sums(files):
    return ''.join(f'{digest(blob)}  {name}\n' for name, blob in sorted(files.items())).encode()


def check_private(name, blob):
    # Empty path prefixes are literals in the upstream leakage test.
    # Require an account segment between slashes; do not join adjacent strings.
    # The pinned public skill catalogue documents a container mount and two web links.
    # Strip only those known literal prefixes in the byte-identical upstream asset.
    if name == 'brainpilot-assets/methods.json' and digest(blob) == 'c2dd85ee16b02213da3f0aa784f0450f8de08d4736fb559138fcd60eba69448b':
        for public in (b'templateflow:/home/fmriprep/', b'https://gtexportal.org/home/', b'https://www.ncbi.nlm.nih.gov/home/'):
            blob = blob.replace(public, b'')
    check(not re.search(rb"(?:/Users/|/home/)[^\x00-\x1f/'\"\x60]+/|/private/(?:tmp|var)/|-----BEGIN [A-Z ]*PRIVATE KEY-----",
                        blob), 'Private reference: ' + name)


def inventory(blob, pack):
    files = {}
    with tarfile.open(fileobj=io.BytesIO(blob), mode='r:gz') as package:
        for entry in package:
            name = entry.name.removeprefix('package/')
            parts = PurePosixPath(name).parts
            check(entry.isfile() and entry.name == 'package/' + name and name not in files and
                  not name.startswith('/') and '\\' not in name and not any(p.startswith('.') for p in parts)
                  and 'node_modules' not in parts and name not in ('package-lock.json', 'npm-shrinkwrap.json'),
                  'Invalid archive member: ' + name)
            check(name in MANUAL or name in ('package.json', 'cordis.patch.yml') or
                  name.startswith(('scripts/', 'lib/', 'skills/', 'docs/', 'src/dsh/locale/', 'brainpilot-assets/')),
                  'Unexpected archive material: ' + name)
            source = read(ROOT, name)
            check(len(source) == entry.size and package.extractfile(entry).read() == source, 'Archive mismatch: ' + name)
            if name.endswith(('.md', '.html', '.cjs', '.mjs', '.txt', '.js', '.json', '.ts', '.sh', '.yml')):
                check_private(name, source)
            files[name] = source
    check({f['path']: f['size'] for f in pack['files']} == {k: len(v) for k, v in files.items()},
          'npm pack manifest mismatch')
    check(all(n in files for n in ('lib/index.js', 'lib/client.js', 'lib/index.d.ts',
          'brainpilot-assets/atlas.html', 'brainpilot-assets/reader.json', 'brainpilot-assets/methods.json',
          'scripts/brainpilot-tasks/runner.mjs', *MANUAL)), 'Incomplete installation')
    return files


def build(out, filename, expected):
    pkg = json.loads(read(ROOT, 'package.json'))
    check(pkg['name'] == '@brainpilot/dsh-lab' and filename == 'brainpilot-dsh-lab-' + pkg['version'] + '.tgz',
          'Unexpected package identity')
    check(re.fullmatch(r'brainpilot-dsh-lab-[A-Za-z0-9.-]+\.tgz', filename), 'Invalid archive filename')
    archive = read(out, filename)
    check(digest(archive) == expected, 'Wrong SHA-256')
    packed = inventory(archive, json.loads(read(out, 'npm-pack.json')))
    page = read(out, 'Start.html')
    guide = read(out, 'INSTALL.md')
    for data in (page, guide):
        check(filename.encode() in data and expected.encode() in data and b'__LAB_' not in data,
              'Quick-start metadata mismatch')
        check(b'@brainpilot/dsh-lab' in data and b'@brainpilot/dsh-neuro-previewer' in data,
              'Both package names must be checked')
    examples = ROOT / 'distribution/examples'
    sample_files = {name: read(examples, name) for name in SAMPLES}
    check(sums(sample_files) == read(examples, 'SHA256SUMS'), 'Sample manifest mismatch')
    files = {'Start.html': page, 'INSTALL.md': guide, filename: archive,
             '指南/包内文件.sha256': sums(packed), '示例数据/先读我.txt': read(examples, '先读我.txt'),
             '示例数据/SHA256SUMS': sums(sample_files)}
    files.update({'指南/' + f: packed[f] for f in MANUAL})
    files.update({'示例数据/' + f: b for f, b in sample_files.items()})
    for name, blob in files.items():
        if name.endswith(('.html', '.md', '.txt', '.mjs', '.cjs')):
            check_private(name, blob)
        if name.endswith('.md'):
            for target in re.findall(r'\]\(([^)\s]+)\)', blob.decode()):
                if target.startswith(('https://', 'http://', '#')):
                    continue
                link = posixpath.normpath(posixpath.join(posixpath.dirname(name), target.split('#')[0]))
                check(link in files, 'Broken guide link: ' + link)
    files['SHA256SUMS'] = sums(files)
    dest = out / 'BrainPilot-Lab.zip'
    with zipfile.ZipFile(dest, 'x') as z:
        for name, blob in sorted(files.items()):
            item = zipfile.ZipInfo(PREFIX + name, (1980, 1, 1, 0, 0, 0))
            item.create_system = 3
            item.external_attr = 0o100644 << 16
            z.writestr(item, blob)
    with zipfile.ZipFile(dest) as z:
        check(not z.testzip() and len(z.namelist()) == len(files), 'Corrupt ZIP')
        check(all(z.read(PREFIX + n) == b for n, b in files.items()), 'ZIP readback mismatch')
    manifest = dict(package=pkg['name'], version=pkg['version'], filename=filename, sha256=expected,
                    zip=dest.name, zipSha256=digest(dest.read_bytes()), published=False,
                    contents={n: digest(b) for n, b in files.items()}, npm={n: digest(b) for n, b in packed.items()})
    with (out / 'manifest.json').open('x', encoding='utf-8') as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
        f.write('\n')


if __name__ == '__main__':
    build(Path(sys.argv[1]), sys.argv[2], sys.argv[3])
