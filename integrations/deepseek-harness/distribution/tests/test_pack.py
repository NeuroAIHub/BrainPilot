"""Offline release envelope tests. No host, browser, network or global configuration."""
import importlib.util
from pathlib import Path
import tempfile
import shutil
import unittest
import zipfile
import os

spec = importlib.util.spec_from_file_location('bundle', Path(__file__).resolve().parents[1]/'pack.py')
bundle = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bundle)

class Envelope(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.work = Path(self.tmp.name)

    def fixture(self):
        path = os.environ.get('LAB_T1_FIXTURE')
        if not path:
            self.skipTest('Set LAB_T1_FIXTURE to a verified T1 distribution folder')
        return Path(path)

    def test_incorrect_input_never_creates_archive(self):
        out = self.work/'not-created.zip'
        (self.work/bundle.ARCHIVE).write_bytes(b'not a plugin')
        with self.assertRaises(ValueError):
            bundle.build(self.work,out)
        self.assertFalse(out.exists())

    def test_symlink_is_not_regular_archive(self):
        target=self.work/'target'
        target.write_text('synthetic')
        (self.work/bundle.ARCHIVE).symlink_to(target)
        with self.assertRaises(ValueError):
            bundle.material(self.work)

    def test_repeatable_new_archive_and_no_overwrite(self):
        source = self.fixture()
        first,second = self.work/'first.zip',self.work/'second.zip'
        a = bundle.build(source,first)
        b = bundle.build(source,second)
        self.assertEqual(a,b)
        with self.assertRaises(FileExistsError):
            bundle.build(source,first)
        self.assertEqual(first.read_bytes(),second.read_bytes())
        with zipfile.ZipFile(first) as z:
            top = {name.split('/')[1] for name in z.namelist()}
            self.assertEqual(top,{'Start.html','INSTALL.md','SHA256SUMS','指南','示例数据',bundle.ARCHIVE})
            self.assertEqual(bundle.digest(z.read(bundle.ROOT+'/'+bundle.ARCHIVE)),bundle.PIN)
            self.assertEqual(len(z.read(bundle.ROOT+'/指南/包内文件.sha256').splitlines()),43)
            folder=self.work/'中文 空格'/'level two'
            z.extractall(folder)
            installed=folder/bundle.ROOT
            for path,sha in a['files'].items():
                self.assertEqual(bundle.digest((installed/path).read_bytes()),sha)

    def test_sample_drift_is_rejected_and_extra_files_ignored(self):
        source = self.fixture()
        tree=self.work/'local'
        tree.mkdir()
        shutil.copyfile(source/bundle.ARCHIVE,tree/bundle.ARCHIVE)
        samples = tree/'示例数据'
        samples.mkdir()
        for p in bundle.EXAMPLES:
            shutil.copyfile(source/'示例数据'/p,samples/p)
        (samples/'do-not-include.txt').write_text('private fixture')
        self.assertNotIn('示例数据/do-not-include.txt',bundle.material(tree))
        (samples/'synthetic-eeg.edf').write_text('changed')
        with self.assertRaises(ValueError):
            bundle.material(tree)
