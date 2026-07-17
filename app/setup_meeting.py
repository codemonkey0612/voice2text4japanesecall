"""One-time setup: profile, API key, and meeting defaults for any user.

Usage:
  python setup_meeting.py --name "Your Name" --provider anthropic --key sk-ant-...
  python setup_meeting.py --name "Your Name" --provider anthropic   # key from ANTHROPIC_API_KEY
  python setup_meeting.py --name "Your Name" --profile path/to/profile.txt

The profile is a plain-text file describing you (career history, skills,
talking points). It becomes the factual reference for AI answers.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

from core.profile_loader import MEETING_BRIEF_TITLE, load_profile_text  # noqa: E402
from core.settings import AppSettings, DEFAULT_SETTINGS  # noqa: E402

DEFAULT_PROFILE = APP_DIR.parent / "data" / "local" / "profile.txt"
SECRETS_REPO = APP_DIR.parent / "src" / "data" / "secrets.json"
IMPORT_REPO = APP_DIR.parent / "src" / "data" / "extension_import.json"

KEY_ENV_VARS = {
    "anthropic": "ANTHROPIC_API_KEY",
    "openai": "OPENAI_API_KEY",
    "gemini": "GEMINI_API_KEY",
}

SECRETS_FIELDS = {
    "anthropic": "anthropicApiKey",
    "openai": "openaiApiKey",
    "gemini": "geminiApiKey",
}


def write_secrets(provider: str, api_key: str, config_dir: Path) -> None:
    secrets = {
        "aiProvider": provider,
        "anthropicApiKey": "",
        "openaiApiKey": "",
        "geminiApiKey": "",
        "googleApiKey": "",
    }
    if provider in SECRETS_FIELDS:
        secrets[SECRETS_FIELDS[provider]] = api_key.strip()
    payload = json.dumps(secrets, ensure_ascii=False, indent=2)

    config_dir.mkdir(parents=True, exist_ok=True)
    (config_dir / "secrets.json").write_text(payload, encoding="utf-8")

    SECRETS_REPO.parent.mkdir(parents=True, exist_ok=True)
    SECRETS_REPO.write_text(payload, encoding="utf-8")


def main() -> int:
    parser = argparse.ArgumentParser(description="Provision Voice2Text for your own profile and API key.")
    parser.add_argument("--name", required=True, help="Your name as shown in meetings (used as speaker label)")
    parser.add_argument(
        "--provider",
        choices=["anthropic", "openai", "gemini", "ollama"],
        default="anthropic",
        help="AI provider for answers (default: anthropic)",
    )
    parser.add_argument("--key", default="", help="API key for the provider (or set the matching env var)")
    parser.add_argument("--profile", default="", help=f"Path to your profile text file (default: {DEFAULT_PROFILE})")
    parser.add_argument("--locale", choices=["ja-JP", "en-US"], default="ja-JP", help="Meeting language (default: ja-JP)")
    args = parser.parse_args()

    api_key = args.key.strip()
    if not api_key and args.provider in KEY_ENV_VARS:
        api_key = os.environ.get(KEY_ENV_VARS[args.provider], "").strip()
    if not api_key and args.provider != "ollama":
        print(f"Error: no API key. Pass --key or set {KEY_ENV_VARS[args.provider]}.")
        return 1

    store = AppSettings()
    config_dir = store.config_dir
    config_dir.mkdir(parents=True, exist_ok=True)

    profile_source = Path(args.profile) if args.profile else DEFAULT_PROFILE
    if profile_source.is_file():
        shutil.copy2(profile_source, config_dir / "profile.txt")
        print(f"Profile copied to {config_dir / 'profile.txt'}")
    elif not (config_dir / "profile.txt").is_file():
        print(f"Warning: profile not found at {profile_source} — answers will rely on the meeting brief only.")

    profile = load_profile_text(config_dir)
    settings = {
        **DEFAULT_SETTINGS,
        "ai_provider": args.provider,
        "language": args.locale,
        "meeting_locale": args.locale,
        "show_romaji": args.locale == "ja-JP",
        "use_profile_reference": True,
        "your_speaker_name": args.name,
        "anthropic_api_key": "",
        "openai_api_key": "",
        "gemini_api_key": "",
        "google_api_key": "",
    }
    store.save_settings(settings)
    write_secrets(args.provider, api_key, config_dir)

    brief = {
        "title": MEETING_BRIEF_TITLE,
        "content": profile[:8000] if profile else "",
        "updated_at": None,
    }
    store.save_brief(brief)

    export = {
        "meetingBrief": {
            "title": brief["title"],
            "content": brief["content"][:12000],
            "updatedAt": 0,
        },
        "profileReference": profile,
        "useProfileReference": True,
        "syncSettings": {
            "aiProvider": args.provider,
            "meetingLocale": args.locale,
            "language": args.locale,
            "showRomaji": args.locale == "ja-JP",
            "autoAnswer": False,
            "yourSpeakerName": args.name,
        },
    }
    export_path = config_dir / "extension_import.json"
    export_path.write_text(json.dumps(export, ensure_ascii=False, indent=2), encoding="utf-8")

    IMPORT_REPO.parent.mkdir(parents=True, exist_ok=True)
    IMPORT_REPO.write_text(json.dumps(export, ensure_ascii=False, indent=2), encoding="utf-8")

    print(f"Local secrets: {SECRETS_REPO}")
    print(f"Settings saved to {store.settings_path}")
    print(f"Meeting brief saved to {store.brief_path}")
    print(f"Extension bundle: {IMPORT_REPO}")
    print("Reload the Chrome extension, or enter the API key directly in the extension's Settings page.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
