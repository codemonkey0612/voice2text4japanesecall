"""Background system-audio transcription for other meeting participants."""

from __future__ import annotations

import time

import speech_recognition as sr
from PyQt6.QtCore import QThread, pyqtSignal


def _find_wasapi_loopback(p, pyaudio_module) -> dict | None:
    try:
        wasapi_info = p.get_host_api_info_by_type(pyaudio_module.paWASAPI)
    except OSError:
        return None

    try:
        default_out = p.get_device_info_by_index(wasapi_info["defaultOutputDevice"])
    except OSError:
        return None

    if default_out.get("isLoopbackDevice"):
        return default_out

    if hasattr(p, "get_loopback_device_info_generator"):
        for loopback in p.get_loopback_device_info_generator():
            if default_out["name"] in loopback["name"]:
                return loopback

    return None


def find_loopback_device_index() -> int | None:
    try:
        import pyaudiowpatch as pyaudio
    except ImportError:
        return None

    p = pyaudio.PyAudio()
    try:
        device = _find_wasapi_loopback(p, pyaudio)
        return int(device["index"]) if device else None
    finally:
        p.terminate()


class LoopbackSpeechWorker(QThread):
    """Transcribe audio playing through the system speakers (meeting participants)."""

    transcript_final = pyqtSignal(str)
    status_changed = pyqtSignal(str)
    error_occurred = pyqtSignal(str)

    def __init__(self, language: str = "en-US", parent=None) -> None:
        super().__init__(parent)
        self.language = language
        self._running = False
        self._recent_finals: list[tuple[str, float]] = []

    def stop(self) -> None:
        self._running = False

    def run(self) -> None:
        self._running = True

        try:
            import pyaudiowpatch as pyaudio
        except ImportError:
            self.error_occurred.emit(
                "System audio capture unavailable. Run: pip install pyaudiowpatch"
            )
            self.status_changed.emit("Idle")
            return

        device_index = find_loopback_device_index()
        if device_index is None:
            self.error_occurred.emit(
                "No system audio device found. Play the meeting through your speakers or headphones."
            )
            self.status_changed.emit("Idle")
            return

        sr.Microphone.get_pyaudio = staticmethod(lambda: pyaudio)  # type: ignore[method-assign]

        recognizer = sr.Recognizer()
        recognizer.dynamic_energy_threshold = True
        recognizer.pause_threshold = 0.8

        try:
            source = sr.Microphone(device_index=device_index)
        except (AssertionError, OSError) as exc:
            self.error_occurred.emit(f"Could not open system audio: {exc}")
            self.status_changed.emit("Idle")
            return

        with source:
            self.status_changed.emit("Listening to others…")
            try:
                recognizer.adjust_for_ambient_noise(source, duration=0.8)
            except Exception:
                pass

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
