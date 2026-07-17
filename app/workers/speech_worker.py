"""Background microphone transcription using SpeechRecognition."""

from __future__ import annotations

import time

import speech_recognition as sr
from PyQt6.QtCore import QThread, pyqtSignal


class SpeechWorker(QThread):
    transcript_final = pyqtSignal(str)
    transcript_interim = pyqtSignal(str)
    status_changed = pyqtSignal(str)
    error_occurred = pyqtSignal(str)

    def __init__(self, language: str = "en-US", show_interim: bool = True, parent=None) -> None:
        super().__init__(parent)
        self.language = language
        self.show_interim = show_interim
        self._running = False
        self._recent_finals: list[tuple[str, float]] = []

    def configure(self, language: str, show_interim: bool) -> None:
        self.language = language
        self.show_interim = show_interim

    def stop(self) -> None:
        self._running = False

    def run(self) -> None:
        self._running = True
        recognizer = sr.Recognizer()
        recognizer.dynamic_energy_threshold = True
        recognizer.pause_threshold = 0.8

        try:
            microphone = sr.Microphone()
        except OSError as exc:
            self.error_occurred.emit(f"Microphone not available: {exc}")
            self.status_changed.emit("Idle")
            return

        with microphone as source:
            self.status_changed.emit("Calibrating mic…")
            try:
                recognizer.adjust_for_ambient_noise(source, duration=0.6)
            except Exception:
                pass
            self.status_changed.emit("Listening…")

            while self._running:
                try:
                    audio = recognizer.listen(source, timeout=1.0, phrase_time_limit=15)
                except sr.WaitTimeoutError:
                    continue
                except Exception as exc:
                    if self._running:
                        self.error_occurred.emit(str(exc))
                    break

                if not self._running:
                    break

                try:
                    text = recognizer.recognize_google(audio, language=self.language)
                    text = text.strip()
                    if not text or self._is_duplicate(text):
                        continue
                    self._remember_final(text)
                    self.transcript_final.emit(text)
                except sr.UnknownValueError:
                    continue
                except sr.RequestError as exc:
                    self.error_occurred.emit(f"Speech recognition error: {exc}")
                    time.sleep(1.0)

        self.status_changed.emit("Idle")

    def _normalize(self, text: str) -> str:
        return " ".join(text.lower().split())

    def _is_duplicate(self, text: str) -> bool:
        norm = self._normalize(text)
        if not norm:
            return True
        now = time.time()
        self._recent_finals = [(t, ts) for t, ts in self._recent_finals if now - ts < 8.0]
        return any(t == norm for t, _ in self._recent_finals)

    def _remember_final(self, text: str) -> None:
        norm = self._normalize(text)
        if norm:
            self._recent_finals.append((norm, time.time()))
            if len(self._recent_finals) > 20:
                self._recent_finals.pop(0)
