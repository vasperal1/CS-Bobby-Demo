"""Artifact layout smoke test, not a live Windows execution test."""

import os
from pathlib import PurePosixPath
import unittest
from zipfile import ZipFile


RELEASE = os.environ.get("BOBBY_TEST_BATCH_RELEASE_ZIP")


@unittest.skipUnless(RELEASE, "set BOBBY_TEST_BATCH_RELEASE_ZIP to inspect a packaged ZIP")
class BatchReleaseTests(unittest.TestCase):
    def test_source_only_windows_artifact_structure(self):
        with ZipFile(RELEASE) as archive:
            self.assertIsNone(archive.testzip())
            names = archive.namelist()
            self.assertEqual(len(names), len(set(names)))
            root = "Bobby-Scout-Beta"
            for name in names:
                item = PurePosixPath(name)
                self.assertTrue(not item.is_absolute() and item.parts[0] == root)
                self.assertNotIn("..", item.parts)
                self.assertFalse("\\" in name or "__pycache__" in item.parts)
                self.assertFalse(item.suffix.lower() in {
                    ".dem", ".zst", ".sqlite", ".sqlite3", ".db", ".pyc", ".pem", ".env",
                })
            for expected in (
                "START-HERE.md", "Start-Bobby.cmd", "requirements-beta.txt",
                "src/bobby/scout_server.py", "src/bobby/scout_extract.py",
                "web/index.html", "web/app.js", "web/viewer.js", "web/library.js",
            ):
                self.assertIn(f"{root}/{expected}", names)
            launcher = archive.read(f"{root}/Start-Bobby.cmd")
            self.assertIn(b"py -3.12", launcher)
            self.assertIn(b"127.0.0.1", launcher)
            self.assertIn(b"-m bobby.scout_server", launcher)
            self.assertIn(b"requirements-beta.txt", launcher)
            self.assertIn(b"\r\n", launcher, "Windows launcher must preserve CRLF")
