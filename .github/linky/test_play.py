import json
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import Mock, call

from play import EDITS, publish


class PlayRelease(unittest.TestCase):
    def setUp(self):
        self.session = Mock()
        self.edit = EDITS + "/123"
        self.url = self.edit + "/tracks/beta"
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.notes = Path(directory.name)
        for locale in ("en-US", "cs-CZ"):
            (self.notes / locale).write_text(f"Notes {locale}\n")

    def release(self, *releases):
        track = {
            "track": "beta",
            "releases": [
                {"status": status, "versionCodes": [code]} for status, code in releases
            ],
        }
        self.session.request.return_value.json.side_effect = [{"id": "123"}, track]
        publish(self.session, "42", "26.12.2", self.notes)

    def test_eas_stages_only_an_open_testing_draft(self):
        config = Path(__file__).resolve().parents[2] / "apps/linky/eas.json"
        android = json.loads(config.read_text())["submit"]["play-release"]["android"]
        self.assertEqual(android["track"], "beta")
        self.assertEqual(android["releaseStatus"], "draft")

    def test_rejects_production_even_if_the_version_matches(self):
        track = {
            "track": "production",
            "releases": [{"status": "draft", "versionCodes": ["42"]}],
        }
        self.session.request.return_value.json.side_effect = [{"id": "123"}, track]
        with self.assertRaisesRegex(ValueError, "Unexpected Google Play track"):
            publish(self.session, "42", "26.12.2", self.notes)
        self.assertEqual(self.session.request.call_count, 2)

    def test_completion(self):
        self.release(("completed", "40"), ("draft", "42"))
        release = {
            "name": "26.12.2",
            "status": "completed",
            "versionCodes": ["42"],
            "releaseNotes": [
                {"language": "en-US", "text": "Notes en-US"},
                {"language": "cs-CZ", "text": "Notes cs-CZ"},
            ],
        }
        track = {"track": "beta", "releases": [release]}
        self.assertEqual(
            self.session.request.call_args_list[-2:],
            [
                call("PUT", self.url, timeout=60, json=track),
                call("POST", self.edit + ":commit", timeout=60),
            ],
        )

    def test_retry(self):
        self.release(("completed", "42"))
        self.session.request.assert_called_with("DELETE", self.edit, timeout=60)

    def test_wrong_draft_or_concurrent_rollout(self):
        for releases in [
            [],
            [("draft", "41")],
            [("draft", "42"), ("inProgress", "41")],
            [("draft", "42"), ("completed", "43")],
        ]:
            with self.subTest(releases=releases), self.assertRaises(ValueError):
                self.release(*releases)
        for request in self.session.request.call_args_list:
            self.assertIn(request.args[0], ("POST", "GET"))
            self.assertNotIn(":commit", request.args[1])
