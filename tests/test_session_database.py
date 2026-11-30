import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from unittest.mock import patch
from uuid import uuid4

from myhernes.config import ConfigManager, Settings
from myhernes.core import session_store
from myhernes.core.session import load_session


class SessionDatabaseTests(TestCase):
    def test_json_migration_restart_and_deletion(self):
        directory = Path(self.enterContext(TemporaryDirectory()))
        self.enterContext(patch.object(Settings, "sessions_dir", str(directory)))
        identifier = str(uuid4())
        original = directory / f"{identifier}.json"
        original.write_text(json.dumps({"id": identifier, "name": "Imported", "messages": []}), encoding="utf8")
        saved = load_session(identifier)
        self.assertEqual(saved.name, "Imported")
        saved.rename_session("In SQLite")
        saved.save_session()
        self.assertEqual(load_session(identifier).name, "In SQLite")
        self.assertEqual(json.loads(original.read_text())["name"], "Imported")
        self.assertTrue(session_store.delete(directory, identifier))
        self.assertIsNone(load_session(identifier))
        self.assertFalse(original.exists())

    def test_config_migration_preserves_the_entire_previous_document(self):
        directory = Path(self.enterContext(TemporaryDirectory()))
        manager = ConfigManager(directory)
        old = {"agents": {"agent": []}, "connections": {"codex": {"active": "fixture"}}, "custom": 123}
        (directory / "config.json").write_text(json.dumps(old), encoding="utf8")
        self.assertEqual(manager.get("custom"), 123)
        self.assertEqual(manager.config_file.name, "myhernes.config.json")
        self.assertEqual(json.loads(manager.config_file.read_text()), old)
