"""Romaji post-processing for Japanese answers."""

from __future__ import annotations

import json
import re

MARKER_RE = re.compile(r"【\s*(Q[_\-\s]?EN|JA|ROMAJI|EN|日本語|ローマ字)\s*】", re.I)
SECTION_MARKER_RE = re.compile(r"【\s*(Q[_\-\s]?EN|JA|ROMAJI|EN)\s*】", re.I)
GLOSS_PAREN_RE = re.compile(r"[（(][^）)]*[A-Za-z]{2,}[^）)]*[）)]")
ENGLISH_LINE_RE = re.compile(r"^[^\u3040-\u30ff\u4e00-\u9fff]*[A-Za-z]{4,}[^\u3040-\u30ff\u4e00-\u9fff]*$")
LABEL_LINE_RE = re.compile(r"^(translation|english|meaning|訳|意味|訳語)[:：]", re.I)

ONES = ["", "ichi", "ni", "san", "yon", "go", "roku", "nana", "hachi", "kyuu"]

MONTH_ROMAJI = [
    "",
    "ichigatsu",
    "nigatsu",
    "sangatsu",
    "shigatsu",
    "gogatsu",
    "rokugatsu",
    "shichigatsu",
    "hachigatsu",
    "kugatsu",
    "juugatsu",
    "juuichigatsu",
    "juunigatsu",
]

DAY_ROMAJI = [
    "",
    "tsuitachi",
    "futsuka",
    "mikka",
    "yokka",
    "itsuka",
    "muika",
    "nanoka",
    "youka",
    "kokonoka",
    "tooka",
    "juuichinichi",
    "juuninichi",
    "juusannichi",
    "juuyokka",
    "juugonichi",
    "juurokunichi",
    "juushichinichi",
    "juuhachinichi",
    "juukonichi",
    "hatsuka",
    "nijuuichinichi",
    "nijuuninichi",
    "nijuusannichi",
    "nijuuyokka",
    "nijuugonichi",
    "nijuurokunichi",
    "nijuushichinichi",
    "nijuuhachinichi",
    "nijuukonichi",
    "sanjuunichi",
    "sanjuuichinichi",
]


def _number_to_romaji(n: int) -> str:
    if n < 0:
        return str(n)
    if n < 10:
        return ONES[n]
    if n < 100:
        tens, ones = divmod(n, 10)
        head = "juu" if tens == 1 else f"{ONES[tens]}juu"
        return f"{head}{ONES[ones]}" if ones else head
    return str(n)


def _year_to_romaji(year: int) -> str:
    if year < 1 or year > 9999:
        return str(year)
    sen, rem = divmod(year, 1000)
    hyaku, rem = divmod(rem, 100)
    juu, ichi = divmod(rem, 10)
    parts: list[str] = []
    if sen:
        if sen == 1:
            parts.append("sen")
        elif sen == 3:
            parts.append("sanzen")
        elif sen == 8:
            parts.append("hassen")
        else:
            parts.append(f"{ONES[sen]}sen")
    if hyaku:
        if hyaku == 1:
            parts.append("hyaku")
        elif hyaku == 3:
            parts.append("sanbyaku")
        elif hyaku == 6:
            parts.append("roppyaku")
        elif hyaku == 8:
            parts.append("happyaku")
        else:
            parts.append(ONES[hyaku])
            parts.append("hyaku")
    if juu:
        if juu == 1:
            parts.append("juu")
        else:
            parts.append(ONES[juu])
            parts.append("juu")
    if ichi:
        parts.append(ONES[ichi])
    return f"{' '.join(parts)} nen"


def _month_to_romaji(month: int) -> str:
    if 1 <= month <= 12:
        return MONTH_ROMAJI[month]
    return f"{_number_to_romaji(month)}gatsu"


def _day_to_romaji(day: int) -> str:
    if 1 <= day <= 31:
        return DAY_ROMAJI[day]
    return f"{_number_to_romaji(day)}nichi"


