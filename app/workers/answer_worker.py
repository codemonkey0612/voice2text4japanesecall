"""Worker thread for AI answer generation with streaming."""

from __future__ import annotations

from typing import Any

from PyQt6.QtCore import QThread, pyqtSignal

from core.ai import Question, TranscriptLine, generate_answer_stream


class AnswerWorker(QThread):
    finished_ok = pyqtSignal(str)
    finished_error = pyqtSignal(str)
    chunk_ready = pyqtSignal(str)

    def __init__(
        self,
        transcript: list[TranscriptLine],
        question: Question,
        settings: dict[str, Any],
        brief: dict[str, Any],
        parent=None,
    ) -> None:
        super().__init__(parent)
        self.transcript = transcript
        self.question = question
        self.settings = settings
        self.brief = brief

    def run(self) -> None:
        try:
            answer = generate_answer_stream(
                self.transcript,
                self.question,
                self.settings,
                self.brief,
                on_chunk=lambda delta: self.chunk_ready.emit(delta),
            )
            self.finished_ok.emit(answer)
        except Exception as exc:
            self.finished_error.emit(str(exc))
