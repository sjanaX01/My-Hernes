"""Launch the saved default agent in the terminal."""
from main import agent_from_profile, read_agent_profile, read_agent_registry

if __name__ == "__main__":
    registry = read_agent_registry()
    agent_from_profile(read_agent_profile(registry["default_agent_id"])).run()
