"""Audio capture and voice embedding utilities."""

from __future__ import annotations

import base64
import struct
import wave
from io import BytesIO

import numpy as np

SAMPLE_RATE = 16000


def pcm_to_wav_base64(pcm: bytes, sample_rate: int = SAMPLE_RATE) -> str:
    buffer = BytesIO()
    with wave.open(buffer, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm)
    return base64.b64encode(buffer.getvalue()).decode("ascii")


def pcm_rms(pcm: bytes) -> float:
    if len(pcm) < 2:
        return 0.0
    count = len(pcm) // 2
    samples = struct.unpack(f"<{count}h", pcm[: count * 2])
    if not samples:
        return 0.0
    squares = sum(s * s for s in samples)
    return (squares / len(samples)) ** 0.5


def slice_pcm(pcm: bytes, start_sec: float, end_sec: float, sample_rate: int = SAMPLE_RATE) -> bytes:
    start_sample = max(0, int(start_sec * sample_rate))
    end_sample = max(start_sample + 1, int(end_sec * sample_rate))
    start_byte = start_sample * 2
    end_byte = min(len(pcm), end_sample * 2)
    return pcm[start_byte:end_byte]


def compute_voice_embedding(pcm: bytes, sample_rate: int = SAMPLE_RATE) -> np.ndarray | None:
    if len(pcm) < sample_rate // 5:
        return None

    samples = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768.0
    if samples.size == 0:
        return None

    try:
        import librosa

        mels = librosa.feature.melspectrogram(
            y=samples, sr=sample_rate, n_mels=64, fmax=8000, hop_length=256
        )
        log_mels = librosa.power_to_db(mels + 1e-9)
        return np.concatenate([np.mean(log_mels, axis=1), np.std(log_mels, axis=1)])
    except Exception:
        frame_len = sample_rate // 50
        if len(samples) < frame_len:
            return None
        frames = samples[: len(samples) - len(samples) % frame_len].reshape(-1, frame_len)
        energy = np.sqrt(np.mean(frames * frames, axis=1))
        if energy.size == 0:
            return None
        hist, _ = np.histogram(energy, bins=16, range=(0, max(0.05, float(energy.max()))))
        return hist.astype(np.float32)


def get_device_capture_params(pyaudio_module, device_index: int | None) -> tuple[int, int]:
    """Return (sample_rate, channels) for a capture device."""
    pa = pyaudio_module.PyAudio()
    try:
        if device_index is None:
            info = pa.get_default_input_device_info()
        else:
            info = pa.get_device_info_by_index(device_index)
        rate = int(info.get("defaultSampleRate") or SAMPLE_RATE)
        channels = int(info.get("maxInputChannels") or 1)
        channels = max(1, min(channels, 2))
        return rate, channels
    finally:
        pa.terminate()


def pcm_to_mono_16k(pcm: bytes, sample_rate: int, channels: int) -> bytes:
    """Convert raw PCM to 16 kHz mono int16 for Google STT."""
    if not pcm:
        return b""

    samples = np.frombuffer(pcm, dtype=np.int16)
    if channels > 1:
        count = len(samples) // channels
        if count == 0:
            return b""
        samples = samples[: count * channels].reshape(count, channels).mean(axis=1)

    if sample_rate == SAMPLE_RATE:
        return samples.astype(np.int16).tobytes()

    wav = samples.astype(np.float32) / 32768.0
    try:
        import librosa

        resampled = librosa.resample(wav, orig_sr=sample_rate, target_sr=SAMPLE_RATE)
    except Exception:
        ratio = SAMPLE_RATE / sample_rate
        new_len = max(1, int(len(wav) * ratio))
        resampled = np.interp(
            np.linspace(0, len(wav) - 1, new_len),
            np.arange(len(wav)),
            wav,
        )

    return (np.clip(resampled, -1.0, 1.0) * 32767).astype(np.int16).tobytes()


def record_pcm_chunk(
    device_index: int | None,
    duration_sec: float,
    sample_rate: int = SAMPLE_RATE,
    pyaudio_module=None,
) -> bytes | None:
    """Record audio and return 16 kHz mono PCM suitable for speech APIs."""
    if pyaudio_module is None:
        import pyaudio

        pyaudio_module = pyaudio

    native_rate, channels = get_device_capture_params(pyaudio_module, device_index)

    pa = pyaudio_module.PyAudio()
    stream = None
    try:
        stream = pa.open(
            format=pyaudio_module.paInt16,
            channels=channels,
            rate=native_rate,
            input=True,
            input_device_index=device_index,
            frames_per_buffer=1024,
        )
        frames: list[bytes] = []
        target = int(native_rate / 1024 * duration_sec) + 1
        for _ in range(target):
            frames.append(stream.read(1024, exception_on_overflow=False))
        raw = b"".join(frames)
        return pcm_to_mono_16k(raw, native_rate, channels)
    except OSError:
        return None
    finally:
        if stream is not None:
            stream.stop_stream()
            stream.close()
        pa.terminate()