def phoneticize_dates_in_romaji(text: str) -> str:
    if not text:
        return ""

    def full_date(m: re.Match[str]) -> str:
        y, mo, d = m.group(1), m.group(2), m.group(3)
        return f"{_year_to_romaji(int(y))} {_month_to_romaji(int(mo))} {_day_to_romaji(int(d))}"

    out = text
    out = re.sub(r"(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日", full_date, out)
    out = re.sub(
        r"(\d{4})\s*年\s*(\d{1,2})\s*月",
        lambda m: f"{_year_to_romaji(int(m.group(1)))} {_month_to_romaji(int(m.group(2)))}",
        out,
    )
    out = re.sub(r"(\d{4})\s*年", lambda m: _year_to_romaji(int(m.group(1))), out)
    out = re.sub(
        r"(\d{1,2})\s*月\s*(\d{1,2})\s*日",
        lambda m: f"{_month_to_romaji(int(m.group(1)))} {_day_to_romaji(int(m.group(2)))}",
        out,
    )
    out = re.sub(r"(\d{1,2})\s*月", lambda m: _month_to_romaji(int(m.group(1))), out)
    out = re.sub(r"(\d{1,2})\s*日", lambda m: _day_to_romaji(int(m.group(1))), out)
    out = re.sub(r"(\d{4})\s*nen\s*(\d{1,2})\s*gatsu\s*(\d{1,2})\s*nichi", full_date, out, flags=re.I)
    out = re.sub(
        r"(\d{4})\s*nen\s*(\d{1,2})\s*gatsu",
        lambda m: f"{_year_to_romaji(int(m.group(1)))} {_month_to_romaji(int(m.group(2)))}",
        out,
        flags=re.I,
    )
    out = re.sub(r"(\d{4})\s*nen", lambda m: _year_to_romaji(int(m.group(1))), out, flags=re.I)
    out = re.sub(
        r"(\d{1,2})\s*gatsu\s*(\d{1,2})\s*nichi",
        lambda m: f"{_month_to_romaji(int(m.group(1)))} {_day_to_romaji(int(m.group(2)))}",
        out,
        flags=re.I,
    )
    out = re.sub(r"(\d{1,2})\s*gatsu", lambda m: _month_to_romaji(int(m.group(1))), out, flags=re.I)
    out = re.sub(r"(\d{1,2})\s*nichi", lambda m: _day_to_romaji(int(m.group(1))), out, flags=re.I)
    return re.sub(r"\s+", " ", out).strip()


def _strip_glosses_from_japanese(ja: str) -> str:
    text = MARKER_RE.sub("", ja or "").strip()
    lines: list[str] = []
    for line in text.splitlines():
        cleaned = GLOSS_PAREN_RE.sub("", line)
        cleaned = re.sub(r"\s*[—–-]\s*[A-Za-z].*$", "", cleaned)
        cleaned = re.sub(r"\s*\([^)]*[A-Za-z]{3,}[^)]*\)", " ", cleaned).strip()
        if not cleaned:
            continue
        if LABEL_LINE_RE.match(cleaned):
            continue
        if ENGLISH_LINE_RE.match(cleaned):
            continue
        if re.search(r"[\u3040-\u30ff\u4e00-\u9fff]", cleaned):
            lines.append(cleaned)
    return "\n".join(lines).strip()


def _sanitize_romaji_text(romaji: str) -> str:
    text = MARKER_RE.sub("", romaji or "").strip()
    if not text:
        return ""
    kept: list[str] = []
    for line in text.splitlines():
        cleaned = GLOSS_PAREN_RE.sub("", line)
        cleaned = re.sub(r"\s*\([^)]*[A-Za-z]{4,}[^)]*\)", "", cleaned).strip()
        if not cleaned or LABEL_LINE_RE.match(cleaned):
            continue
        if re.search(r"\b(the|and|meaning|translation|english|because|which|that|this)\b", cleaned, re.I):
            continue
        kept.append(cleaned)
    out = phoneticize_dates_in_romaji(re.sub(r"\s+", " ", " ".join(kept)).strip())
    if re.search(r"[\u3040-\u30ff\u4e00-\u9fff]", out):
        out = re.sub(r"[\u3040-\u30ff\u4e00-\u9fff]", "", out)
        out = re.sub(r"\s+", " ", out).strip()
    return out


def extract_streaming_romaji(partial: str) -> str:
    match = re.search(r"【ROMAJI】\s*([\s\S]*?)(?=【\s*EN\s*】|$)", partial or "", re.I)
    if match:
        return _sanitize_romaji_text(match.group(1))
    return ""


