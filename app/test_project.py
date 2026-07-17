"""Integration checks for Voice2Text (run: python test_project.py)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
ROOT = APP_DIR.parent
sys.path.insert(0, str(APP_DIR))

from core.ai import generate_answer, warm_answer_cache  # noqa: E402
from core.archive_answer import is_valid_archive_answer
from core.locale_utils import find_latest_answer_target, is_japanese_locale
from core.qa_archive import QaArchive  # noqa: E402
from core.romaji import prepare_japanese_display  # noqa: E402
from core.secrets import resolve_api_key  # noqa: E402
from core.settings import AppSettings  # noqa: E402

FAILURES: list[str] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    status = "PASS" if ok else "FAIL"
    suffix = ""
    if detail:
        safe = detail.encode("ascii", "backslashreplace").decode("ascii")
        suffix = f" — {safe}"
    print(f"[{status}] {name}{suffix}")
    if not ok:
        FAILURES.append(name)


def main() -> int:
    print("Voice2Text project checks\n")

    secrets_path = ROOT / "src" / "data" / "secrets.json"
    import_path = ROOT / "src" / "data" / "extension_import.json"
    profile_path = ROOT / "data" / "local" / "profile.txt"
    manifest_path = ROOT / "manifest.json"

    check("manifest.json exists", manifest_path.is_file())
    check("secrets.json exists", secrets_path.is_file())
    check("extension_import.json exists", import_path.is_file())
    check("profile file exists", profile_path.is_file())

    store_probe = AppSettings()
    probe_settings = store_probe.load_settings()
    provider = probe_settings.get("ai_provider") or "anthropic"
    key = resolve_api_key(provider, probe_settings)
    check(f"API key present for provider '{provider}'", provider == "ollama" or bool(key), f"len={len(key)}")

    bundle = json.loads(import_path.read_text(encoding="utf-8"))
    profile = (bundle.get("profileReference") or "").strip()
    brief = (bundle.get("meetingBrief", {}).get("content") or "").strip()
    check("import bundle has profile", len(profile) > 500, f"{len(profile)} chars")
    check("import bundle has brief", len(brief) > 500, f"{len(brief)} chars")

    ja, romaji = prepare_japanese_display("1996年3月13日生まれ", "1996 nen 3 gatsu 13 nichi")
    check(
        "date phonetic romaji",
        "1996" not in romaji and "sen" in romaji and "sangatsu" in romaji and "juusannichi" in romaji,
        romaji[:80],
    )

    store = AppSettings()
    settings = store.load_settings()
    brief_data = store.load_brief()
    warm_answer_cache(settings, brief_data)

    transcript = [{"speaker": "面接官", "text": "RAGの実装経験について教えてください。"}]
    question = {"speaker": "面接官", "question": "RAGの実装経験について教えてください。"}
    try:
        answer = generate_answer(transcript, question, settings, brief_data)
        ok = len(answer) > 80 and ("RAG" in answer or "rag" in answer.lower() or "検索" in answer)
        check("technical answer generation", ok, f"{len(answer)} chars")
    except Exception as exc:
        check("technical answer generation", False, str(exc))

    archive = QaArchive(store.config_dir)
    archive.save_pair(
        "テスト質問ですか？",
        "【JA】\nはい、テスト回答です。\n【ROMAJI】\nHai, tesuto kaitou desu.",
        speaker="Tester",
        source="ai",
    )
    hit = archive.lookup("テスト質問ですか？")
    check("Q&A archive save/lookup", bool(hit and hit.get("entry", {}).get("answer")))

    lines = [
        {"speaker": "面接官", "text": "こんにちは、よろしくお願いします。"},
        {"speaker": "面接官", "text": "RAGの実装経験について教えてください。"},
    ]
    target = find_latest_answer_target(
        lines, your_name=probe_settings.get("your_speaker_name") or "You", locale="ja-JP"
    )
    target_q = (target or {}).get("question", "")
    check(
        "answer target prefers latest customer question",
        bool(target and "RAG" in target_q),
        repr(target_q[:60]) if target_q else "",
    )

    intro_answer = (
        "【ROMAJI】\nTanaka Tarou to moushimasu. Sen kyuu hyaku kyuu juu roku nen ni umare, "
        "Toukyou de yaku nijuu yon nenkan sugoshi, daigaku o sotsugyou shimashita."
    )
    check(
        "archive rejects generic self-intro for unrelated question",
        not is_valid_archive_answer("RAGの実装経験について教えてください。", intro_answer),
    )
    check(
        "archive accepts self-intro for explicit self-intro request",
        is_valid_archive_answer("自己紹介をお願いします。", intro_answer),
    )

    print()
    if FAILURES:
        print(f"FAILED ({len(FAILURES)}): " + ", ".join(FAILURES))
        return 1
    print("ALL CHECKS PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
