/** Question classification for answer depth and speed. */

import { classifyCustomerTurn, isJapaneseLocale, isQuestion } from './locale.js';

const TECHNICAL_RE =
  /(api|aws|rag|llm|gpt|docker|kubernetes|k8s|postgres|sql|database|architecture|architect|backend|frontend|infra|cloud|microservice|設計|実装|開発|技術|システム|アーキテクチャ|構成|経験|スタック|性能|セキュリティ|how do you|how would you|explain|describe your|walk me through|どのように|どうやって|なぜ|why did you|design|implement)/i;

const INTERVIEW_RE =
  /(自己紹介|志望|動機|motivation|strength|weakness|経歴|キャリア|expect|期待|なぜ|why|tell me about|について教え|ご経験|御社|当社|採用|interview|面接)/i;

const LIFE_RE =
  /(趣味|休日|週末|好きな|家族|出身|お住まい|住んで|天気|健康|リフレッシュ|息抜き|運動|スポーツ|映画|音楽|旅行|料理|食べ物|ペット|hobby|hobbies|weekend|free time|family|favorite|favourite|weather|where (do|are) you (live|from)|outside of work|fun|relax|sports|movies|music|travel|food|pet)/i;

export function isTechnicalQuestion(text) {
  return TECHNICAL_RE.test(text || '');
}

export function isInterviewQuestion(text) {
  return INTERVIEW_RE.test(text || '');
}

export function isLifeQuestion(text) {
  return LIFE_RE.test(text || '');
}

export function isQuestionComplete(text) {
  const t = (text || '').trim();
  if (!t) return false;
  return /[?？]$/.test(t) || /(ですか|でしょうか|ませんか|ますか|教えてください|聞きたい)$/.test(t);
}

export function buildAnswerDepthInstruction(text) {
  const q = text || '';
  if (isTechnicalQuestion(q)) {
    return (
      'Technical question: give a thorough, accurate spoken answer (4–10 sentences as needed). ' +
      'Cover tools, architecture, steps, and outcomes from the profile. Do not shorten.'
    );
  }
  if (isInterviewQuestion(q)) {
    return (
      'Interview question: give a complete, accurate spoken answer (3–8 sentences). ' +
      'Address what the interviewer expects (motivation, fit, experience, examples).'
    );
  }
  if (isLifeQuestion(q)) {
    return (
      'Personal / life / small-talk question: reply naturally and warmly in 1–4 sentences, like relaxed conversation. ' +
      'Use profile facts when the profile covers it; otherwise give a modest, ordinary answer that stays consistent ' +
      'with the profile and this meeting. Do not deflect, refuse, or pivot to work topics unless it flows naturally.'
    );
  }
  if (/(詳しく|具体的に|説明|教えて|walk me through|explain|describe|どのように)/i.test(q)) {
    return (
      'The client wants detail: give a full accurate spoken answer (4–8 sentences) ' +
      'addressing every part of the question.'
    );
  }
  if (q.length < 28 && /^(はい|いいえ|yes|no|できますか|ありますか)/i.test(q)) {
    return 'Short question: give a direct, accurate answer in 1–3 sentences.';
  }
  return (
    'Match answer length to the question. Simple → 1–3 sentences. Standard → 2–5. ' +
    'Complex or multi-part → 4–10. Be accurate and complete; never artificially shorten. ' +
    'If the topic is general knowledge not covered by the brief, answer it accurately from your own knowledge.'
  );
}

export function buildResponseInstruction(text, turnType, locale = 'en-US') {
  if (turnType === 'question' || isQuestion(text, locale)) {
    return buildAnswerDepthInstruction(text);
  }

  if (turnType === 'greeting') {
    return (
      'The customer greeted or acknowledged. Reply warmly and professionally in 1–2 sentences. ' +
      'Match the time of day when appropriate. Do not introduce yourself unless they asked for it. ' +
      'Vary phrasing; do not reuse the same opening every time.'
    );
  }

  if (turnType === 'closing') {
    return (
      'The customer is closing or concluding the conversation. Reply with a polite closing that matches the current stage of the meeting. ' +
      'Thank them appropriately, acknowledge next steps if mentioned, and include a natural final greeting. ' +
      'Do not switch topics or give a self-introduction.'
    );
  }

  if (turnType === 'explanation' || turnType === 'statement') {
    const technical = isTechnicalQuestion(text);
    return (
      'The customer shared information or a general explanation (not a direct question). ' +
      'Generate what the user would naturally say next in live conversation:\n' +
      '• Briefly acknowledge their point — vary phrasing, avoid repetitive templates.\n' +
      '• Connect to relevant experience or facts from the profile when it fits THEIR topic.\n' +
      '• Add one bridging sentence if it helps the dialogue flow.\n' +
      '• Do not default to a self-introduction. Only mention background that directly helps answer their current topic.\n' +
      (technical
        ? 'Length: 4–8 sentences — they raised a technical subject; respond with appropriate depth.'
        : 'Length: 2–5 sentences for normal topics; up to 6 if they shared detailed context.') +
      '\nStructure the reply around their subject. Do not ignore what they said. Do not invent facts.'
    );
  }

  return buildAnswerDepthInstruction(text);
}

export function maxTokensForTurn(text, turnType) {
  if (turnType && turnType !== 'question') {
    if (isTechnicalQuestion(text)) return 600;
    if (turnType === 'greeting') return 200;
    if (turnType === 'closing') return 240;
    return 420;
  }
  return maxTokensForQuestion(text);
}

export function maxTokensForQuestion(questionText) {
  if (isTechnicalQuestion(questionText)) return 720;
  if (isInterviewQuestion(questionText)) return 520;
  if (isLifeQuestion(questionText)) return 300;
  return 420;
}

export function questionDelayMs(_text) {
  return 0;
}
