"""Shared helpers for fetching models from OpenAI-compatible provider APIs."""

from typing import Any, Iterable

import httpx

from .base import ModelInfo


# Candidate keys, checked in order, that provider APIs use to publish a
# per-model context window:
#   context_length      — OpenRouter
#   context_window      — Groq
#   input_token_limit   — some OpenAI-compatible gateways
#   max_context_length  — Mistral
#   max_input_tokens    — Anthropic's Models API
_CONTEXT_KEYS = ("context_length", "context_window", "input_token_limit", "max_context_length", "max_input_tokens")


def _extract_context_window(item: dict[str, Any]) -> int | None:
    for key in _CONTEXT_KEYS:
        value = item.get(key)
        if isinstance(value, (int, float)) and value > 0:
            return int(value)
        if isinstance(value, str) and value.isdigit() and int(value) > 0:
            return int(value)
    return None


def fetch_openai_compatible_models(
    base_url: str,
    api_key: str | None,
    *,
    endpoint: str = "/models",
    default_context_window: int | None = None,
    include_models_without_key: bool = False,
) -> list[ModelInfo]:
    """Read an OpenAI-shaped model list, returning an empty list when no key exists."""
    if not api_key and not include_models_without_key:
        return []

    headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}
    response = httpx.get(f"{base_url.rstrip('/')}{endpoint}", headers=headers, timeout=10.0)
    response.raise_for_status()
    payload: dict[str, Any] = response.json()
    items: Iterable[dict[str, Any]] = payload.get("data") or payload.get("models") or []

    models: list[ModelInfo] = []
    for item in items:
        model_id = item.get("id") or item.get("name")
        if not model_id:
            continue
        model_id = model_id.removeprefix("models/")
        models.append(
            ModelInfo(
                id=model_id,
                name=item.get("display_name") or item.get("name") or model_id,
                context_window=(
                    _extract_context_window(item) or default_context_window
                ),
            )
        )
    return models
