/** Locale helpers for Japanese/English meeting modes. */

const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/;

export function isCjkText(text) {
  return CJK_RE.test(text || '');
}

export function isJapaneseLocale(locale) {
  return String(locale || '').toLowerCase().startsWith('ja');
}

export function resolveMeetingLocale(settings) {
  return settings?.meetingLocale || settings?.language || 'en-US';
}

export function isUsableTranscriptLine(text, { forAnswer = false } = {}) {
  if (!text) return false;
  const maxLen = forAnswer ? 800 : 300;
  if (text.length > maxLen) return false;
  if (/microphone (permission denied|unavailable)|could not start microphone|speech recognition is not supported/i.test(text)) {
    return false;
  }
  if (isCjkText(text)) return forAnswer ? text.length <= 1200 : text.length <= 150;
  return text.split(/\s+/).length <= (forAnswer ? 120 : 50);
}

const EN_QUESTION_RE =
  /^(what|how|why|when|where|who|which|can you|could you|would you|do you|did you|is there|are there|have you)\b/i;

const JA_QUESTION_RE =
  /(ですか|でしょうか|ませんか|ますか|かな[？?]?|か[？?]?|教えて|聞きたい|お聞き|ご存知|いかがでしょうか|でしょうかね)$/;

const JA_IMPLICIT_QUESTION_RE =
  /(教えて|聞かせて|お聞きしたい|伺いたい|確認したい|どう(?:思|考え)|いかがでしょう|わかりますか|可能ですか|できますか)/;

const JA_GREETING_RE =
  /^(おはようございます|こんにちは|こんばんは|初めまして|はじめまして|ありがとうございます|よろしくお願いいたします|よろしくお願いします|失礼します)/;
const EN_GREETING_RE =
  /^(good morning|good afternoon|good evening|hello|hi|nice to meet you|thank you|thanks|appreciate it)/i;
const JA_CLOSING_RE =
  /(本日はありがとうございました|ありがとうございました|どうぞよろしくお願いいたします|どうぞよろしくお願いします|失礼いたします|失礼します|またご連絡|また連絡|ご検討|引き続きよろしく)/;
const EN_CLOSING_RE =
  /(thank you for your time|thanks for your time|have a nice day|have a good day|i look forward to|look forward to hearing from you|best regards|talk soon|speak soon)/i;

export function isQuestion(text, locale = 'en-US') {
  if (!text) return false;
  if (text.includes('?') || text.includes('？')) return true;
  const trimmed = text.trim();
  if (isJapaneseLocale(locale)) {
    return JA_QUESTION_RE.test(trimmed) || JA_IMPLICIT_QUESTION_RE.test(trimmed);
  }
  return EN_QUESTION_RE.test(trimmed);
}

export function shouldAutoAnswer(text, locale = 'en-US') {
  if (!text?.trim()) return false;
  if (isQuestion(text, locale)) return true;
  const trimmed = text.trim();
  if (isJapaneseLocale(locale)) {
    return JA_IMPLICIT_QUESTION_RE.test(trimmed);
  }
  return /^(tell me|let me know|i(?:'d| would) like to know|can you explain|please explain|could you explain)/i.test(
    trimmed
  );
}

export function isGreetingTurn(text, locale = 'en-US') {
  const trimmed = (text || '').trim();
  if (!trimmed) return false;
  return isJapaneseLocale(locale) ? JA_GREETING_RE.test(trimmed) : EN_GREETING_RE.test(trimmed);
}

export function isClosingTurn(text, locale = 'en-US') {
  const trimmed = (text || '').trim();
  if (!trimmed) return false;
  return isJapaneseLocale(locale) ? JA_CLOSING_RE.test(trimmed) : EN_CLOSING_RE.test(trimmed);
}

function normalizeSpeakerName(speaker) {
  return (speaker || '').replace(/[（(][^）)]*[）)]/g, '').trim();
}

export function getOtherSpeakerLines(lines, yourName = 'You') {
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const yourNorm = normalizeSpeakerName(yourName);
  const youPattern = new RegExp(`^${escape(yourNorm)}$`, 'i');
  return lines.filter((l) => {
    const speaker = normalizeSpeakerName(l.speaker);
    return !youPattern.test(speaker) && isUsableTranscriptLine(l.text, { forAnswer: true });
  });
}

function buildTopicContext(others, endIndex) {
  const start = Math.max(0, endIndex - 3);
  return others
    .slice(start, endIndex + 1)
    .map((l) => `${l.speaker}: ${l.text}`)
    .join('\n');
}

