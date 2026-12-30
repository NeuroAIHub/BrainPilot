"""Local-only checks for the source-to-archive boundary."""
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('envelope', Path(__file__).resolve().parents[1] / 'envelope.py')
envelope = importlib.util.module_from_spec(spec)
spec.loader.exec_module(envelope)

PACKAGE = json.loads((envelope.ROOT / 'package.json').read_bytes())
ARCHIVE = f"{PACKAGE['name'].removeprefix('@').replace('/', '-')}-{PACKAGE['version']}.tgz"


class Shipping(unittest.TestCase):
    def test_filename_does_not_allow_a_directory_or_an_older_identity(self):
        legacy = f"brainpilot-dsh-neuro-previewer-{PACKAGE['version']}.tgz"
        for filename in ['../' + ARCHIVE, legacy]:
            with self.assertRaisesRegex(ValueError, 'Unexpected package identity'):
                envelope.build(Path('.'), filename, 'unreachable')

    def test_no_false_positive_on_literals_and_real_paths_are_blocked(self):
        envelope.check_private('literal', b"['/Users/','/private/','/srv/']")
        for path in ['/Users/test account/', '/Users/示例/a', '/home/test/', '/private/tmp/test', '-----BEGIN PRIVATE KEY-----']:
            with self.assertRaisesRegex(ValueError, 'Private reference'):
                envelope.check_private('local', path.encode())

    def test_wrong_sha_never_builds_an_envelope(self):
        with tempfile.TemporaryDirectory() as name:
            out = Path(name)
            archive = ARCHIVE
            (out / archive).write_bytes(b'corrupt')
            with self.assertRaisesRegex(ValueError, 'Wrong SHA-256'):
                envelope.build(out, archive, '0' * 64)
            self.assertFalse((out / 'BrainPilot-Lab.zip').exists())

    def test_source_link_cannot_escape(self):
        with tempfile.TemporaryDirectory() as name:
            out = Path(name)
            (out / 'source').write_text('example')
            (out / 'linked').symlink_to(out / 'source')
            with self.assertRaisesRegex(ValueError, 'regular file'):
                envelope.read(out, 'linked')

    def test_public_reference_allowance_requires_the_exact_catalogue(self):
        name = 'brainpilot-assets/methods.json'
        catalog = envelope.read(envelope.ROOT, name)
        envelope.check_private(name, catalog)
        for other, data in [('moved.json', catalog), (name, catalog + b' '),
                            (name, b'templateflow:/home/fmriprep/.cache/templateflow')]:
            with self.assertRaisesRegex(ValueError, 'Private reference'):
                envelope.check_private(other, data)
