"""Run the code agent manually with `uv run python temp.py`."""

import argparse

from myhernes.core.agent import AIAgent
from myhernes.providers.registry import get_provider
from myhernes.tools.files import (
    EditFileTool,
    FindFilesTool,
    ListDirTool,
    ReadFileTool,
    SearchFilesTool,
    WriteFileTool,
)
from myhernes.tools.utils.registry import ToolRegistry


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--model", default="gemini-3.5-flash-lite", help="Gemini model ID (default: %(default)s)",
    )
    args = parser.parse_args()

    provider = get_provider(provider_id="google_genai", model_id=args.model)
    models = provider.get_available_models()
    context_window = next((model.context_window for model in models if model.id == args.model), None)
    tools = ToolRegistry([
        ReadFileTool(), ListDirTool(), SearchFilesTool(), FindFilesTool(),
        WriteFileTool(), EditFileTool(),
    ])
    agent = AIAgent(provider=provider, name="Test Agent", tools=tools, context_window=context_window)
    print(f"Agent workspace: {agent.workspace.root()}")
    agent.run()


if __name__ == "__main__":
    # main()
    provider = get_provider(provider_id="google_genai", model_id="gemini-3.5-flash-lite");
    print(provider.test_connection())