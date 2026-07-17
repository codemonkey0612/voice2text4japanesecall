"""Load personal profile reference for AI answer generation."""

from __future__ import annotations

from pathlib import Path

PROFILE_FILENAME = "profile.txt"
MEETING_BRIEF_TITLE = "Meeting profile"


def profile_paths(config_dir: Path | None = None) -> list[Path]:
    config = config_dir or Path.home() / ".voice2text"
    repo_local = Path(__file__).resolve().parents[2] / "data" / "local" / PROFILE_FILENAME
    return [
        config / PROFILE_FILENAME,
        repo_local,
    ]


def load_profile_text(config_dir: Path | None = None) -> str:
    for path in profile_paths(config_dir):
        if path.is_file():
            try:
                text = path.read_text(encoding="utf-8").strip()
                if text:
                    return text
            except OSError:
                continue
    return ""


def build_brief_with_profile(
    brief: dict,
    settings: dict,
    config_dir: Path | None = None,
) -> tuple[str, str]:
    """Return (title, content) merging saved brief with profile reference."""
    title = (brief.get("title") or "").strip() or MEETING_BRIEF_TITLE
    brief_content = (brief.get("content") or "").strip()

    if not settings.get("use_profile_reference", True):
        return title, brief_content

    profile = load_profile_text(config_dir)
    if not profile:
        return title, brief_content

    if brief_content:
        merged = (
            f"{brief_content}\n\n"
            "---\n"
            "PERSONAL MASTER PROFILE (always use as factual reference):\n"
            f"{profile}"
        )
    else:
        merged = profile

    return title, merged
