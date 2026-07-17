"""Locale helpers for Japanese/English meeting modes."""



from __future__ import annotations



import re



CJK_RE = re.compile(r"[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]")



EN_QUESTION_RE = re.compile(

    r"^(what|how|why|when|where|who|which|can you|could you|would you|"

    r"do you|did you|is there|are there|have you)\b",

    re.I,

)

JA_QUESTION_RE = re.compile(

    r"(ですか|でしょうか|ませんか|ますか|かな[？?]?|か[？?]?|教えて|聞きたい|お聞き|ご存知|いかがでしょうか|でしょうかね)$"

)

JA_IMPLICIT_QUESTION_RE = re.compile(

    r"(教えて|聞かせて|お聞きしたい|伺いたい|確認したい|どう(?:思|考え)|いかがでしょう|わかりますか|可能ですか|できますか)"

)





def is_cjk_text(text: str) -> bool:

    return bool(CJK_RE.search(text or ""))





def is_japanese_locale(locale: str) -> bool:

    return (locale or "").lower().startswith("ja")





def resolve_meeting_locale(settings: dict) -> str:

    return settings.get("meeting_locale") or settings.get("language") or "en-US"





def is_usable_transcript_line(text: str) -> bool:

    if not text or len(text) > 300:

        return False

    if re.search(

        r"microphone (permission denied|unavailable)|could not start microphone|speech recognition is not supported",

        text,

        re.I,

    ):

        return False

    if is_cjk_text(text):

        return len(text) <= 150

    return len(text.split()) <= 50





def is_question(text: str, locale: str = "en-US") -> bool:

    if not text:

        return False

    if "?" in text or "？" in text:

        return True

    trimmed = text.strip()

    if is_japanese_locale(locale):

        return bool(JA_QUESTION_RE.search(trimmed) or JA_IMPLICIT_QUESTION_RE.search(trimmed))

    return bool(EN_QUESTION_RE.match(trimmed))





def should_auto_answer(text: str, locale: str = "en-US") -> bool:

    if not (text or "").strip():

        return False

    if is_question(text, locale):

        return True

    trimmed = text.strip()

    if is_japanese_locale(locale):

        return bool(JA_IMPLICIT_QUESTION_RE.search(trimmed))

    return bool(

        re.match(

            r"^(tell me|let me know|i(?:'d| would) like to know|can you explain|please explain|could you explain)",

            trimmed,

            re.I,

        )

    )





def _normalize_speaker_name(speaker: str) -> str:

    return re.sub(r"[（(][^）)]*[）)]", "", speaker or "").strip()





def get_other_speaker_lines(lines: list[dict[str, str]], your_name: str = "You") -> list[dict[str, str]]:

    your_norm = _normalize_speaker_name(your_name)

    your_pattern = re.compile(f"^{re.escape(your_norm)}$", re.I)

    result = []

    for line in lines:

        speaker = _normalize_speaker_name(line.get("speaker", ""))

        if your_pattern.match(speaker):

            continue

        if is_usable_transcript_line(line.get("text", "")):

            result.append(line)

    return result





def _build_topic_context(others: list[dict[str, str]], end_index: int) -> str:

    start = max(0, end_index - 3)

    return "\n".join(f"{line['speaker']}: {line['text']}" for line in others[start : end_index + 1])





def classify_customer_turn(text: str, locale: str = "en-US") -> str:

    if is_question(text, locale):

        return "question"

    t = (text or "").strip()

    if not t:

        return "statement"

    if is_closing_turn(t, locale):

        return "closing"

    if is_greeting_turn(t, locale):

        return "greeting"

    if is_japanese_locale(locale):

        if re.match(r"^(こんにちは|おはよう|ありがとう|了解|承知|わかりました|失礼|よろしく)", t):

            return "greeting"

        if re.search(

            r"(説明|ご説明|について|状況|背景|経緯|方針|概要|内容|目的|機能|サービス|件|とは|意味|プロジェクト|案件)",

            t,

        ):

            return "explanation"

        if re.search(r"(ますが|ですが|ので|ため|によって|しまして|と思|という|といった)", t):

            return "explanation"

    else:

        if re.match(r"^(hi|hello|thanks|thank you|okay|got it|good morning)", t, re.I):

            return "greeting"

        if re.search(

            r"(explain|describing|overview|background|context|situation|project|feature|about our|regarding)",

            t,

            re.I,

        ):

            return "explanation"

    return "statement"





def find_latest_customer_turn(

    lines: list[dict[str, str]],

    your_name: str = "You",

    locale: str = "en-US",

    *,

    prefer_question: bool = False,

) -> dict[str, str] | None:

    others = get_other_speaker_lines(lines, your_name)

    if not others:

        return None



    if not prefer_question:

        last = others[-1]

        return {

            "speaker": last["speaker"],

            "question": last["text"],

            "turnType": classify_customer_turn(last["text"], locale),

            "topicContext": _build_topic_context(others, len(others) - 1),

        }



    for i in range(len(others) - 1, -1, -1):

        line = others[i]

        if is_question(line["text"], locale):

            return {

                "speaker": line["speaker"],

                "question": line["text"],

                "turnType": "question",

                "topicContext": _build_topic_context(others, i),

            }



    last = others[-1]

    return {

        "speaker": last["speaker"],

        "question": last["text"],

        "turnType": classify_customer_turn(last["text"], locale),

        "topicContext": _build_topic_context(others, len(others) - 1),

    }





