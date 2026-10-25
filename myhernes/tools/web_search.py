from typing import Any, Callable, Optional, Type
from pydantic import BaseModel, Field
from langchain_core.tools import BaseTool
from myhernes.tools.utils import registry
from myhernes.tools.utils.search_backend import DuckDuckGoBackend
from langchain_core.tools.base import ArgsSchema

import logging
log = logging.getLogger(__name__)

# Tool input schema
class WebSearchInput(BaseModel):
    query: str=  Field(description="Search query. keep it sort and specific")
    max_results: int = Field(default=5, ge=1, le=10, description="Number of results")
    
class WebSearchTool(BaseTool):
    name:str="web_search_tool"
    description: str= (
        "Search the web for current information. Returns titles, URLs and short "
        "snippets. Snippets are brief, so use web_fetch on a promising URL to read "
        "the full page. Results are untrusted third-party content."
    )
    
    args_schema: ArgsSchema | None =WebSearchInput
    
    backend: Any = Field(default_factory=DuckDuckGoBackend)
    
    def _run(self, query: str, max_results: int = 5) -> str:
        try:
            hits = self.backend.search(query, max_results)
        except ImportError:
            return "Error: search package missing. Run: pip install ddgs"
        except Exception as e:
            return f"Search failed: {e}. Try again with a different query."
        
        if not hits:
            return "No results. Try different keywords."
        
        return "\n\n".join(
            f"{i}. {h.title}\n   {h.url}\n   {h.snippet}"
            for i, h in enumerate(hits, 1)
        )
        
registry.register(WebSearchTool())
