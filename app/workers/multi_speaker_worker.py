"""Multi-speaker transcription with automatic diarization."""

from __future__ import annotations

import threading
import time

import speech_recognition as sr
from PyQt6.QtCore import QThread, pyqtSignal

from core.audio_utils import pcm_rms, record_pcm_chunk
from core.locale_utils import normalize_for_compare
from core.secrets import load_secrets
from core.speaker_registry import SpeakerRegistry
from core.stt_google import transcribe_plain, transcribe_with_diarization
from workers.loopback_speech_worker import find_loopback_device_index

CHUNK_SECONDS = 3.0
MIN_RMS_MIC = 350.0
MIN_RMS_LOOPBACK = 80.0


class MultiSpeakerWorker(QThread):
    """Detect and separate speakers using Google Cloud STT diarization."""

    segment_ready = pyqtSignal(str, str)
    status_changed = pyqtSignal(str)
    error_occurred = pyqtSignal(str)

    def __init__(self, settings: dict, parent=None) -> None:
        super().__init__(parent)
        self.settings = dict(settings)
        self._running = False
        self._recent: list[tuple[str, str, float]] = []

    def stop(self) -> None:
        self._running = False

    def run(self) -> None:
        self._running = True
        api_key = (self.settings.get("google_api_key") or "").strip()
        if not api_key:
            api_key = (load_secrets().get("googleApiKey") or load_secrets().get("google_api_key") or "").strip()
        mode = self.settings.get("conversation_mode", "call")
        your_name = (self.settings.get("your_speaker_name") or "You").strip() or "You"

        threads: list[threading.Thread] = []

        if mode == "in_person":
            if api_key:
                threads.append(
                    threading.Thread(
                        target=self._diarized_capture_loop,
                        args=(None, "Speaker", False, MIN_RMS_MIC),
                        daemon=True,
                    )
                )
            else:
                self.error_occurred.emit(
                    "In-person multi-speaker mode needs a Google Cloud API key in Settings."
                )
                threads.append(
                    threading.Thread(target=self._simple_mic_loop, args=(your_name,), daemon=True)
                )
            self.status_changed.emit("Listening (group)…")
        else:
            threads.append(
                threading.Thread(target=self._simple_mic_loop, args=(your_name,), daemon=True)
            )
            loopback_index = find_loopback_device_index()
            if loopback_index is not None:
                if api_key:
                    threads.append(
                        threading.Thread(
                            target=self._diarized_capture_loop,
                            args=(loopback_index, "Guest", True, MIN_RMS_LOOPBACK),
                            daemon=True,
                        )
                    )
                else:
                    threads.append(
                        threading.Thread(
                            target=self._loopback_sr_loop,
                            args=(loopback_index,),
                            daemon=True,
                        )
                    )
                self.status_changed.emit("Listening (call)…")
            else:
                self.error_occurred.emit(
                    "System audio unavailable — only your mic is transcribed. "
                    "Install pyaudiowpatch and play meeting audio through speakers."
                )
                self.status_changed.emit("Listening (mic only)…")

        if not threads:
            self.status_changed.emit("Idle")
            return

        for thread in threads:
            thread.start()

        while self._running:
            time.sleep(0.2)

        for thread in threads:
            thread.join(timeout=2.0)

        self.status_changed.emit("Idle")

    def _simple_mic_loop(self, speaker_name: str) -> None:
        recognizer = sr.Recognizer()
        recognizer.dynamic_energy_threshold = True
        recognizer.pause_threshold = 0.5

        try:
            microphone = sr.Microphone()
        except OSError as exc:
            self.error_occurred.emit(f"Microphone not available: {exc}")
            return

        with microphone as source:
            try:
                recognizer.adjust_for_ambient_noise(source, duration=0.6)
            except Exception:
                pass

            while self._running:
                try:
                    audio = recognizer.listen(source, timeout=1.0, phrase_time_limit=15)
                except sr.WaitTimeoutError:
                    continue
                except Exception:
                    break

                if not self._running:
                    break

                try:
                    text = recognizer.recognize_google(
                        audio, language=self.settings.get("language", "en-US")
                    ).strip()
                    if text and not self._is_duplicate(speaker_name, text):
                        self.segment_ready.emit(speaker_name, text)
                except sr.UnknownValueError:
                    continue
                except sr.RequestError as exc:
                    self.error_occurred.emit(f"Speech recognition error: {exc}")
                    time.sleep(1.0)

    def _loopback_sr_loop(self, device_index: int) -> None:
        """Reliable loopback transcription via SpeechRecognition (no API key needed)."""
        try:
            import pyaudiowpatch as pyaudio
        except ImportError:
            self.error_occurred.emit("Install pyaudiowpatch for system audio capture.")
            return

        sr.Microphone.get_pyaudio = staticmethod(lambda: pyaudio)  # type: ignore[method-assign]
        recognizer = sr.Recognizer()
        recognizer.dynamic_energy_threshold = True
        recognizer.pause_threshold = 0.5

        try:
            source = sr.Microphone(device_index=device_index)
        except (AssertionError, OSError) as exc:
            self.error_occurred.emit(f"Could not open system audio: {exc}")
            return

        with source:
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
                        self.error_occurred.emit(f"System audio error: {exc}")
                    break

                if not self._running:
                    break

                try:
                    text = recognizer.recognize_google(
                        audio, language=self.settings.get("language", "en-US")
                    ).strip()
                    if text and not self._is_duplicate("Guest 1", text):
                        self.segment_ready.emit("Guest 1", text)
                except sr.UnknownValueError:
                    continue
                except sr.RequestError as exc:
                    self.error_occurred.emit(f"Speech recognition error: {exc}")
                    time.sleep(1.0)

    def _diarized_capture_loop(
        self,
        device_index: int | None,
        prefix: str,
        use_pyaudiowpatch: bool,
        min_rms: float,
    ) -> None:
        if use_pyaudiowpatch:
            try:
                import pyaudiowpatch as pyaudio_module
            except ImportError:
                self.error_occurred.emit("Install pyaudiowpatch for system audio capture.")
                return
        else:
            import pyaudio as pyaudio_module

        registry = SpeakerRegistry(prefix=prefix)
        language = self.settings.get("language", "en-US")
        api_key = self.settings.get("google_api_key", "")
        if not api_key:
            secrets = load_secrets()
            api_key = secrets.get("googleApiKey") or secrets.get("google_api_key") or ""
        max_speakers = int(self.settings.get("max_speakers") or 6)
        min_speakers = 2 if prefix == "Speaker" else 1
        capture_failures = 0

        while self._running:
            pcm = record_pcm_chunk(
                device_index,
                CHUNK_SECONDS,
                pyaudio_module=pyaudio_module,
            )
            if not pcm:
                capture_failures += 1
                if capture_failures == 3 and use_pyaudiowpatch:
                    self.error_occurred.emit(
                        "System audio capture failed. Check that meeting audio plays through your speakers."
                    )
                time.sleep(0.5)
                continue

            capture_failures = 0
            if pcm_rms(pcm) < min_rms:
                continue

            try:
                segments = transcribe_with_diarization(
                    pcm,
                    language=language,
                    api_key=api_key,
                    min_speakers=min_speakers,
                    max_speakers=max(2, max_speakers),
                )
            except ValueError as exc:
                self.error_occurred.emit(str(exc))
                time.sleep(2.0)
                continue
            except Exception as exc:
                self.error_occurred.emit(f"Diarization error: {exc}")
                time.sleep(2.0)
                continue

            if not segments and use_pyaudiowpatch:
                try:
                    text = transcribe_plain(pcm, language, api_key)
                    if text and not self._is_duplicate(f"{prefix} 1", text):
                        self.segment_ready.emit(f"{prefix} 1", text)
                except ValueError as exc:
                    self.error_occurred.emit(str(exc))
                continue

            for segment in segments:
                speaker = registry.assign(segment.embedding)
                if self._is_duplicate(speaker, segment.text):
                    continue
                self.segment_ready.emit(speaker, segment.text)

    def _normalize(self, text: str) -> str:
        return normalize_for_compare(text)

    def _is_duplicate(self, speaker: str, text: str) -> bool:
        norm = self._normalize(text)
        if not norm:
            return True
        now = time.time()
        self._recent = [
            (sp, tx, ts) for sp, tx, ts in self._recent if now - ts < 8.0
        ]
        for sp, tx, _ in self._recent:
            if sp == speaker and tx == norm:
                return True
        self._recent.append((speaker, norm, now))
        if len(self._recent) > 40:
            self._recent.pop(0)
        return False
