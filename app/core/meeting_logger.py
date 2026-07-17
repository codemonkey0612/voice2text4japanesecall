"""Append meeting transcript lines to .txt files for analysis."""

from __future__ import annotations

from datetime import datetime
from pathlib import Path


class MeetingLogger:
    def __init__(self, base_dir: Path | None = None) -> None:
        self.base_dir = (base_dir or Path.home() / ".voice2text") / "meetings"
        self.base_dir.mkdir(parents=True, exist_ok=True)
        self.session_path: Path | None = None
        self.session_id: str | None = None

    def start_session(self) -> Path:
        self.session_id = datetime.now().strftime("%Y%m%d_%H%M%S")
        self.session_path = self.base_dir / f"meeting_{self.session_id}.txt"
        self.session_path.write_text(
            f"Meeting started: {datetime.now().isoformat()}\n\n",
            encoding="utf-8",
        )
        return self.session_path

    def append_line(self, speaker: str, text: str) -> None:
        if not self.session_path or not text.strip():
            return
        stamp = datetime.now().strftime("%H:%M:%S")
        with self.session_path.open("a", encoding="utf-8") as f:
            f.write(f"[{stamp}] {speaker.strip()}: {text.strip()}\n")

    def read_lines(self) -> list[dict[str, str]]:
        if not self.session_path or not self.session_path.is_file():
            return []
        lines: list[dict[str, str]] = []
        for raw in self.session_path.read_text(encoding="utf-8").splitlines():
            if raw.startswith("Meeting started:") or not raw.strip():
                continue
            if "] " in raw and ": " in raw:
                meta, rest = raw.split("] ", 1)
                if ": " in rest:
                    speaker, text = rest.split(": ", 1)
                    lines.append({"speaker": speaker.strip(), "text": text.strip()})
        return lines

    def append_qa(self, question: str, answer: str, source: str = "ai") -> None:
        if not self.session_path or not question.strip():
            return
        with self.session_path.open("a", encoding="utf-8") as f:
            f.write(f"[Q&A/{source}] {question.strip()}\n")
            f.write(f"[A] {answer.strip()}\n")

    def stop_session(self) -> Path | None:
        if not self.session_path:
            return None
        with self.session_path.open("a", encoding="utf-8") as f:
            f.write(f"\nMeeting ended: {datetime.now().isoformat()}\n")
        path = self.session_path
        self.session_path = None
        self.session_id = None
        return path
