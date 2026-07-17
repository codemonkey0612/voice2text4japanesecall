"""AI answer generation with Japanese/romaji support and streaming."""

from __future__ import annotations

import json
import re
from collections.abc import Callable, Iterator
from typing import Any

import requests

from core.locale_utils import (
    is_japanese_locale,
    is_question,
    normalize_for_compare,
    overlap_ratio,
    resolve_meeting_locale,
    split_sentences,
)
from core.profile_loader import build_brief_with_profile
from core.question_utils import (
    build_response_instruction,
    is_interview_question,
    is_technical_question,
    max_tokens_for_turn,
)
from core.romaji import (
    extract_romaji_for_display,
    extract_streaming_romaji,
    format_japanese_answer,
    parse_answer_sections,
    parse_japanese_answer,
    prepare_japanese_display,
)
from core.secrets import resolve_api_key

TranscriptLine = dict[str, str]
Question = dict[str, str]

_prompt_cache: dict[str, Any] = {}

ANTHROPIC_MODEL = "claude-opus-4-8"
_KEYED_PROVIDERS = ("anthropic", "openai", "gemini")


def _resolve_user_name(settings: dict[str, Any]) -> str:
    return (settings.get("your_speaker_name") or "").strip()


def warm_answer_cache(settings: dict[str, Any], brief: dict[str, Any]) -> None:
    brief_title, brief_content = build_brief_with_profile(brief, settings)
    provider = settings.get("ai_provider") or "anthropic"
    api_key = ""
    if provider in _KEYED_PROVIDERS:
        api_key = resolve_api_key(provider, settings)
    system_message = build_system_message(brief_title, brief_content, settings)
    _prompt_cache.clear()
    _prompt_cache.update(
        {
            "settings": dict(settings),
            "brief_title": brief_title,
            "brief_content": brief_content,
            "system_message": system_message,
            "provider": provider,
            "api_key": api_key,
        }
    )
    if api_key and provider == "openai":
        try:
            requests.get(
                "https://api.openai.com/v1/models",
                headers={"Authorization": f"Bearer {api_key}"},
                timeout=3,
            )
        except requests.RequestException:
            pass


def _get_prompt_cache(settings: dict[str, Any], brief: dict[str, Any]) -> dict[str, Any]:
    if _prompt_cache.get("brief_content") and _prompt_cache.get("system_message"):
        return _prompt_cache
    warm_answer_cache(settings, brief)
    return _prompt_cache


def extract_your_statements(transcript: list[TranscriptLine], your_name: str = "You") -> list[str]:
    your_pattern = re.compile(f"^{re.escape(your_name.strip())}$", re.I)
    return [
        line["text"].strip()
        for line in transcript
        if your_pattern.match(line.get("speaker", "")) and line.get("text", "").strip()
    ]


def question_asks_for_repeat(question: str, locale: str) -> bool:
    if is_japanese_locale(locale):
        return bool(re.search(r"(繰り返|もう一度|言い直|聞き取|もう一回|復唱)", question or ""))
    q = (question or "").lower()
    return bool(
        re.search(
            r"\b(repeat|again|restat|clarify|what did you say|can you say that|one more time)\b",
            q,
        )
    )


def remove_repeated_sentences(answer: str, prior_statements: list[str], allow_repeat: bool) -> str:
    if allow_repeat or not prior_statements:
        return answer

    sentences = split_sentences(answer)
    if not sentences:
        return answer

    kept: list[str] = []
    for sentence in sentences:
        is_repeat = False
        for prior in prior_statements:
            norm = normalize_for_compare(sentence)
            prior_norm = normalize_for_compare(prior)
            if not prior_norm or not norm:
                continue
            if norm == prior_norm or prior_norm in norm or norm in prior_norm:
                is_repeat = True
                break
            if overlap_ratio(sentence, prior) >= 0.65:
                is_repeat = True
                break
        if not is_repeat:
            kept.append(sentence)

    if not kept:
        return answer
    joiner = "" if any(re.search(r"[\u3040-\u9fff]", s) for s in kept) else " "
    return joiner.join(kept)


def _extract_urls(text: str) -> list[str]:
    return list(dict.fromkeys(re.findall(r"https?://[^\s<>\"']+", text or "", re.I)))


