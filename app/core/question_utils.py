"""Question classification for answer depth and speed."""



from __future__ import annotations



import re



from core.locale_utils import classify_customer_turn, is_japanese_locale, is_question



TECHNICAL_RE = re.compile(

    r"(api|aws|rag|llm|gpt|docker|kubernetes|k8s|postgres|sql|database|architecture|architect|"

    r"backend|frontend|infra|cloud|microservice|設計|実装|開発|技術|システム|アーキテクチャ|構成|"

    r"経験|スタック|性能|セキュリティ|how do you|how would you|explain|describe your|"

    r"walk me through|どのように|どうやって|なぜ|why did you|design|implement)",

    re.I,

)

INTERVIEW_RE = re.compile(

    r"(自己紹介|志望|motivation|strength|weakness|経歴|キャリア|expect|期待|なぜ|why|"

    r"tell me about|について教え|ご経験|御社|当社|採用|interview|面接)",

    re.I,

)

COMPLETE_RE = re.compile(r"(ですか|でしょうか|ませんか|ますか|教えてください|聞きたい)$")

LIFE_RE = re.compile(
    r"(趣味|休日|週末|好きな|家族|出身|お住まい|住んで|天気|健康|リフレッシュ|息抜き|運動|スポーツ|"
    r"映画|音楽|旅行|料理|食べ物|ペット|hobby|hobbies|weekend|free time|family|favorite|favourite|"
    r"weather|where (do|are) you (live|from)|outside of work|fun|relax|sports|movies|music|travel|food|pet)",
    re.I,
)





def is_technical_question(text: str) -> bool:

    return bool(TECHNICAL_RE.search(text or ""))





def is_interview_question(text: str) -> bool:

    return bool(INTERVIEW_RE.search(text or ""))


def is_life_question(text: str) -> bool:

    return bool(LIFE_RE.search(text or ""))





def is_question_complete(text: str) -> bool:

    t = (text or "").strip()

    if not t:

        return False

    return "?" in t[-1:] or "？" in t[-1:] or bool(COMPLETE_RE.search(t))





def build_answer_depth_instruction(text: str) -> str:

    q = text or ""

    if is_technical_question(q):

        return (

            "Technical question: give a thorough, accurate spoken answer (4–10 sentences as needed). "

            "Cover tools, architecture, steps, and outcomes from the profile. Do not shorten."

        )

    if is_interview_question(q):

        return (

            "Interview question: give a complete, accurate spoken answer (3–8 sentences). "

            "Address what the interviewer expects (motivation, fit, experience, examples)."

        )

    if is_life_question(q):

        return (

            "Personal / life / small-talk question: reply naturally and warmly in 1–4 sentences, like relaxed conversation. "

            "Use profile facts when the profile covers it; otherwise give a modest, ordinary answer that stays consistent "

            "with the profile and this meeting. Do not deflect, refuse, or pivot to work topics unless it flows naturally."

        )

    if re.search(r"(詳しく|具体的に|説明|教えて|walk me through|explain|describe|どのように)", q, re.I):

        return (

            "The client wants detail: give a full accurate spoken answer (4–8 sentences) "

            "addressing every part of the question."

        )

    if len(q) < 28 and re.match(r"^(はい|いいえ|yes|no|できますか|ありますか)", q, re.I):

        return "Short question: give a direct, accurate answer in 1–3 sentences."

    return (

        "Match answer length to the question. Simple → 1–3 sentences. Standard → 2–5. "

        "Complex or multi-part → 4–10. Be accurate and complete; never artificially shorten. "

        "If the topic is general knowledge not covered by the brief, answer it accurately from your own knowledge."

    )





def build_response_instruction(text: str, turn_type: str, locale: str = "en-US") -> str:

    if turn_type == "question" or is_question(text, locale):

        return build_answer_depth_instruction(text)



    if turn_type == "greeting":

        return (

            "The customer greeted or acknowledged. Reply warmly and professionally in 1–2 sentences. "

            "Match the time of day when appropriate. Do not introduce yourself unless they asked for it. "

            "Vary phrasing; do not reuse the same opening every time."

        )



    if turn_type == "closing":

        return (

            "The customer is closing or concluding the conversation. Reply with a polite closing that matches the current stage of the meeting. "

            "Thank them appropriately, acknowledge next steps if mentioned, and include a natural final greeting. "

            "Do not switch topics or give a self-introduction."

        )



    if turn_type in ("explanation", "statement"):

        technical = is_technical_question(text)

        base = (

            "The customer shared information or a general explanation (not a direct question). "

            "Generate what the user would naturally say next in live conversation:\n"

            "• Briefly acknowledge their point — vary phrasing, avoid repetitive templates.\n"

            "• Connect to relevant experience or facts from the profile when it fits THEIR topic.\n"

            "• Add one bridging sentence if it helps the dialogue flow.\n"

            "• Do not default to a self-introduction. Only mention background that directly helps answer their current topic.\n"

        )

        if technical:

            return base + (

                "Length: 4–8 sentences — they raised a technical subject; respond with appropriate depth.\n"

                "Structure the reply around their subject. Do not ignore what they said. Do not invent facts."

            )

        return base + (

            "Length: 2–5 sentences for normal topics; up to 6 if they shared detailed context.\n"

            "Structure the reply around their subject. Do not ignore what they said. Do not invent facts."

        )



    return build_answer_depth_instruction(text)





def max_tokens_for_question(question_text: str) -> int:

    if is_technical_question(question_text):

        return 720

    if is_interview_question(question_text):

        return 520

    if is_life_question(question_text):

        return 300

    return 420





def max_tokens_for_turn(text: str, turn_type: str) -> int:

    if turn_type and turn_type != "question":

        if is_technical_question(text):

            return 600

        if turn_type == "greeting":

            return 200

        if turn_type == "closing":

            return 240

        return 420

    return max_tokens_for_question(text)

