/** Validate cached Q&A before skipping live AI generation. */

import { normalizeForCompare, overlapRatio } from '../shared/locale.js';
import { containsCjk, extractRomajiForDisplay } from '../shared/romaji.js';

const MIN_ROMAJI_LEN = 12;
const SELF_INTRO_REQUEST_RE =
  /(自己紹介|経歴を|経歴について|バックグラウンド|tell me about yourself|walk me through your (background|experience)|introduce yourself)/i;
const GENERIC_INTRO_MARKERS = [
  'to moushimasu',
  'to iimasu',
  'jiko shoukai',
  'sen kyuu hyaku',
  'umare',
  'shusshin',
];

export function isSelfIntroductionRequest(text) {
  return SELF_INTRO_REQUEST_RE.test(text || '');
}

export function looksLikeGenericSelfIntroduction(romaji) {
  const text = (romaji || '').toLowerCase();
  if (text.length < 80) return false;
  let hits = 0;
  for (const marker of GENERIC_INTRO_MARKERS) {
    if (text.includes(marker)) hits += 1;
  }
  return hits >= 2;
}

export function isValidArchiveAnswer(questionText, answerText) {
  const question = (questionText || '').trim();
  const answer = (answerText || '').trim();
  if (!question || !answer) return false;

  const romaji = extractRomajiForDisplay(answer);
  if (!romaji || romaji.length < MIN_ROMAJI_LEN) return false;
  if (containsCjk(romaji)) return false;

  const qKey = normalizeForCompare(question);
  const aKey = normalizeForCompare(romaji);
  if (qKey && aKey && qKey === aKey) return false;
  if (overlapRatio(question, romaji) >= 0.92) return false;
  if (!isSelfIntroductionRequest(question) && looksLikeGenericSelfIntroduction(romaji)) return false;

  return true;
}
