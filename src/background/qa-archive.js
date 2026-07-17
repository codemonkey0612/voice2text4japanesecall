/** Persistent Q&A archive — instant answers for repeat client questions. */

import { normalizeForCompare } from '../shared/locale.js';

const ARCHIVE_KEY = 'qaArchive';
const MAX_ENTRIES = 500;

/** @type {Record<string, QaEntry>} */
let memoryEntries = {};
let currentSessionId = '';
/** @type {MeetingQaLog[]} */
let currentSessionLog = [];
let persistTimer = null;

/**
 * @typedef {Object} QaEntry
 * @property {string} question
 * @property {string} answer
 * @property {string} key
 * @property {number} updatedAt
 * @property {number} hitCount
 * @property {number} useCount
 * @property {string[]} sessionIds
 */

/**
 * @typedef {Object} MeetingQaLog
 * @property {string} question
 * @property {string} answer
 * @property {string} speaker
 * @property {string} source
 * @property {number} ts
 */

export async function preloadArchive() {
  const data = await chrome.storage.local.get(ARCHIVE_KEY);
  const archive = data[ARCHIVE_KEY] || { entries: {}, sessions: {} };
  memoryEntries = archive.entries || {};
  return archive;
}

export function bindArchiveSession(sessionId) {
  currentSessionId = sessionId || '';
  currentSessionLog = [];
}

export function lookupArchivedAnswer(questionText) {
  const trimmed = (questionText || '').trim();
  if (!trimmed || !memoryEntries) return null;

  const key = normalizeForCompare(trimmed);
  if (key && memoryEntries[key]) {
    return { entry: memoryEntries[key], match: 'exact' };
  }

  return null;
}

function schedulePersist(extra = {}) {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    flushArchive(extra).catch(() => {});
  }, 120);
}

async function flushArchive(extra = {}) {
  const data = await chrome.storage.local.get(ARCHIVE_KEY);
  const archive = data[ARCHIVE_KEY] || { entries: {}, sessions: {} };
  archive.entries = memoryEntries;

  if (currentSessionId) {
    archive.sessions = archive.sessions || {};
    archive.sessions[currentSessionId] = {
      startedAt: archive.sessions[currentSessionId]?.startedAt || Date.now(),
      updatedAt: Date.now(),
      items: [...currentSessionLog],
    };
  }

  const ids = Object.keys(archive.sessions || {});
  if (ids.length > 40) {
    for (const old of ids.sort().slice(0, ids.length - 40)) {
      delete archive.sessions[old];
    }
  }

  await chrome.storage.local.set({ [ARCHIVE_KEY]: { ...archive, ...extra } });
}

export async function saveQaPair(questionText, answerText, { speaker = '', source = 'ai' } = {}) {
  const question = (questionText || '').trim();
  const answer = (answerText || '').trim();
  if (!question || !answer) return;

  const key = normalizeForCompare(question);
  if (!key) return;

  const existing = memoryEntries[key];
  memoryEntries[key] = {
    question,
    answer,
    key,
    updatedAt: Date.now(),
    hitCount: existing?.hitCount || 0,
    useCount: (existing?.useCount || 0) + 1,
    sessionIds: [...new Set([...(existing?.sessionIds || []), currentSessionId].filter(Boolean))],
  };

  const entries = Object.values(memoryEntries);
  if (entries.length > MAX_ENTRIES) {
    entries
      .sort((a, b) => (a.useCount || 0) - (b.useCount || 0))
      .slice(0, entries.length - MAX_ENTRIES)
      .forEach((e) => delete memoryEntries[e.key]);
  }

  await recordMeetingQuestion(question, answer, speaker, source);
  if (source === 'ai') {
    schedulePersist();
  } else {
    await flushArchive();
  }
}

export async function recordMeetingQuestion(questionText, answerText, speaker, source) {
  const question = (questionText || '').trim();
  if (!question) return;

  currentSessionLog.push({
    question,
    answer: (answerText || '').trim(),
    speaker: (speaker || '').trim(),
    source: source || 'unknown',
    ts: Date.now(),
  });

  schedulePersist();
}

export async function touchArchiveHit(entry) {
  if (!entry?.key || !memoryEntries[entry.key]) return;
  memoryEntries[entry.key].hitCount = (memoryEntries[entry.key].hitCount || 0) + 1;
  memoryEntries[entry.key].updatedAt = Date.now();
  schedulePersist();
}

export function getArchiveStats() {
  return {
    entryCount: Object.keys(memoryEntries).length,
    sessionQuestions: currentSessionLog.length,
  };
}
