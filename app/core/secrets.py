"""Resolve API keys: user-entered keys in settings first, then optional local secrets file."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

SECRETS_FILENAME = "secrets.json"

_SETTINGS_KEY_BY_PROVIDER = {
    "anthropic": "anthropic_api_key",
    "openai": "openai_api_key",
    "gemini": "gemini_api_key",
}


def secrets_paths(config_dir: Path | None = None) -> list[Path]:
    repo = Path(__file__).resolve().parents[2] / "src" / "data" / SECRETS_FILENAME
    config = config_dir or Path.home() / ".voice2text"
    return [
        repo,
        config / SECRETS_FILENAME,
    ]


def load_secrets(config_dir: Path | None = None) -> dict[str, Any]:
    for path in secrets_paths(config_dir):
        if not path.is_file():
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except (OSError, json.JSONDecodeError):
            continue
    return {}


def resolve_api_key(provider: str, settings: dict[str, Any], config_dir: Path | None = None) -> str:
    p = provider or settings.get("ai_provider") or "anthropic"

    settings_key = _SETTINGS_KEY_BY_PROVIDER.get(p)
    if settings_key:
        user_key = (settings.get(settings_key) or "").strip()
        if user_key:
            return user_key

    secrets = load_secrets(config_dir)
    if p == "anthropic":
        return (secrets.get("anthropic_api_key") or secrets.get("anthropicApiKey") or "").strip()
    if p == "openai":
        return (secrets.get("openai_api_key") or secrets.get("openaiApiKey") or "").strip()
    if p == "gemini":
        return (secrets.get("gemini_api_key") or secrets.get("geminiApiKey") or "").strip()
    return ""