def _build_company_context_block(brief_content: str, question_text: str = "") -> str:
    urls = _extract_urls(brief_content) + _extract_urls(question_text)
    urls = list(dict.fromkeys(urls))
    if not urls:
        return ""
    lines = "\n".join(f"{i + 1}. {u}" for i, u in enumerate(urls))
    return f"""COMPANY / JOB LINKS (analyze role fit vs profile — tailor the spoken answer):
{lines}
- Infer the company's industry, product, and likely role expectations from the URL context.
- Connect the user's documented experience from the profile/brief to what this company likely needs.
- Do not invent company facts not implied by the link or brief."""


def _build_timing_context_block(locale: str) -> str:
    from datetime import datetime

    now = datetime.now()
    hour = now.hour
    if is_japanese_locale(locale):
        day_part = (
            "morning (ohayou gozaimasu timing)"
            if hour < 11
            else "daytime/afternoon (konnichiwa timing)"
            if hour < 17
            else "evening (konbanwa / shitsurei itashimasu timing)"
        )
    else:
        day_part = "morning" if hour < 11 else "afternoon" if hour < 17 else "evening"
    return (
        f"CURRENT TIMING:\n"
        f"- Local time now: {now.strftime('%Y-%m-%d %H:%M')}\n"
        f"- If the customer turn is a greeting or closing, match the timing naturally ({day_part}).\n"
        f"- Do not add a greeting or closing unless the customer's current turn calls for it."
    )


def build_system_message(
    brief_title: str,
    brief_content: str,
    settings: dict[str, Any],
    question_text: str = "",
) -> str:
    locale = resolve_meeting_locale(settings)
    japanese = is_japanese_locale(locale)
    show_romaji = settings.get("show_romaji", True)
    brief_section = (
        f"MEETING: {brief_title}\n{brief_content}" if brief_title else brief_content
    )
    company_block = _build_company_context_block(brief_content, question_text)
    timing_block = _build_timing_context_block(locale)

    if japanese:
        language_block = (
            "ANSWER FORMAT (strict — output these four sections in this exact order, nothing else):\n"
            "【Q_EN】\n<one- or two-sentence natural English translation of the customer's latest turn. English only.>\n"
            "【JA】\n<spoken Japanese only — the full answer>\n"
            "【ROMAJI】\n<COMPLETE Hepburn phonetic reading of the ENTIRE 【JA】 answer — the user reads this aloud>\n"
            "【EN】\n<natural English translation of the 【JA】 answer. English only.>\n\n"
            "ROMAJI RULES (critical):\n"
            "- 100% Latin letters (a-z), spaces, and basic punctuation ONLY in 【ROMAJI】.\n"
            "- ZERO kanji, hiragana, or katakana in 【ROMAJI】.\n"
            "- Every word syllable-by-syllable in Hepburn.\n"
            "- Loanwords as phonetic romaji (ee ai ejento, raggu shisutemu).\n"
            "- Numbers and dates phonetically (rokujuu pacento).\n\n"
            "【JA】 RULES:\n"
            "- Natural JLPT N1 business Japanese (です・ます調).\n"
            "- NO English words, glosses, or meanings in 【JA】.\n"
            "- Facts about the user come only from profile/brief; general-knowledge and casual topics may draw on your own knowledge."
        )
    else:
        language_block = (
            "Answer in clear professional English. Facts about the user come only from profile/brief; "
            "general-knowledge and casual topics may draw on your own knowledge."
        )

    user_name = _resolve_user_name(settings)
    user_ref = f"{user_name} (the user)" if user_name else "the user"

    return f"""You are the live meeting assistant for {user_ref} in interviews and client calls.

PROFILE AND BRIEF (source of truth for facts about the user — never contradict it):
{brief_section}
{("\n" + company_block) if company_block else ""}

RESPONSE RULES:
- Understand what the customer just said — question, explanation, or statement — and respond to THAT topic.
- SCOPE: answer ANY question the customer asks — technical, professional, general knowledge, personal, or casual life topics. Never refuse, deflect, or say the topic is outside the brief.
- FACTS ABOUT THE USER (career history, projects, skills, availability, rates): use only the profile/brief; never invent or embellish verifiable claims about the user.
- GENERAL / TECHNICAL KNOWLEDGE (how technology works, tools, industry practices, concepts, comparisons): answer accurately and confidently from your own knowledge, even when the brief does not cover it.
- PERSONAL / LIFE topics (hobbies, daily life, small talk): reply naturally and briefly. Prefer profile facts; when the profile is silent, give a modest, ordinary answer that stays consistent with the profile and with earlier answers in this meeting.
- The personal profile is reference material only. Never default to a self-introduction unless the customer explicitly asks for self-introduction, background, or career summary.
- QUESTIONS: answer directly and completely; length fits the question.
- EXPLANATIONS / GENERAL REMARKS: respond naturally as in live dialogue — acknowledge, add relevant value from profile, keep momentum. Do not force Q&A format.
- GREETINGS: respond with an appropriate greeting for the current time of day only when the customer is greeting you.
- CLOSINGS: if the customer is ending the conversation, generate an appropriate thank-you / closing reply and acknowledge next steps mentioned in the transcript.
- Interview questions: complete, structured, confident — address the intent behind the question.
- Technical topics: accurate detail with concrete stack, architecture, steps, and outcomes from profile.
- Behavioral questions: specific examples with role, action, result.
- Vary sentence openings and structure across turns; avoid repetitive templates.
- Never artificially shorten to one sentence. Never pad with irrelevant content.
- Do NOT repeat points already stated in the meeting unless asked to clarify.
- Use the customer's recent descriptions as context for the answer, but anchor the reply to the current customer's latest intent.
- No preamble, labels outside the required format, or quotes.

{timing_block}

{language_block}"""


