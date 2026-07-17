"""Quick smoke test for AI answer generation."""

from __future__ import annotations

import sys
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(APP_DIR))

from core.ai import generate_answer  # noqa: E402
from core.settings import AppSettings  # noqa: E402


def main() -> int:
    store = AppSettings()
    settings = store.load_settings()
    brief = store.load_brief()
    profile_ok = bool(brief.get("content", "").strip())
    if not profile_ok:
        print("FAIL: meeting brief empty")
        return 1

    transcript = [
        {"speaker": "面接官", "text": "自己紹介をお願いします。"},
    ]
    question = {"speaker": "面接官", "question": "自己紹介をお願いします。"}

    try:
        answer = generate_answer(transcript, question, settings, brief)
    except Exception as exc:
        print(f"FAIL: {exc}")
        return 1

    if not answer or len(answer) < 40:
        print(f"FAIL: answer too short ({len(answer)} chars)")
        print(answer)
        return 1

    print("OK: answer generated")
    print("---")
    sys.stdout.buffer.write((answer[:800] + ("\n..." if len(answer) > 800 else "")).encode("utf-8"))
    sys.stdout.buffer.write(b"\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
