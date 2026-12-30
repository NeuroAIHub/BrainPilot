#!/usr/bin/env python3
"""Reproduce the local T1 quick-start ZIP from approved files. No installer or network access."""
from __future__ import annotations

import argparse
import hashlib
import io
import json
from pathlib import Path
import posixpath
import re
import stat
import tarfile
import zipfile

ROOT = 'BrainPilot Lab'
ARCHIVE = 'brainpilot-dsh-neuro-previewer-0.2.0-alpha.5.tgz'
PIN = '940cca49343bd127d81562aef7d8baaf5b8c10beb3541d555729689d201fd360'
BASE = Path(__file__).resolve().parent.parent
MANUAL = ('LICENSE', 'NOTICE.md', 'docs/real-datasets.md', 'docs/brainpilot-guide.md', 'docs/research-tasks.md',
          'brainpilot-assets/AGPL-3.0-only.txt', 'brainpilot-assets/README.md', 'brainpilot-assets/build-public-atlas.cjs',
          'brainpilot-assets/SHA256SUMS', 'scripts/brainpilot-tasks/verify.mjs',
          *('design-demos/brainpilot/'+p+'.png' for p in ('atlas','sources','methods','handoff','tasks','tasks-review')))
UPDATED = ('README.md','README.zh-CN.md','docs/installation.md')
EXAMPLES = ('先读我.txt', 'SHA256SUMS', 'synthetic-calcium.csv','synthetic-eeg.edf','synthetic-fmri-4d.nii.gz',
            'synthetic-matrix-a.csv','synthetic-matrix-b.csv','synthetic-mri-3d.nii','synthetic-spikes.csv')

def require(ok: bool, reason: str):
    if not ok:
        raise ValueError(reason)

def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()

def regular(root: Path, name: str) -> bytes:
    require(not root.is_symlink(), 'Symlinked source')
    p = root / name
    require(p.resolve()==root.resolve()/name and stat.S_ISREG(p.lstat().st_mode), 'Not a regular source: '+name)
    require(0 < p.stat().st_size <= 8_000_000, 'Unexpected size: '+name)
    return p.read_bytes()

def sums(items: dict[str,bytes]) -> bytes:
    return ''.join(f'{digest(items[path])}  {path}\n' for path in sorted(items)).encode()

def material(t1: Path) -> dict[str,bytes]:
    tgz = regular(t1, ARCHIVE)
    require(digest(tgz)==PIN, 'Wrong T1 archive')
    with tarfile.open(fileobj=io.BytesIO(tgz),mode='r:gz') as pack:
        rows={f.name[len('package/'):]:pack.extractfile(f).read() for f in pack if f.isfile()}
    require(len(rows)==43, 'Unexpected inner inventory')
    content={'Start.html':regular(BASE,'distribution/quickstart/Start.html'),
             'INSTALL.md':regular(BASE,'distribution/INSTALL.md'),ARCHIVE:tgz,
             '指南/包内文件.sha256':sums(rows)}
    require(PIN.encode() in content['INSTALL.md'], 'Installer guide digest missing')
    require(ARCHIVE.encode() in content['Start.html'], 'Start page must refer to the pinned file')
    for name in MANUAL:
        content['指南/'+name]=rows[name]
    for name in UPDATED:
        content['指南/'+name]=regular(BASE / 'distribution/v4-docs',name)
    for name in EXAMPLES:
        path='示例数据/'+name
        content[path]=regular(t1,path)
    require(digest(content['示例数据/SHA256SUMS'])==SAMPLE_PIN,'Unexpected sample manifest')
    for line in content['示例数据/SHA256SUMS'].decode().splitlines():
        expected,key=line.split('  ',1)
        require(digest(content['示例数据/'+key])==expected, 'Wrong synthetic example')
    require(digest(content['示例数据/先读我.txt'])==NOTES_PIN, 'Unexpected example guide')
    for path,data in content.items():
        if not path.endswith(('.md','.txt','.html','.mjs','.cjs')):
            continue
        text=data.decode()
        require(not re.search(r'/Users/[\w. -]+/|/private/(?:tmp|var)/|/home/[^ /]+/|https?://[^/\s]+:[^@/\s]+@|-----BEGIN [A-Z ]*PRIVATE KEY-----',text), 'Local or private text in '+path)
        if path.endswith('.md'):
            for link in re.findall(r'\]\(([^)\s]+)\)',text):
                if link.startswith(('https://','http://','#')):
                    continue
                rel=posixpath.normpath(posixpath.join(posixpath.dirname(path),link))
                require(rel in content, 'Broken local link: '+path+' -> '+rel)
    content['SHA256SUMS']=sums(content)
    return content

def build(t1: Path, output: Path) -> dict:
    files=material(t1)
    with zipfile.ZipFile(output,'x',compression=zipfile.ZIP_STORED) as z:
        for path,data in sorted(files.items()):
            entry=zipfile.ZipInfo(ROOT+'/'+path,(2026,12,30,0,0,0))
            entry.create_system=3
            entry.external_attr=0o100644 << 16
            z.writestr(entry,data)
    with zipfile.ZipFile(output) as z:
        require(z.testzip() is None and len(z.namelist())==len(files),'Corrupt ZIP')
        for path,data in files.items():
            require(z.read(ROOT+'/'+path)==data,'Byte mismatch: '+path)
    return {'folder':ROOT,'sha256':digest(output.read_bytes()),'size':output.stat().st_size,
            'files':{k:digest(v) for k,v in sorted(files.items())},'published':False}

SAMPLE_PIN = '7cc50e3b206554f04847ff8d5bb3334b3bb6d21acc03276d2ebf9e0908b682d0'
NOTES_PIN = '6fe2741ece708338fbc99bf10cf8cb8db23e52d964f206d9655e44b277e1bbd9'

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('t1', type=Path, help='Approved extracted local T1 release folder')
    parser.add_argument('output', type=Path, help='New ZIP path; must not exist')
    args=parser.parse_args()
    print(json.dumps(build(args.t1,args.output),ensure_ascii=False,indent=2))
