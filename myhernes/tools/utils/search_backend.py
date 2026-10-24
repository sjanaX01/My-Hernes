from abc import ABC, abstractmethod
from dataclasses import dataclass
import logging
log = logging.getLogger(__name__)

@dataclass
class SearchHit:
    title: str
    url: str
    snippet: str
    
class SearchBackend(ABC):
    @abstractmethod
    def search(self, query: str, max_results:int) -> list[SearchHit]:...
    
class DuckDuckGoBackend(SearchBackend):
    """No API key needed. Free, but can be rate-limited."""
    
    def search(self, query: str, max_results: int) -> list[SearchHit]:
        from ddgs import DDGS
        raw = DDGS().text(query, max_results=max_results)
        return [
            SearchHit(
                title=r.get("title", ""),
                url=r.get("href", ""),
                snippet=r.get("body", ""),
            )
            for r in raw
        ]