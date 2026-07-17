import { broadcastAnswer } from './answer-broadcast.js';
import { resolveMeetingTabId } from './meeting-tab.js';
import { isValidArchiveAnswer } from './archive-answer.js';
import { generateAnswerStream, warmAnswerCache } from './ai.js';
import { appendMeetingQa, getMeetingSessionId, getSessionLinesForAnswer } from './meeting-logger.js';
import {
  bindArchiveSession,
  lookupArchivedAnswer,
  preloadArchive,
  recordMeetingQuestion,
  saveQaPair,
  touchArchiveHit,
} from './qa-archive.js';
import { classifyCustomerTurn, normalizeForCompare } from '../shared/locale.js';
import { questionDelayMs } from '../shared/question-utils.js';

const timers = new Map();
let lastAnsweredKey = '';
let cachedAutoSettings = null;

function isYou(speaker, yourName) {
  return new RegExp(`^${yourName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i').test(
    (speaker || '').trim()
  );
}

export function updateAutoAnswerSettings(settings) {
  cachedAutoSettings = settings ? { ...settings } : null;
}

export async function prewarmForMeeting() {
  lastAnsweredKey = '';
  timers.forEach((t) => clearTimeout(t));
  timers.clear();
  bindArchiveSession(getMeetingSessionId());
  await Promise.all([warmAnswerCache(), preloadArchive()]);
}

export function resetAutoAnswer() {
  lastAnsweredKey = '';
  timers.forEach((t) => clearTimeout(t));
  timers.clear();
}

export function scheduleAutoAnswer(speakerName, text, isFinal, getSettings) {
  if (!isFinal || !text?.trim()) return;

  const speaker = (speakerName || '').trim();
  const trimmed = text.trim();
  clearTimeout(timers.get(speaker));

  const delay = questionDelayMs(trimmed);
  if (delay === 0) {
    queueMicrotask(() => {
      void runAutoAnswer(speaker, trimmed, getSettings);
    });
    return;
  }

  timers.set(
    speaker,
    setTimeout(() => {
      timers.delete(speaker);
      void runAutoAnswer(speaker, trimmed, getSettings);
    }, delay)
  );
}

async function getSettingsFast(getSettings) {
  if (cachedAutoSettings) return cachedAutoSettings;
  cachedAutoSettings = await getSettings();
  return cachedAutoSettings;
}

async function runAutoAnswer(speaker, trimmed, getSettings) {
  const settings = await getSettingsFast(getSettings);
  if (settings.autoAnswer === false) return;

  const yourName = (settings.yourSpeakerName || 'You').trim();
  if (isYou(speaker, yourName)) return;

  const key = normalizeForCompare(trimmed);
  if (!key || key === lastAnsweredKey) return;

  const locale = settings.meetingLocale || settings.language || 'ja-JP';
  const tabId = await resolveMeetingTabId();
  await triggerAnswer(speaker, trimmed, locale, tabId);
}

function normalizeTranscript(transcript, question) {
  if (Array.isArray(transcript) && transcript.length) return transcript;
  const fromLog = getSessionLinesForAnswer();
  if (fromLog.length) return fromLog;
  if (question?.speaker && question?.question) {
    return [{ speaker: question.speaker, text: question.question }];
  }
  return [];
}

function buildQuestionObject(speaker, questionText, locale, transcriptLines = []) {
  const turnType = classifyCustomerTurn(questionText, locale);
  const transcript = transcriptLines.length ? transcriptLines : getSessionLinesForAnswer();
  const topicContext = transcript
    .slice(-8)
    .map((l) => `${l.speaker}: ${l.text}`)
    .join('\n');

  return {
    speaker,
    question: questionText,
    turnType,
    topicContext: topicContext || questionText,
  };
}

async function resolveAnswer(transcript, question, onChunk) {
  const questionText = question.question || '';
  const archived = lookupArchivedAnswer(questionText);

  if (archived?.entry?.answer && isValidArchiveAnswer(questionText, archived.entry.answer)) {
    const answer = archived.entry.answer;
    onChunk(answer, answer, 'archive');
    await touchArchiveHit(archived.entry);
    await recordMeetingQuestion(questionText, answer, question.speaker, 'archive');
    appendMeetingQa(questionText, answer, 'archive');
    return { answer, source: 'archive' };
  }

  await warmAnswerCache();

  let final = '';
  const answer = await generateAnswerStream(transcript, question, (delta, partial) => {
    final = partial;
    onChunk(delta, partial, 'ai');
  });
  const result = answer || final;

  await saveQaPair(questionText, result, { speaker: question.speaker, source: 'ai' });
  appendMeetingQa(questionText, result, 'ai');

  return { answer: result, source: 'ai' };
}

async function triggerAnswer(speaker, questionText, locale, tabId) {
  const key = normalizeForCompare(questionText);
  const transcript = normalizeTranscript(null, { speaker, question: questionText }).slice(-12);
  if (!transcript.length) return;
  const question = buildQuestionObject(speaker, questionText, locale, transcript);

  const resolvedTabId = await resolveMeetingTabId(tabId);

  const t0 = Date.now();
  await broadcastAnswer({ type: 'ANSWER_AUTO_START', question, t0 }, resolvedTabId);

  try {
    const { answer, source } = await resolveAnswer(transcript, question, (_delta, partial, chunkSource) => {
      void broadcastAnswer(
        {
          type: 'ANSWER_CHUNK',
          partial,
          question,
          t0: Date.now(),
          source: chunkSource || 'ai',
        },
        resolvedTabId
      );
    });
    lastAnsweredKey = key;
    await broadcastAnswer(
      {
        type: 'ANSWER_DONE',
        answer,
        question,
        t0: Date.now(),
        source,
        elapsedMs: Date.now() - t0,
      },
      resolvedTabId
    );
  } catch (err) {
    if (err.name === 'AbortError') return;
    await broadcastAnswer(
      {
        type: 'ANSWER_ERROR',
        error: err.message || 'Answer failed',
        question,
      },
      resolvedTabId
    );
  }
}

export async function manualAnswer(transcript, question, tabId) {
  lastAnsweredKey = normalizeForCompare(question.question);
  const lines = normalizeTranscript(transcript, question).slice(-12);
  const enrichedQuestion = {
    ...question,
    turnType: question.turnType || classifyCustomerTurn(question.question, 'ja-JP'),
    topicContext:
      question.topicContext ||
      lines
        .slice(-4)
        .map((l) => `${l.speaker}: ${l.text}`)
        .join('\n') ||
      question.question,
  };
  const resolvedTabId = await resolveMeetingTabId(tabId);
  const t0 = Date.now();
  await broadcastAnswer({ type: 'ANSWER_AUTO_START', question: enrichedQuestion, t0 }, resolvedTabId);

  try {
    let final = '';
    const { answer, source } = await resolveAnswer(lines, enrichedQuestion, (_d, partial, chunkSource) => {
      final = partial;
      void broadcastAnswer(
        {
          type: 'ANSWER_CHUNK',
          partial,
          question: enrichedQuestion,
          t0: Date.now(),
          source: chunkSource || 'ai',
        },
        resolvedTabId
      );
    });
    const result = answer || final;
    await broadcastAnswer(
      {
        type: 'ANSWER_DONE',
        answer: result,
        question: enrichedQuestion,
        t0: Date.now(),
        source,
        elapsedMs: Date.now() - t0,
      },
      resolvedTabId
    );
    return { ok: true, answer: result, source };
  } catch (err) {
    if (err.name !== 'AbortError') {
      await broadcastAnswer({ type: 'ANSWER_ERROR', error: err.message, question: enrichedQuestion }, resolvedTabId);
    }
    return { ok: false, error: err.message };
  }
}

void preloadArchive();
