from dataclasses import dataclass
import os
from dotenv import load_dotenv

load_dotenv()

@dataclass
class Settings:
    provider: str = "google_genai"
    model: str = "gemini-3.5-flash-lite"
    sessions_dir: str = "./sessions"
    effort: str = "medium"  # Options: "low", "medium", "high"
    approval: str = "auto"
    api_key: str = os.getenv("GOOGLE_API_KEY") 
    
    