export function findLatestCustomerTurn(lines, locale = 'en-US', yourName = 'You', options = {}) {
  const { preferQuestion = false } = options;
  const others = getOtherSpeakerLines(lines, yourName);
  if (!others.length) return null;

  if (!preferQuestion) {
    const last = others[others.length - 1];
    const turnType = classifyCustomerTurn(last.text, locale);
    return {
      speaker: last.speaker,
      question: last.text,
      turnType,
      topicContext: buildTopicContext(others, others.length - 1),
    };
  }

  for (let i = others.length - 1; i >= 0; i--) {
    const { speaker, text } = others[i];
    if (isQuestion(text, locale)) {
      return {
        speaker,
        question: text,
        turnType: 'question',
        topicContext: buildTopicContext(others, i),
      };
    }
  }

  const last = others[others.length - 1];
  return {
    speaker: last.speaker,
    question: last.text,
    turnType: classifyCustomerTurn(last.text, locale),
    topicContext: buildTopicContext(others, others.length - 1),
  };
}

export function classifyCustomerTurn(text, locale = 'en-US') {
  if (isQuestion(text, locale)) return 'question';
  const t = (text || '').trim();
  if (!t) return 'statement';
  if (isClosingTurn(t, locale)) return 'closing';
  if (isGreetingTurn(t, locale)) return 'greeting';
  if (isJapaneseLocale(locale)) {
    if (/(説明|ご説明|について|状況|背景|経緯|方針|概要|内容|目的|機能|サービス|件|とは|意味|プロジェクト|案件)/.test(t)) {
      return 'explanation';
    }
    if (/(ますが|ですが|ので|ため|によって|しまして|と思|という|といった)/.test(t)) return 'explanation';
  } else {
    if (/(explain|describing|overview|background|context|situation|project|feature|about our|regarding)/i.test(t)) {
      return 'explanation';
    }
  }
  return 'statement';
}

export function findLatestOtherQuestion(lines, locale = 'en-US', yourName = 'You') {
  return findLatestCustomerTurn(lines, locale, yourName, { preferQuestion: false });
}

export function findLatestAnswerTarget(lines, locale = 'en-US', yourName = 'You') {
  const others = getOtherSpeakerLines(lines, yourName);
  if (!others.length) return null;

  const latest = others[others.length - 1];
  const latestType = classifyCustomerTurn(latest.text, locale);
  const latestSpeaker = normalizeSpeakerName(latest.speaker);
  const sameSpeakerLines = others.filter((l) => normalizeSpeakerName(l.speaker) === latestSpeaker);

  if (latestType === 'greeting' || latestType === 'closing') {
    return {
      speaker: latest.speaker,
      question: latest.text,
      turnType: latestType,
      topicContext: buildTopicContext(others, others.length - 1),
    };
  }

  for (let i = sameSpeakerLines.length - 1; i >= 0; i--) {
    if (isQuestion(sameSpeakerLines[i].text, locale)) {
      const originalIndex = others.findLastIndex(
        (l) => normalizeSpeakerName(l.speaker) === latestSpeaker && l.text === sameSpeakerLines[i].text
      );
      return {
        speaker: sameSpeakerLines[i].speaker,
        question: sameSpeakerLines[i].text,
        turnType: 'question',
        topicContext: buildTopicContext(others, originalIndex >= 0 ? originalIndex : others.length - 1),
      };
    }
  }

  return {
    speaker: latest.speaker,
    question: latest.text,
    turnType: latestType,
    topicContext: buildTopicContext(others, others.length - 1),
  };
}

export function isSelfIntroductionRequest(text) {
  return /(自己紹介|経歴を|経歴について|バックグラウンド|tell me about yourself|walk me through your (background|experience)|introduce yourself)/i.test(
    text || ''
  );
}

export function normalizeForCompare(text) {
  const raw = (text || '').trim();
  if (isCjkText(raw)) {
    return raw.replace(/[\s.,!?。？、！「」『』（）()]+/g, '');
  }
  return raw.replace(/\s+/g, ' ').toLowerCase().replace(/[^\w\s]/g, '');
}

export function overlapRatio(a, b) {
  const normA = normalizeForCompare(a);
  const normB = normalizeForCompare(b);
  if (!normA || !normB) return 0;

  if (isCjkText(a) || isCjkText(b)) {
    const gramsA = new Set();
    for (let i = 0; i < normA.length - 1; i++) gramsA.add(normA.slice(i, i + 2));
    if (normA.length === 1) gramsA.add(normA);
    let shared = 0;
    for (let i = 0; i < normB.length - 1; i++) {
      if (gramsA.has(normB.slice(i, i + 2))) shared += 1;
    }
    if (normA.length === 1 && normB.includes(normA)) shared += 1;
    const denom = Math.max(1, Math.min(gramsA.size, Math.max(1, normB.length - 1)));
    return shared / denom;
  }

  const wordsA = new Set(normalizeForCompare(a).split(/\s+/).filter((w) => w.length > 2));
  const wordsB = new Set(normalizeForCompare(b).split(/\s+/).filter((w) => w.length > 2));
  if (!wordsA.size || !wordsB.size) return 0;
  let shared = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) shared += 1;
  }
  return shared / Math.min(wordsA.size, wordsB.size);
}

export function splitSentences(text) {
  if (isCjkText(text)) {
    return (text || '')
      .split(/(?<=[。！？!?])\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return (text || '')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}
