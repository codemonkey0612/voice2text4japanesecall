"""Persistent settings and meeting brief storage."""

from __future__ import annotations

import json
from copy import deepcopy
from pathlib import Path
from typing import Any

DEFAULT_SETTINGS: dict[str, Any] = {
    "language": "ja-JP",
    "meeting_locale": "ja-JP",
    "show_romaji": True,
    "use_profile_reference": True,
    "show_interim": True,
    "ai_provider": "anthropic",
    "anthropic_api_key": "",
    "gemini_api_key": "",
    "openai_api_key": "",
    "ollama_url": "http://localhost:11434",
    "ollama_model": "qwen2.5:7b",
    "google_api_key": "",
    "conversation_mode": "call",
    "max_speakers": 6,
    "your_speaker_name": "You",
    "auto_answer": False,
    "answer_font_size": 20,
}

DEFAULT_BRIEF: dict[str, Any] = {
    "title": "",
    "content": "",
    "updated_at": None,
}


class AppSettings:
    def __init__(self, config_dir: Path | None = None) -> None:
        self.config_dir = config_dir or Path.home() / ".voice2text"
        self.config_dir.mkdir(parents=True, exist_ok=True)
        self.settings_path = self.config_dir / "settings.json"
        self.brief_path = self.config_dir / "meeting_brief.json"

    def load_settings(self) -> dict[str, Any]:
        return self._load_json(self.settings_path, DEFAULT_SETTINGS)

    def save_settings(self, settings: dict[str, Any]) -> None:
        merged = {**DEFAULT_SETTINGS, **settings}
        self._write_json(self.settings_path, merged)

    def load_brief(self) -> dict[str, Any]:
        return self._load_json(self.brief_path, DEFAULT_BRIEF)

    def save_brief(self, brief: dict[str, Any]) -> None:
        self._write_json(self.brief_path, brief)

    @staticmethod
    def _load_json(path: Path, defaults: dict[str, Any]) -> dict[str, Any]:
        if not path.exists():
            return deepcopy(defaults)
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            if not isinstance(data, dict):
                return deepcopy(defaults)
            return {**defaults, **data}
        except (OSError, json.JSONDecodeError):
            return deepcopy(defaults)

    @staticmethod
    def _write_json(path: Path, data: dict[str, Any]) -> None:
        path.write_text(json.dumps(data, indent=2), encoding="utf-8")
