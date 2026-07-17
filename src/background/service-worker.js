import { setMeetingTabId, getMeetingTabId, resolveMeetingTabId } from './meeting-tab.js';
import { invalidateAnswerCache, warmAnswerCache } from './ai.js';
import { autoImportSetupBundle } from './setup-import.js';
import { loadEmbeddedSecrets } from './secrets.js';
import {
  startMeetingLog,
  ensureMeetingLogStarted,
  appendMeetingLine,
  stopMeetingLog,
  getSessionLinesForAnswer,
} from './meeting-logger.js';
import {
  prewarmForMeeting,
  resetAutoAnswer,
  manualAnswer,
  updateAutoAnswerSettings,
} from './auto-answer.js';
import { preloadArchive } from './qa-archive.js';
import { findLatestAnswerTarget } from '../shared/locale.js';

const SETTINGS_CACHE_KEYS = [
  'language',
  'meetingLocale',
  'showRomaji',
  'showInterim',
  'sttProvider',
  'autoAnswer',
  'yourSpeakerName',
];
let cachedSettings = null;

const OFFSCREEN_DOCUMENT_PATH = 'src/offscreen/offscreen.html';
let capturing = false;
let captureActive = false;
const transcriptBuffer = [];

async function hasOffscreenDocument() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: ['OFFSCREEN_DOCUMENT'],
    documentUrls: [chrome.runtime.getURL(OFFSCREEN_DOCUMENT_PATH)],
  });
  return contexts.length > 0;
}

async function setupOffscreenDocument() {
  if (await hasOffscreenDocument()) return;
  await chrome.offscreen.createDocument({
    url: OFFSCREEN_DOCUMENT_PATH,
    reasons: ['USER_MEDIA'],
    justification: 'Process meeting tab audio for speech-to-text transcription.',
  });
  await waitForOffscreen(3000);
}

function waitForOffscreen(timeoutMs) {
  return new Promise((resolve) => {
    const start = Date.now();
    const check = async () => {
      if (await hasOffscreenDocument()) {
        setTimeout(resolve, 100);
        return;
      }
      if (Date.now() - start > timeoutMs) {
        resolve();
        return;
      }
      setTimeout(check, 50);
    };
    check();
  });
}

async function closeOffscreenDocument() {
  if (!(await hasOffscreenDocument())) return;
  await chrome.offscreen.closeDocument();
}

async function sendToOffscreen(message, retries = 5) {
  for (let i = 0; i < retries; i++) {
    try {
      const response = await chrome.runtime.sendMessage({ ...message, target: 'offscreen' });
      if (response?.ok !== undefined) return response;
    } catch {
      // offscreen not ready yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return { ok: false, error: 'Offscreen document did not respond' };
}

async function startTabCapture(tabId) {
  if (capturing) return { ok: true };

  const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
  await setupOffscreenDocument();

  const response = await sendToOffscreen({
    type: 'OFFSCREEN_START_TAB_CAPTURE',
    streamId,
  });

  if (!response?.ok) {
    throw new Error(response?.error || 'Failed to start tab capture');
  }

  capturing = true;
  return { ok: true };
}

async function stopTabCapture() {
  if (!capturing) return { ok: true };

  try {
    await sendToOffscreen({ type: 'OFFSCREEN_STOP_TAB_CAPTURE' });
  } catch {
    // offscreen may already be closed
  }

  await closeOffscreenDocument();
  capturing = false;
  return { ok: true };
}

function broadcastToSidePanel(message) {
  chrome.runtime.sendMessage(message).catch(() => {});
}

function bufferTranscript(entry) {
  transcriptBuffer.push(entry);
  if (transcriptBuffer.length > 500) {
    transcriptBuffer.splice(0, transcriptBuffer.length - 500);
  }
}

function buildTranscriptForAnswer(messageTranscript) {
  if (Array.isArray(messageTranscript) && messageTranscript.length) {
    return messageTranscript;
  }
  const fromLog = getSessionLinesForAnswer();
  if (fromLog.length) return fromLog;
  return transcriptBuffer
    .filter((e) => e.text && !e.update)
    .map((e) => ({ speaker: e.speakerName || 'Unknown', text: e.text }));
}

async function ensureContentScript(tabId) {
  try {
    const response = await chrome.tabs.sendMessage(tabId, { type: 'PING' });
    if (response?.ok && response?.hasOverlay !== false) return;
  } catch {
    // inject below
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ['src/content/answer-overlay.js', 'src/content/content.js'],
  });
  await new Promise((r) => setTimeout(r, 150));
}

async function getMeetingSettings() {
  if (!cachedSettings) await refreshSettingsCache();
  return cachedSettings || {};
}

async function refreshSettingsCache() {
  cachedSettings = await chrome.storage.sync.get(SETTINGS_CACHE_KEYS);
  if (cachedSettings.autoAnswer === undefined) cachedSettings.autoAnswer = false;
  updateAutoAnswerSettings(cachedSettings);
  return cachedSettings;
}

async function openSidePanelForTab(tab) {
  if (!chrome.sidePanel?.open) return;
  try {
    await chrome.sidePanel.setOptions({
      path: 'src/sidepanel/sidepanel.html',
      enabled: true,
    });
    if (tab?.windowId != null) {
      await chrome.sidePanel.open({ windowId: tab.windowId });
    } else {
      await chrome.sidePanel.open({});
    }
  } catch (err) {
    console.error('Voice2Text: side panel open failed', err);
  }
}

function configureSidePanel() {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch(() => {
        chrome.action?.onClicked?.addListener((tab) => {
          void openSidePanelForTab(tab);
        });
      });
    return;
  }

  chrome.action?.onClicked?.addListener((tab) => {
    void openSidePanelForTab(tab);
  });
}