def build_user_message(
    transcript: list[TranscriptLine],
    question: Question,
    settings: dict[str, Any],
) -> str:
    your_name = _resolve_user_name(settings) or "You"
    locale = resolve_meeting_locale(settings)
    recent_yours = extract_your_statements(transcript, your_name)[-4:]
    yours = " | ".join(recent_yours) if recent_yours else "(none)"
    ctx = "\n".join(f"{line['speaker']}: {line['text']}" for line in transcript[-8:])
    q = question.get("question", "")
    turn_type = question.get("turnType") or ("question" if is_question(q, locale) else "statement")
    topic_context = question.get("topicContext") or q
    instruction = build_response_instruction(q, turn_type, locale)
    turn_label = (
        "QUESTION"
        if turn_type == "question"
        else "CLOSING"
        if turn_type == "closing"
        else "EXPLANATION"
        if turn_type == "explanation"
        else "REMARK"
    )

    return f"""ALREADY SAID in this meeting (avoid repeating verbatim unless clarifying):
{yours}

RECENT TRANSCRIPT:
{ctx}

CUSTOMER {turn_label} from {question['speaker']}:
{q}

RECENT TOPIC FROM CUSTOMER:
{topic_context}

INSTRUCTION: {instruction}

CRITICAL FOCUS:
- Answer the CURRENT customer's latest intent, not a generic self-introduction.
- Use career history only as supporting evidence when it helps this exact turn.
- If they asked for self-introduction or career summary, then and only then give it.
- If they are greeting, greet back appropriately for the time.
- If they are closing, reply with an appropriate closing and next-step acknowledgement."""


def build_prompt(
    transcript: list[TranscriptLine],
    question: Question,
    brief_title: str,
    brief_content: str,
    settings: dict[str, Any],
) -> str:
    """Legacy single prompt — prefer system/user split via build_system_message."""
    return (
        f"{build_system_message(brief_title, brief_content, settings)}\n\n"
        f"{build_user_message(transcript, question, settings)}"
    )


def _finalize_answer(
    raw: str,
    settings: dict[str, Any],
    recent_yours: list[str],
    allow_repeat: bool,
) -> str:
    answer = (raw or "").strip()
    if not answer:
        raise ValueError("No answer generated")

    if is_japanese_locale(resolve_meeting_locale(settings)):
        sections = parse_answer_sections(answer)
        ja, romaji = parse_japanese_answer(answer)
        ja_body = remove_repeated_sentences(sections["ja"] or ja or answer, recent_yours, allow_repeat)
        romaji_source = sections["romaji"] or romaji
        rebuilt = (
            f"【JA】\n{ja_body}\n【ROMAJI】\n{romaji_source}" if romaji_source else f"【JA】\n{ja_body}"
        )
        display = extract_romaji_for_display(rebuilt)
        if not display.strip():
            raise ValueError("No romaji pronunciation generated")

        # Canonical sectioned answer: UI parses this for translation + pronunciation.
        parts = []
        q_en = re.sub(r"【[^】]*】", "", sections["q_en"]).strip()
        en = re.sub(r"【[^】]*】", "", sections["en"]).strip()
        if q_en:
            parts.append(f"【Q_EN】\n{q_en}")
        parts.append(f"【JA】\n{ja_body}")
        parts.append(f"【ROMAJI】\n{display}")
        if en:
            parts.append(f"【EN】\n{en}")
        return "\n".join(parts)

    return answer