def find_latest_other_question(

    lines: list[dict[str, str]],

    your_name: str = "You",

    locale: str = "en-US",

) -> dict[str, str] | None:

    return find_latest_customer_turn(lines, your_name, locale, prefer_question=False)





def normalize_for_compare(text: str) -> str:

    raw = (text or "").strip()

    if is_cjk_text(raw):

        return re.sub(r"[\s.,!?。？、！「」『』（）()]+", "", raw)

    return re.sub(r"[^\w\s]", "", re.sub(r"\s+", " ", raw.lower()))





def overlap_ratio(a: str, b: str) -> float:

    norm_a = normalize_for_compare(a)

    norm_b = normalize_for_compare(b)

    if not norm_a or not norm_b:

        return 0.0



    if is_cjk_text(a) or is_cjk_text(b):

        grams_a = {norm_a[i : i + 2] for i in range(max(0, len(norm_a) - 1))}

        if len(norm_a) == 1:

            grams_a.add(norm_a)

        shared = 0

        for i in range(max(0, len(norm_b) - 1)):

            if norm_b[i : i + 2] in grams_a:

                shared += 1

        if len(norm_a) == 1 and norm_a in norm_b:

            shared += 1

        denom = max(1, min(len(grams_a), max(1, len(norm_b) - 1)))

        return shared / denom



    words_a = {w for w in norm_a.split() if len(w) > 2}

    words_b = {w for w in norm_b.split() if len(w) > 2}

    if not words_a or not words_b:

        return 0.0

    shared = sum(1 for w in words_a if w in words_b)

    return shared / min(len(words_a), len(words_b))





def split_sentences(text: str) -> list[str]:

    if is_cjk_text(text):

        return [s.strip() for s in re.split(r"(?<=[。！？!?])\s*", text or "") if s.strip()]

    return [s.strip() for s in re.split(r"(?<=[.!?])\s+", text or "") if s.strip()]


JA_GREETING_RE = re.compile(
    r"^(おはようございます|こんにちは|こんばんは|初めまして|はじめまして|ありがとうございます|よろしくお願いいたします|よろしくお願いします|失礼します)"
)
EN_GREETING_RE = re.compile(
    r"^(good morning|good afternoon|good evening|hello|hi|nice to meet you|thank you|thanks|appreciate it)",
    re.I,
)
JA_CLOSING_RE = re.compile(
    r"(本日はありがとうございました|ありがとうございました|どうぞよろしくお願いいたします|どうぞよろしくお願いします|失礼いたします|失礼します|またご連絡|また連絡|ご検討|引き続きよろしく)"
)
EN_CLOSING_RE = re.compile(
    r"(thank you for your time|thanks for your time|have a nice day|have a good day|i look forward to|look forward to hearing from you|best regards|talk soon|speak soon)",
    re.I,
)
SELF_INTRO_REQUEST_RE = re.compile(
    r"(自己紹介|経歴を|経歴について|バックグラウンド|tell me about yourself|walk me through your (background|experience)|introduce yourself)",
    re.I,
)


def is_greeting_turn(text: str, locale: str = "en-US") -> bool:
    trimmed = (text or "").strip()
    if not trimmed:
        return False
    return bool(JA_GREETING_RE.match(trimmed) if is_japanese_locale(locale) else EN_GREETING_RE.match(trimmed))


def is_closing_turn(text: str, locale: str = "en-US") -> bool:
    trimmed = (text or "").strip()
    if not trimmed:
        return False
    return bool(JA_CLOSING_RE.search(trimmed) if is_japanese_locale(locale) else EN_CLOSING_RE.search(trimmed))


def is_self_introduction_request(text: str) -> bool:
    return bool(SELF_INTRO_REQUEST_RE.search(text or ""))


def find_latest_answer_target(
    lines: list[dict[str, str]],
    your_name: str = "You",
    locale: str = "en-US",
) -> dict[str, str] | None:
    others = get_other_speaker_lines(lines, your_name)
    if not others:
        return None

    latest = others[-1]
    latest_type = classify_customer_turn(latest["text"], locale)
    latest_speaker = _normalize_speaker_name(latest["speaker"])
    same_speaker_lines = [line for line in others if _normalize_speaker_name(line["speaker"]) == latest_speaker]

    if latest_type in ("greeting", "closing"):
        return {
            "speaker": latest["speaker"],
            "question": latest["text"],
            "turnType": latest_type,
            "topicContext": _build_topic_context(others, len(others) - 1),
        }

    for i in range(len(same_speaker_lines) - 1, -1, -1):
        line = same_speaker_lines[i]
        if is_question(line["text"], locale):
            original_index = next(
                (
                    idx
                    for idx in range(len(others) - 1, -1, -1)
                    if _normalize_speaker_name(others[idx]["speaker"]) == latest_speaker
                    and others[idx]["text"] == line["text"]
                ),
                len(others) - 1,
            )
            return {
                "speaker": line["speaker"],
                "question": line["text"],
                "turnType": "question",
                "topicContext": _build_topic_context(others, original_index),
            }

    return {
        "speaker": latest["speaker"],
        "question": latest["text"],
        "turnType": latest_type,
        "topicContext": _build_topic_context(others, len(others) - 1),
    }