def extract_romaji_for_display(raw: str, romaji: str = "") -> str:
    text = (raw or "").strip()
    if text and not re.search(r"[\u3040-\u30ff\u4e00-\u9fff]", text) and not re.search(r"【", text):
        if re.search(r"[a-zA-Z]", text):
            return _sanitize_romaji_text(text)
    if re.search(r"【\s*(JA|ROMAJI)", text, re.I):
        parsed = parse_japanese_answer(text)
        display = _sanitize_romaji_text(parsed[1])
        if display:
            return display
    _, prepared = prepare_japanese_display(text, romaji)
    display = _sanitize_romaji_text(prepared)
    if not display:
        display = _sanitize_romaji_text(parse_japanese_answer(text)[1])
    return display


def sanitize_japanese_text(ja: str) -> str:
    return _strip_glosses_from_japanese(ja)


def parse_answer_sections(raw: str) -> dict[str, str]:
    """Parse a sectioned answer (【Q_EN】/【JA】/【ROMAJI】/【EN】) into a dict."""
    sections = {"q_en": "", "ja": "", "romaji": "", "en": ""}
    text = (raw or "").strip()
    if not text:
        return sections
    found = [
        (re.sub(r"[^A-Z]", "", m.group(1).upper()), m.start(), m.end())
        for m in SECTION_MARKER_RE.finditer(text)
    ]
    for i, (key, _start, end) in enumerate(found):
        body = text[end : found[i + 1][1] if i + 1 < len(found) else len(text)].strip()
        if key == "QEN":
            sections["q_en"] = body
        elif key == "JA":
            sections["ja"] = body
        elif key == "ROMAJI":
            sections["romaji"] = body
        elif key == "EN":
            sections["en"] = body
    return sections


def parse_japanese_answer(raw: str) -> tuple[str, str]:
    text = (raw or "").strip()
    if not text:
        return "", ""

    try:
        match = re.search(r"\{[\s\S]*\}", text)
        if match:
            parsed = json.loads(match.group(0))
            if parsed.get("ja"):
                return str(parsed["ja"]).strip(), str(parsed.get("romaji") or "").strip()
    except (json.JSONDecodeError, TypeError):
        pass

    marker_ja = re.search(r"【JA】\s*([\s\S]*?)(?=【ROMAJI】|【\s*EN\s*】|$)", text, re.I)
    marker_romaji = re.search(r"【ROMAJI】\s*([\s\S]*?)(?=【\s*EN\s*】|$)", text, re.I)
    if marker_ja or marker_romaji:
        ja = marker_ja.group(1).strip() if marker_ja else ""
        romaji = marker_romaji.group(1).strip() if marker_romaji else ""
        return ja, romaji

    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if len(lines) >= 2 and re.match(r"^[\(（]?romaji", lines[1], re.I):
        romaji = re.sub(r"^[\(（]?romaji[\)）]?:?\s*", "", " ".join(lines[1:]), flags=re.I)
        return lines[0], romaji.strip()

    return text, ""


def to_romaji(text: str) -> str:
    try:
        import pykakasi

        kks = pykakasi.kakasi()
        parts = []
        for item in kks.convert(text):
            piece = item.get("hepburn") or item.get("kana") or item.get("orig", "")
            if piece:
                parts.append(str(piece))
        return " ".join(parts).strip()
    except Exception:
        return ""


def ensure_romaji(ja: str, romaji: str) -> tuple[str, str]:
    clean_ja = sanitize_japanese_text((ja or "").strip())
    clean_romaji = _sanitize_romaji_text((romaji or "").strip())
    if not clean_ja:
        return "", ""
    if not clean_romaji:
        clean_romaji = to_romaji(clean_ja)
    clean_romaji = phoneticize_dates_in_romaji(clean_romaji)
    return clean_ja, clean_romaji


def prepare_japanese_display(raw_or_ja: str, romaji: str = "") -> tuple[str, str]:
    ja = raw_or_ja
    roma = romaji
    if romaji == "" and re.search(r"【\s*(JA|ROMAJI)", raw_or_ja or "", re.I):
        ja, roma = parse_japanese_answer(raw_or_ja)
    ja = sanitize_japanese_text(ja)
    roma = _sanitize_romaji_text(roma)
    ja, roma = ensure_romaji(ja, roma)
    return ja, _sanitize_romaji_text(roma)


def format_japanese_answer(ja: str, romaji: str, show_romaji: bool = True) -> str:
    display = extract_romaji_for_display(ja, romaji)
    if display:
        return display
    j, r = prepare_japanese_display(ja, romaji)
    return r if show_romaji and r else j
