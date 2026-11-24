from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import Mock, patch
from uuid import UUID

from myhernes.tools import artifacts
from myhernes.tools.utils.context import ToolContext, tool_context
from myhernes.tools.utils.registry import registry, safe_default_registry


class ArtifactToolTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(TemporaryDirectory())
        self.root = Path(directory) / "tool data with spaces"
        self.enterContext(patch.dict(os.environ, {"MYHERNES_TOOL_DATA_DIR": str(self.root)}))

    def _call(self, filename, content):
        return registry.execute({
            "name": "create_artifact",
            "id": "artifact-test",
            "args": {"filename": filename, "content": content},
        })

    def _create(self, filename, content):
        with tool_context(ToolContext("test agent", "test session", Mock(), "low")):
            result = self._call(filename, content)
        self.assertEqual(result.status, "success")
        return json.loads(result.content)

    def test_creates_a_downloadable_utf8_file_and_keeps_it_out_of_default_tools(self):
        self.assertNotIn("create_artifact", {tool.name for tool in safe_default_registry().all()})
        result = self._create("Meeting notes.md", "# Café notes\n")
        artifact_id = result["id"]
        self.assertRegex(artifact_id, r"^[0-9a-f]{32}$")
        self.assertEqual(result["filename"], "Meeting notes.md")
        self.assertEqual(result["download_path"], f"/api/workspace/v1/artifacts/{artifact_id}")

        saved = artifacts.read_artifact(artifact_id)
        self.assertIsNotNone(saved)
        self.assertEqual(saved.filename, "Meeting notes.md")
        self.assertEqual(saved.content, "# Café notes\n".encode("utf-8"))
        self.assertEqual(artifacts.read_artifact(artifact_id), saved)

    def test_rejects_bad_names_large_utf8_payloads_and_missing_context(self):
        self.assertEqual(self._call("example.txt", "test").status, "error")
        with tool_context(ToolContext("test agent", "test session", Mock(), "low")):
            for filename in ("../test.md", "folder\\test.md", "C:test.md", "script.ps1", "CON.txt", "report\r\n.md"):
                with self.subTest(filename=filename):
                    self.assertEqual(self._call(filename, "example").status, "error")
            self.assertEqual(self._call("example.txt", "é" * artifacts.MAX_ARTIFACT_BYTES).status, "error")
        self.assertFalse(self.root.exists())

    def test_missing_and_malformed_ids_do_not_create_storage(self):
        for artifact_id in ("../artifacts.sqlite3", "A" * 32, "a" * 31, "a" * 32, ""):
            with self.subTest(artifact_id=artifact_id):
                self.assertIsNone(artifacts.read_artifact(artifact_id))
        self.assertFalse(self.root.exists())

    def test_concurrent_calls_with_the_same_filename_create_distinct_artifacts(self):
        strings = [f"item {index}" for index in range(12)]
        with ThreadPoolExecutor(max_workers=6) as workers:
            results = list(workers.map(lambda item: self._create("items.txt", item), strings))
        ids = [result["id"] for result in results]
        self.assertEqual(len(set(ids)), len(strings))
        self.assertEqual(
            [artifacts.read_artifact(artifact_id).content for artifact_id in ids],
            [item.encode("utf-8") for item in strings],
        )

    def test_id_collision_cannot_replace_a_published_artifact(self):
        original_id, other_id = UUID(int=1), UUID(int=2)
        with patch.object(artifacts, "uuid4", side_effect=[original_id, original_id, other_id]):
            first = self._create("first.txt", "original content")
            second = self._create("second.txt", "other content")
        self.assertEqual(first["id"], original_id.hex)
        self.assertEqual(second["id"], other_id.hex)
        self.assertEqual(artifacts.read_artifact(first["id"]).content, b"original content")
        self.assertEqual(artifacts.read_artifact(second["id"]).content, b"other content")


if __name__ == "__main__":
    unittest.main()
