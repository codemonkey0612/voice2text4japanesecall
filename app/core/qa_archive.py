"""Persistent Q&A archive for instant repeat-question answers."""

from __future__ import annotations

import json
import time
from copy import deepcopy
from pathlib import Path
from typing import Any

from core.locale_utils import normalize_for_compare, overlap_ratio

MAX_ENTRIES = 500
FUZZY_MATCH_THRESHOLD = 0.82
ARCHIVE_FILENAME = "qa_archive.json"


class QaArchive:
    def __init__(self, base_dir: Path | None = None) -> None:
        self.base_dir = base_dir or Path.home() / ".voice2text"
        self.base_dir.mkdir(parents=True, exist_ok=True)
        self.path = self.base_dir / ARCHIVE_FILENAME
        self._entries: dict[str, dict[str, Any]] = {}
        self._sessions: dict[str, dict[str, Any]] = {}
        self._session_id = ""
        self._session_log: list[dict[str, Any]] = []
        self.load()

    def load(self) -> None:
        if not self.path.is_file():
            self._entries = {}
            self._sessions = {}
            return
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError):
            data = {}
        self._entries = data.get("entries") or {}
        self._sessions = data.get("sessions") or {}

    def _save(self) -> None:
        payload = {
            "entries": self._entries,
            "sessions": self._sessions,
        }
        self.path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")

    def bind_session(self, session_id: str) -> None:
        self._session_id = session_id or ""
        self._session_log = []

    def lookup(self, question_text: str) -> dict[str, Any] | None:
        trimmed = (question_text or "").strip()
        if not trimmed:
            return None

        key = normalize_for_compare(trimmed)
        if key and key in self._entries:
            return {"entry": self._entries[key], "match": "exact"}

        best: dict[str, Any] | None = None
        best_score = FUZZY_MATCH_THRESHOLD
        for entry in self._entries.values():
            score = overlap_ratio(trimmed, entry.get("question", ""))
            if score >= best_score:
                best_score = score
                best = entry
        return {"entry": best, "match": "fuzzy"} if best else None

    def touch_hit(self, entry: dict[str, Any]) -> None:
        key = entry.get("key")
        if not key or key not in self._entries:
            return
        self._entries[key]["hit_count"] = self._entries[key].get("hit_count", 0) + 1
        self._entries[key]["updated_at"] = int(time.time() * 1000)
        self._save()

    def record_meeting_question(
        self,
        question: str,
        answer: str,
        speaker: str = "",
        source: str = "unknown",
    ) -> None:
        q = (question or "").strip()
        if not q:
            return
        self._session_log.append(
            {
                "question": q,
                "answer": (answer or "").strip(),
                "speaker": (speaker or "").strip(),
                "source": source,
                "ts": int(time.time() * 1000),
            }
        )
        if self._session_id:
            self._sessions[self._session_id] = {
                "started_at": self._sessions.get(self._session_id, {}).get(
                    "started_at", int(time.time() * 1000)
                ),
                "updated_at": int(time.time() * 1000),
                "items": deepcopy(self._session_log),
            }
            if len(self._sessions) > 40:
                for old in sorted(self._sessions)[: len(self._sessions) - 40]:
                    del self._sessions[old]
        self._save()

    def save_pair(
        self,
        question_text: str,
        answer_text: str,
        *,
        speaker: str = "",
        source: str = "ai",
    ) -> None:
        question = (question_text or "").strip()
        answer = (answer_text or "").strip()
        if not question or not answer:
            return

        key = normalize_for_compare(question)
        if not key:
            return

        existing = self._entries.get(key)
        session_ids = list(existing.get("session_ids", [])) if existing else []
        if self._session_id and self._session_id not in session_ids:
            session_ids.append(self._session_id)

        self._entries[key] = {
            "question": question,
            "answer": answer,
            "key": key,
            "updated_at": int(time.time() * 1000),
            "hit_count": existing.get("hit_count", 0) if existing else 0,
            "use_count": (existing.get("use_count", 0) if existing else 0) + 1,
            "session_ids": session_ids,
        }

        if len(self._entries) > MAX_ENTRIES:
            sorted_entries = sorted(
                self._entries.values(), key=lambda e: e.get("use_count", 0)
            )
            for entry in sorted_entries[: len(self._entries) - MAX_ENTRIES]:
                self._entries.pop(entry["key"], None)

        self.record_meeting_question(question, answer, speaker, source)

    @property
    def entry_count(self) -> int:
        return len(self._entries)
