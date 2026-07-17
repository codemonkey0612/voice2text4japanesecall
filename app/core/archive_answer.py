"""Validate cached Q&A before skipping live AI generation."""

from __future__ import annotations

import re

from core.locale_utils import is_self_introduction_request, normalize_for_compare, overlap_ratio
from core.romaji import extract_romaji_for_display

MIN_ROMAJI_LEN = 12
CJK_RE = re.compile(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]")
GENERIC_INTRO_MARKERS = (
    "to moushimasu",
    "to iimasu",
    "jiko shoukai",
    "sen kyuu hyaku",
    "umare",
    "shusshin",
)


def looks_like_generic_self_introduction(romaji: str) -> bool:
    text = (romaji or "").lower()
    if len(text) < 80:
        return False
    hits = sum(1 for marker in GENERIC_INTRO_MARKERS if marker in text)
    return hits >= 2


def is_valid_archive_answer(question_text: str, answer_text: str) -> bool:
    question = (question_text or "").strip()
    answer = (answer_text or "").strip()
    if not question or not answer:
        return False

    romaji = extract_romaji_for_display(answer)
    if not romaji or len(romaji) < MIN_ROMAJI_LEN:
        return False
    if CJK_RE.search(romaji):
        return False

    q_key = normalize_for_compare(question)
    a_key = normalize_for_compare(romaji)
    if q_key and a_key and q_key == a_key:
        return False
    if overlap_ratio(question, romaji) >= 0.92:
        return False
    if not is_self_introduction_request(question) and looks_like_generic_self_introduction(romaji):
        return False

    return True