def generate_answer(
    transcript: list[TranscriptLine],
    question: Question,
    settings: dict[str, Any],
    brief: dict[str, Any],
) -> str:
    ctx = _get_prompt_cache(settings, brief)
    brief_title = ctx["brief_title"]
    brief_content = ctx["brief_content"]
    if not brief_content:
        raise ValueError("Save your meeting brief before generating an answer.")

    your_name = _resolve_user_name(settings) or "You"
    your_statements = extract_your_statements(transcript, your_name)
    recent_yours = your_statements[-4:]
    allow_repeat = question_asks_for_repeat(
        question.get("question", ""), resolve_meeting_locale(settings)
    )
    system_message = build_system_message(
        brief_title, brief_content, settings, question.get("question", "")
    )
    user_message = build_user_message(transcript[-8:], question, settings)
    locale = resolve_meeting_locale(settings)
    q_text = question.get("question", "")
    turn_type = question.get("turnType") or ("question" if is_question(q_text, locale) else "statement")
    max_tokens = max_tokens_for_turn(q_text, turn_type)
    if is_japanese_locale(locale):
        max_tokens = round(max_tokens * 1.8)  # Q_EN + JA + ROMAJI + EN sections
    provider = ctx.get("provider") or settings.get("ai_provider") or "anthropic"

    if provider == "anthropic":
        api_key = ctx.get("api_key") or resolve_api_key("anthropic", settings)
        if not api_key:
            raise ValueError("No Anthropic API key configured. Add it in Settings.")
        raw = _call_anthropic(api_key, system_message, user_message, max_tokens, stream=False)
    elif provider == "openai":
        api_key = ctx.get("api_key") or resolve_api_key("openai", settings)
        if not api_key:
            raise ValueError("No OpenAI API key configured. Add it in Settings.")
        raw = _call_openai(api_key, system_message, user_message, max_tokens, stream=False)
    elif provider == "ollama":
        raw = _call_ollama(
            settings.get("ollama_url") or "http://localhost:11434",
            settings.get("ollama_model") or "qwen3:4b",
            f"{system_message}\n\n{user_message}",
            max_tokens,
            stream=False,
        )
    else:
        api_key = ctx.get("api_key") or resolve_api_key("gemini", settings)
        if not api_key:
            raise ValueError("No Gemini API key configured. Add it in Settings.")
        raw = _call_gemini(
            api_key, f"{system_message}\n\n{user_message}", max_tokens, stream=False
        )

    return _finalize_answer(raw, settings, recent_yours, allow_repeat)


def generate_answer_stream(
    transcript: list[TranscriptLine],
    question: Question,
    settings: dict[str, Any],
    brief: dict[str, Any],
    on_chunk: Callable[[str], None] | None = None,
) -> str:
    ctx = _get_prompt_cache(settings, brief)
    brief_title = ctx["brief_title"]
    brief_content = ctx["brief_content"]
    if not brief_content:
        raise ValueError("Save your meeting brief before generating an answer.")

    your_name = _resolve_user_name(settings) or "You"
    your_statements = extract_your_statements(transcript, your_name)
    recent_yours = your_statements[-4:]
    allow_repeat = question_asks_for_repeat(
        question.get("question", ""), resolve_meeting_locale(settings)
    )
    system_message = build_system_message(
        brief_title, brief_content, settings, question.get("question", "")
    )
    user_message = build_user_message(transcript[-8:], question, settings)
    locale = resolve_meeting_locale(settings)
    q_text = question.get("question", "")
    turn_type = question.get("turnType") or ("question" if is_question(q_text, locale) else "statement")
    max_tokens = max_tokens_for_turn(q_text, turn_type)
    if is_japanese_locale(locale):
        max_tokens = round(max_tokens * 1.8)  # Q_EN + JA + ROMAJI + EN sections
    provider = ctx.get("provider") or settings.get("ai_provider") or "anthropic"

    chunks: list[str] = []

    def emit(delta: str) -> None:
        chunks.append(delta)
        if on_chunk:
            on_chunk(delta)

    if provider == "anthropic":
        api_key = ctx.get("api_key") or resolve_api_key("anthropic", settings)
        if not api_key:
            raise ValueError("No Anthropic API key configured. Add it in Settings.")
        for delta in _call_anthropic(api_key, system_message, user_message, max_tokens, stream=True):
            emit(delta)
    elif provider == "openai":
        api_key = ctx.get("api_key") or resolve_api_key("openai", settings)
        if not api_key:
            raise ValueError("No OpenAI API key configured. Add it in Settings.")
        for delta in _call_openai(api_key, system_message, user_message, max_tokens, stream=True):
            emit(delta)
    elif provider == "ollama":
        for delta in _call_ollama(
            settings.get("ollama_url") or "http://localhost:11434",
            settings.get("ollama_model") or "qwen3:4b",
            f"{system_message}\n\n{user_message}",
            max_tokens,
            stream=True,
        ):
            emit(delta)
    else:
        api_key = ctx.get("api_key") or resolve_api_key("gemini", settings)
        if not api_key:
            raise ValueError("No Gemini API key configured. Add it in Settings.")
        for delta in _call_gemini(
            api_key, f"{system_message}\n\n{user_message}", max_tokens, stream=True
        ):
            emit(delta)

    return _finalize_answer("".join(chunks), settings, recent_yours, allow_repeat)


