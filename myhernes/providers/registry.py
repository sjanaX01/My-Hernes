from .base import ChatProvider

_PROVIDERS: dict[str, type[ChatProvider]] = {}

def register(cls: type[ChatProvider]):
    _PROVIDERS[cls.name] = cls
    return cls

def get_provider(name: str, model_name: str) -> ChatProvider:
    from . import openrouter  # noqa: F401  (import triggers @register)
    try:
        return _PROVIDERS[name](model_name)
    except KeyError:
        raise ValueError(f"Unknown provider '{name}'. Available: {list(_PROVIDERS)}")