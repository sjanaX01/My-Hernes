from typing import Dict, List, Optional, Type
from .base import ModelInfo, ChatProvider, ProviderStatus


class ProviderRegistry:
    def __init__(self, providers: Optional[List[Type[ChatProvider]]] = None) -> None:
        self._PROVIDERS: Dict[str, Type[ChatProvider]] = {}
        if providers:
            for provider_cls in providers:
                self.register(provider_cls)

    def register(self, provider_cls: Type[ChatProvider]) -> Type[ChatProvider]:
        """Registers a ChatProvider subclass by its unique `id`."""
        if not getattr(provider_cls, "id", None):
            raise ValueError(f"Provider class {provider_cls.__name__} must define an 'id' attribute.")
        self._PROVIDERS[provider_cls.id] = provider_cls
        return provider_cls

    def get_class(self, provider_id: str) -> Type[ChatProvider]:
        """Returns the uninstantiated ChatProvider class by provider_id."""
        self._ensure_loaded()
        try:
            return self._PROVIDERS[provider_id]
        except KeyError:
            raise ValueError(
                f"Unknown provider '{provider_id}'. Available: {list(self._PROVIDERS.keys())}"
            )

    def get(self, provider_id: str, model_name) -> ChatProvider:
        """Instantiates and returns a ChatProvider(model_name)."""
        provider_cls = self.get_class(provider_id)
        if not provider_cls.is_configured():
            raise ValueError(
                f"Provider '{provider_id}' is not configured. Missing {provider_cls.env_key} in .env"
            )
        return provider_cls(model_name)

    def all_provider(self) -> List[Type[ChatProvider]]:
        """Returns all registered ChatProvider subclasses."""
        self._ensure_loaded()
        return list(self._PROVIDERS.values())

    def get_all_provider_statuses(self) -> List[ProviderStatus]:
        """Feature 1 & 2: Returns status objects for all registered providers."""
        self._ensure_loaded()
        return [prov_cls.to_status() for prov_cls in self._PROVIDERS.values()]

    def get_all_available_models(self, only_configured: bool = True) -> List[ModelInfo]:
        """Feature 3: Returns flat list of models across all (or only configured) providers."""
        self._ensure_loaded()
        items: List[ModelInfo] = []
        for prov_cls in self._PROVIDERS.values():
            if only_configured and not prov_cls.is_configured():
                continue
            items.extend(prov_cls.available_models())
        return items

    def _ensure_loaded(self) -> None:
        """Lazy-imports provider modules so their @register decorators execute."""
        from . import (  # noqa: F401
            anthropic,
            azure_openai,
            cohere,
            fireworks,
            gemini,
            groq,
            mistral,
            nvidia,
            ollama,
            openai,
            openrouter,
            together,
            zhipuai,
        )


# Global singleton instance
provider_registry = ProviderRegistry()


# Decorator alias so `@register` works cleanly on any ChatProvider subclass
def register(cls: Type[ChatProvider]) -> Type[ChatProvider]:
    return provider_registry.register(cls)


# Factory function to instantiate a provider + model
def get_provider(provider_id: str, model_name: str) -> ChatProvider:
    return provider_registry.get(provider_id, model_name)