configureSidePanel();

chrome.runtime.onInstalled.addListener((details) => {
  configureSidePanel();
  if (chrome.sidePanel?.setOptions) {
    chrome.sidePanel
      .setOptions({ path: 'src/sidepanel/sidepanel.html', enabled: true })
      .catch(() => {});
  }
  autoImportSetupBundle({ force: details.reason === 'install' })
    .then(() => refreshSettingsCache())
    .catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
  autoImportSetupBundle()
    .then(() => refreshSettingsCache())
    .catch(() => {});
});

autoImportSetupBundle()
  .then(() => loadEmbeddedSecrets({ force: true }))
  .then(() => refreshSettingsCache())
  .then(() => preloadArchive())
  .catch(() => {});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync') {
    refreshSettingsCache().catch(() => {});
    invalidateAnswerCache();
  } else if (area === 'local') {
    const relevant = ['anthropicApiKey', 'openaiApiKey', 'geminiApiKey', 'meetingBrief', 'profileReference'];
    if (relevant.some((key) => key in changes)) invalidateAnswerCache();
  }
});

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'answer-stream') return;

  port.onMessage.addListener((message) => {
    if (message.type !== 'GENERATE_ANSWER') return;

    (async () => {
      const tabId = message.tabId || (await resolveMeetingTabId());
      const result = await manualAnswer(
        message.transcript || getSessionLinesForAnswer().slice(-10),
        message.question,
        tabId
      );
      if (!result.ok) {
        port.postMessage({ type: 'error', error: result.error });
      }
    })();
  });
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.target === 'offscreen') return false;

  if (['ANSWER_AUTO_START', 'ANSWER_CHUNK', 'ANSWER_DONE', 'ANSWER_ERROR'].includes(message.type)) {
    return false;
  }

  switch (message.type) {
    case 'START_CAPTURE': {
      (async () => {
        try {
          const tabId = message.tabId || sender.tab?.id;
          if (!tabId) throw new Error('No meeting tab found');

          setMeetingTabId(tabId);
          captureActive = true;
          await refreshSettingsCache();
          startMeetingLog();
          try {
            await prewarmForMeeting();
          } catch (err) {
            console.warn('Voice2Text: AI prewarm skipped', err?.message || err);
          }
          await ensureContentScript(tabId);
          await chrome.tabs.sendMessage(tabId, { type: 'START_CAPTURE' });

          const tab = await chrome.tabs.get(tabId);
          if (tab.url && !tab.url.includes('meet.google.com')) {
            await startTabCapture(tabId);
          }

          sendResponse({ ok: true });
        } catch (err) {
          captureActive = false;
          sendResponse({ ok: false, error: err.message });
        }
      })();
      return true;
    }

    case 'STOP_CAPTURE': {
      (async () => {
        captureActive = false;
        const tabId = getMeetingTabId();
        if (tabId) {
          chrome.tabs.sendMessage(tabId, { type: 'STOP_CAPTURE' }).catch(() => {});
        }
        await stopTabCapture();
        await stopMeetingLog();
        resetAutoAnswer();
        invalidateAnswerCache();
        setMeetingTabId(null);
        sendResponse({ ok: true });
      })();
      return true;
    }

    case 'CLEAR_CAPTURE': {
      transcriptBuffer.length = 0;
      const tabId = getMeetingTabId();
      if (tabId) {
        chrome.tabs.sendMessage(tabId, { type: 'CLEAR_CAPTURE' }).catch(() => {});
      }
      broadcastToSidePanel({ type: 'TRANSCRIPT_CLEAR' });
      sendResponse({ ok: true });
      return false;
    }

    case 'TRANSCRIPT_APPEND': {
      const entry = {
        speakerName: message.speakerName,
        text: message.text,
        isFinal: message.isFinal,
      };
      bufferTranscript(entry);
      appendMeetingLine(entry.speakerName, entry.text, entry.isFinal !== false);
      broadcastToSidePanel({ type: 'TRANSCRIPT_APPEND', ...entry });
      sendResponse({ ok: true });
      return false;
    }

    case 'TRANSCRIPT_UPDATE_LAST': {
      const entry = {
        update: true,
        speakerName: message.speakerName,
        text: message.text,
      };
      bufferTranscript(entry);
      broadcastToSidePanel({ type: 'TRANSCRIPT_UPDATE_LAST', ...entry });
      sendResponse({ ok: true });
      return false;
    }

    case 'STATUS_UPDATE': {
      captureActive = message.isActive === true;
      broadcastToSidePanel({
        type: 'STATUS_UPDATE',
        status: message.status,
        isActive: message.isActive,
      });
      sendResponse({ ok: true });
      return false;
    }

    case 'START_TRANSCRIPTION': {
      (async () => {
        try {
          const tabId = message.tabId || sender.tab?.id || getMeetingTabId();
          if (!tabId) throw new Error('No active meeting tab found');
          await startTabCapture(tabId);
          sendResponse({ ok: true });
        } catch (err) {
          sendResponse({ ok: false, error: err.message });
        }
      })();
      return true;
    }

    case 'STOP_TRANSCRIPTION': {
      (async () => {
        await stopTabCapture();
        sendResponse({ ok: true });
      })();
      return true;
    }

    case 'TRANSCRIPT_FROM_OFFSCREEN': {
      const speakerName = message.speakerName || 'Other';
      const entry = {
        speakerName,
        text: message.text,
        isFinal: message.isFinal !== false,
      };
      bufferTranscript(entry);
      ensureMeetingLogStarted();
      appendMeetingLine(entry.speakerName, entry.text, entry.isFinal !== false);
      broadcastToSidePanel({ type: 'TRANSCRIPT_APPEND', ...entry });
      sendResponse({ ok: true });
      return false;
    }

    case 'GET_CAPTURE_STATE': {
      sendResponse({
        isActive: captureActive,
        lines: [...transcriptBuffer],
      });
      return false;
    }

    case 'GET_STATUS': {
      sendResponse({ capturing, captureActive });
      return false;
    }

    case 'IMPORT_SETUP': {
      (async () => {
        const result = await autoImportSetupBundle({ force: message.force === true });
        await refreshSettingsCache();
        if (result?.imported) {
          await warmAnswerCache();
        }
        sendResponse(result);
      })();
      return true;
    }

    case 'GENERATE_ANSWER': {
      (async () => {
        try {
          ensureMeetingLogStarted();
          if (message.tabId) setMeetingTabId(message.tabId);
          await warmAnswerCache();
          const settings = await getMeetingSettings();
          const transcript = buildTranscriptForAnswer(message.transcript);
          let question = message.question;
          if (!question?.question) {
            question = findLatestAnswerTarget(
              transcript,
              settings.meetingLocale || settings.language || 'ja-JP',
              settings.yourSpeakerName || 'You'
            );
          }
          if (!question) {
            sendResponse({ ok: false, error: 'No customer speech found in transcript.' });
            return;
          }
          const result = await manualAnswer(transcript, question, message.tabId);
          sendResponse(result);
        } catch (err) {
          sendResponse({ ok: false, error: err.message || 'Answer failed' });
        }
      })();
      return true;
    }

    default:
      return false;
  }
});