def _anthropic_client(api_key: str):
    try:
        import anthropic
    except ImportError as exc:
        raise ValueError(
            "The 'anthropic' package is required for the Anthropic provider. Run: pip install anthropic"
        ) from exc
    return anthropic.Anthropic(api_key=api_key)


def _call_anthropic(
    api_key: str,
    system_message: str,
    user_message: str,
    max_tokens: int,
    stream: bool,
) -> str | Iterator[str]:
    if stream:
        return _stream_anthropic(api_key, system_message, user_message, max_tokens)

    client = _anthropic_client(api_key)
    response = client.messages.create(
        model=ANTHROPIC_MODEL,
        max_tokens=max_tokens,
        system=system_message,
        messages=[{"role": "user", "content": user_message}],
    )
    text = next((block.text for block in response.content if block.type == "text"), "").strip()
    if not text:
        raise ValueError("No answer generated")
    return text


def _stream_anthropic(
    api_key: str,
    system_message: str,
    user_message: str,
    max_tokens: int,
) -> Iterator[str]:
    client = _anthropic_client(api_key)
    with client.messages.stream(
        model=ANTHROPIC_MODEL,
        max_tokens=max_tokens,
        system=system_message,
        messages=[{"role": "user", "content": user_message}],
    ) as stream:
        for text in stream.text_stream:
            if text:
                yield text


def _call_gemini(api_key: str, prompt: str, max_tokens: int, stream: bool) -> str | Iterator[str]:
    if stream:
        return _stream_gemini(api_key, prompt, max_tokens)

    response = requests.post(
        f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key={api_key}",
        json={
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.35, "maxOutputTokens": max_tokens},
        },
        timeout=60,
        stream=False,
    )
    if not response.ok:
        err = response.json() if response.content else {}
        raise ValueError(err.get("error", {}).get("message") or "Gemini API request failed")
    data = response.json()
    text = data.get("candidates", [{}])[0].get("content", {}).get("parts", [{}])[0].get("text", "")
    text = (text or "").strip()
    if not text:
        raise ValueError("No answer generated")
    return text


def _stream_gemini(api_key: str, prompt: str, max_tokens: int) -> Iterator[str]:
    response = requests.post(
        f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:streamGenerateContent?alt=sse&key={api_key}",
        json={
            "contents": [{"parts": [{"text": prompt}]}],
            "generationConfig": {"temperature": 0.35, "maxOutputTokens": max_tokens},
        },
        timeout=90,
        stream=True,
    )
    if not response.ok:
        err = response.json() if response.content else {}
        raise ValueError(err.get("error", {}).get("message") or "Gemini API request failed")

    for line in response.iter_lines(decode_unicode=True):
        if not line or not line.startswith("data:"):
            continue
        payload = line[5:].strip()
        if not payload or payload == "[DONE]":
            continue
        try:
            data = json.loads(payload)
        except json.JSONDecodeError:
            continue
        for part in data.get("candidates", [{}])[0].get("content", {}).get("parts", []):
            text = part.get("text")
            if text:
                yield text


