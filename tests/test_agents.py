import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import main
from myhernes.core.agent import AIAgent
from myhernes.providers.base import ChatProvider


class LocalProvider(ChatProvider):
    id = "local_test"

    def get_model(self):
        raise AssertionError("Persistence must not call the model")


class AgentPersistenceTests(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name) / "agent.json"
        factory = patch("main.get_provider", side_effect=lambda provider, model: LocalProvider(model))
        factory.start()
        self.addCleanup(factory.stop)

    def test_appends_and_rebuilds_agents_with_their_own_tools(self):
        first = main.create_agent(
            name="Researcher", title="Research", provider="local_test", model="model-a",
            tools=["web_search_tool"], system_prompt="Find sources.",
            description="Research assistant", reasoning_effort="high", path=self.path,
        )
        main.create_agent(
            name="Writer", provider="local_test", model="model-b", tools=[],
            system_prompt="Write clearly.", description="Writing assistant", path=self.path,
        )
        saved = json.loads(self.path.read_text(encoding="utf-8"))
        self.assertEqual([item["name"] for item in saved["agent"]], ["Researcher", "Writer"])
        self.assertEqual(saved["agent"][0]["provider"], "local_test")
        self.assertEqual(saved["agent"][0]["tools"], ["web_search_tool"])
        agents = main.load_agents(path=self.path)
        self.assertIsInstance(first, AIAgent)
        self.assertEqual([agent.name for agent in agents], ["Researcher", "Writer"])
        self.assertIsNot(first, agents[0])
        self.assertEqual(agents[0].provider.model_id, "model-a")
        self.assertEqual(agents[1].provider.model_id, "model-b")
        self.assertEqual(agents[0].system_prompt, "Find sources.")
        self.assertEqual(agents[0].description, "Research assistant")
        self.assertEqual(agents[0].title, "Research")
        self.assertEqual(first.id, agents[0].id)
        self.assertNotEqual(agents[0].id, agents[1].id)
        self.assertEqual(agents[0].reasoning_effort, "high")
        self.assertEqual([tool.name for tool in agents[0].tools.all()], ["web_search_tool"])
        self.assertEqual(agents[1].tools.all(), [])

    def test_missing_file_loads_no_agents(self):
        self.assertEqual(main.load_agents(path=self.path), [])
        self.assertFalse(self.path.exists())

    def test_registry_seeds_once_preserves_old_profiles_and_saves_default(self):
        legacy = {"id": "myhernes-default", "name": "Existing agent", "provider": "local_test",
                  "model": "old-model", "tools": []}
        self.path.write_text(json.dumps({"agent": [legacy], "custom": "kept"}), encoding="utf-8")
        with patch("main.get_provider", side_effect=AssertionError("Registry must load without providers")):
            initialized = main.read_agent_registry(path=self.path)
            built_in = initialized["built_in_agent_id"]
            self.assertNotEqual(built_in, legacy["id"])
            self.assertEqual(initialized["default_agent_id"], built_in)
            self.assertEqual(initialized["agent"][0], legacy)
            self.assertEqual(initialized["custom"], "kept")
            self.assertEqual(main.read_agent_registry(path=self.path), initialized)

            self.assertEqual(main.set_default_agent(legacy["id"], path=self.path), legacy["id"])
            selected = main.read_agent_registry(path=self.path)
            self.assertEqual(selected["default_agent_id"], legacy["id"])
            self.assertEqual(selected["built_in_agent_id"], built_in)
            self.assertEqual(selected["agent"], initialized["agent"])
            with self.assertRaises(KeyError):
                main.set_default_agent("missing", path=self.path)
            self.assertEqual(main.read_agent_registry(path=self.path), selected)

    def test_bad_storage_is_not_overwritten(self):
        for content in ('{bad json', '{"agent": {}}', '[]'):
            with self.subTest(content=content):
                self.path.write_text(content, encoding="utf-8")
                with self.assertRaises(ValueError):
                    main.create_agent(name="New", tools=[], path=self.path)
                self.assertEqual(self.path.read_text(encoding="utf-8"), content)

    def test_unknown_tool_is_rejected_before_saving(self):
        with self.assertRaisesRegex(ValueError, "unknown_tool"):
            main.create_agent(name="Broken", tools=["unknown_tool"], path=self.path)
        self.assertFalse(self.path.exists())


if __name__ == "__main__":
    unittest.main()
