from dataclasses import dataclass

@dataclass
class Settings:
    provider: str = "openrouter"
    model: str = "nvidia/nemotron-3-ultra-550b-a55b:free"
    sessions_dir: str = "./sessions"
    max_steps: int = 10          # max model<->tool round trips per user message
    system_prompt: str = "You are a helpful assistant with access to a terminal."