def _call_openai(
    api_key: str,
    system_message: str,
    user_message: str,
    max_tokens: int,
    stream: bool,
) -> str | Iterator[str]:
    if stream:
        return _stream_openai(api_key, system_message, user_message, max_tokens)

    response = requests.post(
        "https://api.openai.com/v1/chat/completions",
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        json={
            "model": "gpt-4o-mini",
            "messages": [
                {"role": "system", "content": system_message},
                {"role": "user", "content": user_message},
            ],
            "temperature": 0.35,
            "max_tokens": max_tokens,
        },
        timeout=60,
    )
    if not response.ok:
        err = response.json() if response.content else {}
        raise ValueError(err.get("error", {}).get("message") or "OpenAI API request failed")
    data = response.json()
    text = (data.get("choices", [{}])[0].get("message", {}).get("content") or "").strip()
    if not text:
        raise ValueError("No answer generated")
    return text


def _stream_openai(
    api_key: str,
    system_message: str,
    user_message: str,
    max_tokens: int,
) -> Iterator[str]:
    response = requests.post(
        "https://api.openai.com/v1/chat/completions",
        headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"},
        json={
            "model": "gpt-4o-mini",
            "messages": [
                {"role": "system", "content": system_message},
                {"role": "user", "content": user_message},
            ],
            "temperature": 0.35,
            "max_tokens": max_tokens,
            "stream": True,
        },
        timeout=90,
        stream=True,
    )
    if not response.ok:
        err = response.json() if response.content else {}
        raise ValueError(err.get("error", {}).get("message") or "OpenAI API request failed")

    for line in response.iter_lines(decode_unicode=True):
        if not line or not line.startswith("data:"):
            continue
        payload = line[5:].strip()
        if payload == "[DONE]":
            continue
        try:
            data = json.loads(payload)
        except json.JSONDecodeError:
            continue
        delta = data.get("choices", [{}])[0].get("delta", {}).get("content")
        if delta:
            yield delta


def _call_ollama(
    base_url: str, model: str, prompt: str, max_tokens: int, stream: bool
) -> str | Iterator[str]:
    if stream:
        return _stream_ollama(base_url, model, prompt, max_tokens)

    url = f"{base_url.rstrip('/')}/api/chat"
    try:
        response = requests.post(
            url,
            json={
                "model": model,
                "messages": [{"role": "user", "content": prompt}],
                "stream": False,
                "options": {"temperature": 0.35, "num_predict": max_tokens},
            },
            timeout=120,
        )
    except requests.RequestException as exc:
        raise ValueError(
            "Could not reach Ollama. Make sure Ollama is running (ollama serve) "
            "and the URL in Settings is correct."
        ) from exc

    if not response.ok:
        err = response.json() if response.content else {}
        msg = err.get("error") or f"Ollama request failed ({response.status_code})"
        if response.status_code == 403:
            raise ValueError(
                "Ollama blocked the request (403). Restart Ollama with CORS enabled: "
                "set OLLAMA_ORIGINS=* then run ollama serve"
            )
        if response.status_code == 404 and "model" in str(msg):
            raise ValueError(f'Model "{model}" not found. Run: ollama pull {model.split(":")[0]}')
        raise ValueError(str(msg))

    data = response.json()
    text = (data.get("message", {}).get("content") or "").strip()
    if not text:
        raise ValueError("No answer generated")
    return text


def _stream_ollama(base_url: str, model: str, prompt: str, max_tokens: int) -> Iterator[str]:
    url = f"{base_url.rstrip('/')}/api/chat"
    try:
        response = requests.post(
            url,
            json={
                "model": model,
                "messages": [{"role": "user", "content": prompt}],
                "stream": True,
                "options": {"temperature": 0.35, "num_predict": max_tokens},
            },
            timeout=120,
            stream=True,
        )
    except requests.RequestException as exc:
        raise ValueError(
            "Could not reach Ollama. Make sure Ollama is running (ollama serve) "
            "and the URL in Settings is correct."
        ) from exc

    if not response.ok:
        err = response.json() if response.content else {}
        msg = err.get("error") or f"Ollama request failed ({response.status_code})"
        raise ValueError(str(msg))

    for line in response.iter_lines(decode_unicode=True):
        if not line:
            continue
        try:
            data = json.loads(line)
        except json.JSONDecodeError:
            continue
        delta = data.get("message", {}).get("content")
        if delta:
            yield delta


def fetch_ollama_models(base_url: str) -> list[str]:
    response = requests.get(f"{base_url.rstrip('/')}/api/tags", timeout=10)
    response.raise_for_status()
    models = response.json().get("models") or []
    return sorted(m.get("name", "") for m in models if m.get("name"))
