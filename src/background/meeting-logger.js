/** Persist meeting transcript to local database + .txt export on stop. */

const DB_KEY = 'meetingDatabase';
const FLUSH_EVERY_LINES = 5;

let sessionId = null;
let sessionLines = [];
let lineCountSinceFlush = 0;
let flushTimer = null;

export function getMeetingSessionId() {
  return sessionId;
}

function formatLine(speaker, text) {
  const t = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return `[${t}] ${speaker}: ${text}`;
}

export function startMeetingLog() {
  sessionId = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  sessionLines = [`Meeting started: ${new Date().toISOString()}\n`];
  lineCountSinceFlush = 0;
}

export function ensureMeetingLogStarted() {
  if (!sessionId) startMeetingLog();
}

export function appendMeetingLine(speaker, text, isFinal = true) {
  if (!sessionId || !text?.trim()) return;
  if (!isFinal) return;

  const line = formatLine(speaker, text.trim());
  sessionLines.push(line);
  lineCountSinceFlush += 1;

  if (lineCountSinceFlush >= FLUSH_EVERY_LINES) {
    scheduleFlush();
  }
}

function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushToStorage().catch(() => {});
  }, 800);
}

async function flushToStorage() {
  if (!sessionId || !sessionLines.length) return;

  const { meetingDatabase = {} } = await chrome.storage.local.get(DB_KEY);
  meetingDatabase.activeSessionId = sessionId;
  meetingDatabase.sessions = meetingDatabase.sessions || {};
  meetingDatabase.sessions[sessionId] = {
    startedAt: sessionLines[0],
    updatedAt: Date.now(),
    lineCount: sessionLines.length - 1,
    text: sessionLines.join('\n'),
  };

  const ids = Object.keys(meetingDatabase.sessions);
  if (ids.length > 30) {
    for (const old of ids.sort().slice(0, ids.length - 30)) {
      delete meetingDatabase.sessions[old];
    }
  }

  await chrome.storage.local.set({ [DB_KEY]: meetingDatabase });
  lineCountSinceFlush = 0;
}

export async function stopMeetingLog() {
  if (!sessionId) return null;

  await flushToStorage();
  const text = sessionLines.join('\n') + '\n';
  const filename = `meeting_${sessionId.replace(/T/g, '_')}.txt`;
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  try {
    await chrome.downloads.download({
      url,
      filename: `Voice2Text/${filename}`,
      saveAs: false,
    });
  } catch {
    // downloads permission or API unavailable
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  const ended = sessionId;
  sessionId = null;
  sessionLines = [];
  return ended;
}

export function appendMeetingQa(question, answer, source = 'ai') {
  if (!sessionId || !question?.trim()) return;
  const line = `[Q&A/${source}] ${question.trim()}\n[A] ${(answer || '').trim()}`;
  sessionLines.push(line);
  lineCountSinceFlush += 1;
  scheduleFlush();
}

export function getSessionLinesForAnswer() {
  return sessionLines
    .slice(1)
    .map((line) => {
      const m = line.match(/^\[[^\]]+\]\s+([^:]+):\s+(.+)$/);
      return m ? { speaker: m[1].trim(), text: m[2].trim() } : null;
    })
    .filter(Boolean);
}

export function getMeetingArchiveSnippet(maxLines = 24) {
  if (!sessionLines.length) return '(none)';
  const body = sessionLines.slice(1).slice(-maxLines);
  return body.length ? body.join('\n') : '(none)';
}
