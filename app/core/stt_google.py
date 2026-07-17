"""Google Cloud Speech-to-Text with speaker diarization."""

from __future__ import annotations

import re
from dataclasses import dataclass

import requests

from core.audio_utils import pcm_to_wav_base64, slice_pcm, compute_voice_embedding

RECOGNIZE_URL = "https://speech.googleapis.com/v1/speech:recognize"


def select_stt_model(language: str, *, diarization: bool = False) -> str:
    if diarization:
        return "latest_long"
    if (language or "").lower().startswith("ja"):
        return "latest_short"
    return "latest_short"


@dataclass
class DiarizedSegment:
    speaker_tag: int
    text: str
    start_sec: float
    end_sec: float
    embedding: object = None


def _parse_time(value: str | None) -> float:
    if not value:
        return 0.0
    value = value.rstrip("s")
    try:
        return float(value)
    except ValueError:
        return 0.0


def transcribe_with_diarization(
    pcm: bytes,
    language: str,
    api_key: str,
    sample_rate: int = 16000,
    min_speakers: int = 2,
    max_speakers: int = 6,
) -> list[DiarizedSegment]:
    response = requests.post(
        f"{RECOGNIZE_URL}?key={api_key}",
        json={
            "config": {
                "encoding": "LINEAR16",
                "sampleRateHertz": sample_rate,
                "languageCode": language,
                "enableAutomaticPunctuation": True,
                "enableWordTimeOffsets": True,
                "model": select_stt_model(language, diarization=True),
                "diarizationConfig": {
                    "enableSpeakerDiarization": True,
                    "minSpeakerCount": min_speakers,
                    "maxSpeakerCount": max_speakers,
                },
            },
            "audio": {"content": pcm_to_wav_base64(pcm, sample_rate)},
        },
        timeout=90,
    )

    if not response.ok:
        err = response.json() if response.content else {}
        message = err.get("error", {}).get("message") or f"Google STT failed ({response.status_code})"
        raise ValueError(message)

    words: list[dict] = []
    for result in response.json().get("results") or []:
        alt = (result.get("alternatives") or [{}])[0]
        for word in alt.get("words") or []:
            text = (word.get("word") or "").strip()
            if not text:
                continue
            words.append(
                {
                    "word": text,
                    "speakerTag": int(word.get("speakerTag") or 0),
                    "start": _parse_time(word.get("startTime")),
                    "end": _parse_time(word.get("endTime")),
                }
            )

    if not words:
        return []

    segments: list[DiarizedSegment] = []
    current_tag = words[0]["speakerTag"]
    current_words: list[str] = [words[0]["word"]]
    start_sec = words[0]["start"]
    end_sec = words[0]["end"]

    for word in words[1:]:
        if word["speakerTag"] == current_tag:
            current_words.append(word["word"])
            end_sec = word["end"]
            continue

        text = _join_words(current_words)
        if text:
            seg_pcm = slice_pcm(pcm, start_sec, end_sec, sample_rate)
            segments.append(
                DiarizedSegment(
                    speaker_tag=current_tag,
                    text=text,
                    start_sec=start_sec,
                    end_sec=end_sec,
                    embedding=compute_voice_embedding(seg_pcm, sample_rate),
                )
            )

        current_tag = word["speakerTag"]
        current_words = [word["word"]]
        start_sec = word["start"]
        end_sec = word["end"]

    text = _join_words(current_words)
    if text:
        seg_pcm = slice_pcm(pcm, start_sec, end_sec, sample_rate)
        segments.append(
            DiarizedSegment(
                speaker_tag=current_tag,
                text=text,
                start_sec=start_sec,
                end_sec=end_sec,
                embedding=compute_voice_embedding(seg_pcm, sample_rate),
            )
        )

    return segments


def transcribe_plain(
    pcm: bytes,
    language: str,
    api_key: str,
    sample_rate: int = 16000,
) -> str:
    """Simple transcription without diarization (fallback for single remote speaker)."""
    response = requests.post(
        f"{RECOGNIZE_URL}?key={api_key}",
        json={
            "config": {
                "encoding": "LINEAR16",
                "sampleRateHertz": sample_rate,
                "languageCode": language,
                "enableAutomaticPunctuation": True,
                "model": select_stt_model(language),
            },
            "audio": {"content": pcm_to_wav_base64(pcm, sample_rate)},
        },
        timeout=90,
    )

    if not response.ok:
        err = response.json() if response.content else {}
        message = err.get("error", {}).get("message") or f"Google STT failed ({response.status_code})"
        raise ValueError(message)

    parts: list[str] = []
    for result in response.json().get("results") or []:
        alt = (result.get("alternatives") or [{}])[0]
        text = (alt.get("transcript") or "").strip()
        if text:
            parts.append(text)
    return " ".join(parts).strip()


def _join_words(words: list[str]) -> str:
    if not words:
        return ""
    text = " ".join(words)
    return re.sub(r"\s+([,.!?;:])", r"\1", text).strip()
