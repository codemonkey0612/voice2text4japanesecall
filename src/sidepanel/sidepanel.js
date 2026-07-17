import {
  findLatestAnswerTarget,
  isJapaneseLocale,
  resolveMeetingLocale,
} from '../shared/locale.js';
import { extractRomajiForDisplay, extractStreamingRomaji, parseAnswerSections } from '../shared/romaji.js';

const MEETING_URL_PATTERNS = [
  'https://meet.google.com/*',
  'https://*.zoom.us/*',
  'https://zoom.us/*',
];

const settings = { language: 'en-US', meetingLocale: 'en-US', showRomaji: true, showInterim: true, yourSpeakerName: 'You', autoAnswer: false, answerFontSize: 20 };
let isActive = false;

const statusEl = document.getElementById('sp-status');
const meetingInfoEl = document.getElementById('sp-meeting-info');
const transcriptEl = document.getElementById('sp-transcript');
const emptyEl = document.getElementById('sp-empty');
const hintEl = document.getElementById('sp-hint');
const btnStart = document.getElementById('sp-start');
const btnStop = document.getElementById('sp-stop');
const btnClear = document.getElementById('sp-clear');
const btnSettings = document.getElementById('sp-settings');
const btnAnswer = document.getElementById('sp-answer');
const answerWrap = document.getElementById('sp-answer-wrap');
const answerQuestion = document.getElementById('sp-answer-question');
const answerText = document.getElementById('sp-answer-text');
const answerRomaji = document.getElementById('sp-answer-romaji');
const answerQuestionEn = document.getElementById('sp-answer-question-en');
const answerJa = document.getElementById('sp-answer-ja');
const answerEn = document.getElementById('sp-answer-en');
const answerFontSize = document.getElementById('sp-answer-font-size');
const btnCopyAnswer = document.getElementById('sp-copy-answer');
const briefSection = document.getElementById('sp-brief-section');
const briefStatus = document.getElementById('sp-brief-status');
const briefTitleInput = document.getElementById('sp-brief-title');
const briefContentInput = document.getElementById('sp-brief-content');
const btnBriefSave = document.getElementById('sp-brief-save');
const btnBriefToggle = document.getElementById('sp-brief-toggle');
const briefBody = document.getElementById('sp-brief-body');

let briefSaved = false;
let briefDirty = false;

chrome.storage.sync.get(['language', 'meetingLocale', 'showRomaji', 'showInterim', 'yourSpeakerName', 'autoAnswer', 'answerFontSize'], (data) => {
  if (data.meetingLocale) {
    settings.meetingLocale = data.meetingLocale;
    settings.language = data.meetingLocale;
  } else if (data.language) {
    settings.language = data.language;
    settings.meetingLocale = data.language.startsWith('ja') ? 'ja-JP' : data.language;
  }
  if (data.showRomaji !== undefined) settings.showRomaji = data.showRomaji;
  if (data.showInterim !== undefined) settings.showInterim = data.showInterim;
  if (data.yourSpeakerName) settings.yourSpeakerName = data.yourSpeakerName;
  if (data.autoAnswer !== undefined) settings.autoAnswer = data.autoAnswer;
  if (data.answerFontSize) settings.answerFontSize = data.answerFontSize;
  applyAnswerFontSize(settings.answerFontSize || 20);
});

function updateBriefStatus() {
  if (briefDirty) {
    briefStatus.textContent = 'Unsaved changes';
    briefStatus.className = 'sp-brief-status sp-unsaved';
    briefSaved = false;
    return;
  }
  const hasContent = briefContentInput.value.trim().length > 0;
  if (hasContent && briefSaved) {
    briefStatus.textContent = 'Saved';
    briefStatus.className = 'sp-brief-status sp-saved';
  } else {
    briefStatus.textContent = 'Not saved';
    briefStatus.className = 'sp-brief-status sp-unsaved';
    briefSaved = false;
  }
}

function hasValidBrief() {
  if (briefContentInput.value.trim().length > 0 && briefSaved && !briefDirty) return true;
  return Boolean(window.__profileReady);
}

async function loadBrief() {
  const data = await chrome.storage.local.get(['meetingBrief', 'profileReference']);
  const brief = data.meetingBrief;
  const profile = (data.profileReference || '').trim();

  if (brief) {
    briefTitleInput.value = brief.title || '';
    briefContentInput.value = brief.content || '';
  }

  if (!briefContentInput.value.trim() && profile) {
    briefTitleInput.value = briefTitleInput.value || 'Meeting profile';
    briefContentInput.value = profile.slice(0, 12000);
  }

  window.__profileReady = Boolean(briefContentInput.value.trim() || profile);
  briefSaved = window.__profileReady;
  briefDirty = false;
  updateBriefStatus();
}

async function saveBrief() {
  const title = briefTitleInput.value.trim();
  const content = briefContentInput.value.trim();

  if (!content) {
    briefStatus.textContent = 'Enter brief content first';
    briefStatus.className = 'sp-brief-status sp-unsaved';
    return;
  }

  await chrome.storage.local.set({
    meetingBrief: {
      title,
      content,
      updatedAt: Date.now(),
    },
  });

  briefSaved = true;
  briefDirty = false;
  updateBriefStatus();

  btnBriefSave.textContent = 'Saved!';
  setTimeout(() => {
    btnBriefSave.textContent = 'Save brief';
  }, 1500);
}

function markBriefDirty() {
  briefDirty = true;
  updateBriefStatus();
}

function toggleBriefSection() {
  briefSection.classList.toggle('sp-brief-collapsed');
  btnBriefToggle.textContent = briefSection.classList.contains('sp-brief-collapsed') ? '▸' : '▾';
}

async function ensureBriefReady() {
  if (hasValidBrief()) return true;
  const data = await chrome.storage.local.get(['meetingBrief', 'profileReference']);
  const content = (data.meetingBrief?.content || data.profileReference || '').trim();
  if (!content) return false;
  briefTitleInput.value = briefTitleInput.value || data.meetingBrief?.title || 'Meeting profile';
  briefContentInput.value = content.slice(0, 12000);
  window.__profileReady = true;
  briefSaved = true;
  updateBriefStatus();
  return true;
}

function requireBrief(actionLabel) {
  if (hasValidBrief()) return true;
  if (briefContentInput.value.trim() && briefDirty) {
    meetingInfoEl.textContent = `Save your meeting brief before you ${actionLabel}`;
  } else {
    meetingInfoEl.textContent = `Enter and save your meeting brief before you ${actionLabel}`;
  }
  briefSection.classList.remove('sp-brief-collapsed');
  btnBriefToggle.textContent = '▾';
  briefContentInput.focus();
  return false;
}

function isMeetingUrl(url) {
  if (!url) return false;
  return url.includes('meet.google.com') || /\.zoom\.us/.test(url) || /:\/\/zoom\.us\//.test(url);
}

function speakerClass(name) {
  const you = (settings.yourSpeakerName || 'You').trim();
  if (new RegExp(`^${you.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i').test((name || '').trim())) {
    return 'sp-speaker-you';
  }
  if (/^you$/i.test((name || '').trim())) return 'sp-speaker-you';
  return 'sp-speaker-other';
}

function formatTime(date = new Date()) {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function getLastFinalLine() {
  const lines = transcriptEl.querySelectorAll('.sp-line:not(.sp-interim)');
  return lines.length ? lines[lines.length - 1] : null;
}

function updateEmptyState() {
  const hasContent = transcriptEl.children.length > 0;
  emptyEl.classList.toggle('sp-hidden', hasContent);
}

function normalizeText(text) {
  return (text || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function getLastTextInLine(line) {
  const textEls = line?.querySelectorAll('.sp-text');
  if (!textEls?.length) return '';
  return textEls[textEls.length - 1].textContent?.trim() || '';
}

function shouldSkipDuplicateFinal(speaker, text) {
  const lastFinalLine = getLastFinalLine();
  if (!lastFinalLine || lastFinalLine.dataset.speaker !== speaker) return false;

  const lastText = normalizeText(getLastTextInLine(lastFinalLine));
  const newText = normalizeText(text);
  if (!newText) return true;
  if (lastText === newText) return true;
  if (lastText && newText.startsWith(lastText)) return false;
  if (lastText && lastText.startsWith(newText)) return true;
  return false;
}

function mergeOrAppendFinal(speaker, text) {
  const lastFinalLine = getLastFinalLine();
  const sameSpeaker = lastFinalLine && lastFinalLine.dataset.speaker === speaker;
  const lastText = sameSpeaker ? normalizeText(getLastTextInLine(lastFinalLine)) : '';
  const newText = normalizeText(text);

  if (sameSpeaker && lastText && newText.startsWith(lastText) && newText !== lastText) {
    const textEls = lastFinalLine.querySelectorAll('.sp-text');
    const textEl = textEls[textEls.length - 1];
    if (textEl) {
      textEl.textContent = text.trim();
      transcriptEl.scrollTop = transcriptEl.scrollHeight;
      return;
    }
  }

  if (sameSpeaker) {
    const textEl = document.createElement('div');
    textEl.className = 'sp-text sp-text-continued';
    textEl.textContent = text;
    lastFinalLine.appendChild(textEl);
  } else {
    const line = document.createElement('div');
    line.className = `sp-line ${speakerClass(speaker)}`;
    line.dataset.speaker = speaker;
    line.innerHTML = `
      <div class="sp-line-meta">
        <span class="sp-time">${formatTime()}</span>
        <span class="sp-speaker">${escapeHtml(speaker)}</span>
      </div>
      <div class="sp-text">${escapeHtml(text)}</div>
    `;
    transcriptEl.appendChild(line);
  }

  updateEmptyState();
  transcriptEl.scrollTop = transcriptEl.scrollHeight;
}

function appendTranscript(speakerName, text, isFinal) {
  if (!text) return;

  const speaker = (speakerName || 'Unknown').trim() || 'Unknown';
  const interim = transcriptEl.querySelector(`.sp-interim[data-speaker="${CSS.escape(speaker)}"]`);

  if (!isFinal && settings.showInterim) {
    const lastFinalLine = getLastFinalLine();
    const sameSpeaker = lastFinalLine && lastFinalLine.dataset.speaker === speaker;

    if (interim) {
      const textEl = interim.querySelector('.sp-text:last-child');
      if (textEl) textEl.textContent = text;
    } else {
      const block = document.createElement('div');
      block.className = `sp-line sp-interim ${speakerClass(speaker)}`;
      block.dataset.speaker = speaker;
      if (sameSpeaker) {
        block.innerHTML = '<div class="sp-text"></div>';
      } else {
        block.innerHTML = `
          <div class="sp-line-meta">
            <span class="sp-time">${formatTime()}</span>
            <span class="sp-speaker">${escapeHtml(speaker)}</span>
          </div>
          <div class="sp-text"></div>
        `;
      }
      block.querySelector('.sp-text').textContent = text;
      transcriptEl.appendChild(block);
    }
    updateEmptyState();
    transcriptEl.scrollTop = transcriptEl.scrollHeight;
    return;
  }

  if (interim) interim.remove();

  if (shouldSkipDuplicateFinal(speaker, text)) return;

  mergeOrAppendFinal(speaker, text);
}

function updateLastSpeakerLine(speaker, text) {
  const lines = transcriptEl.querySelectorAll(`.sp-line:not(.sp-interim)[data-speaker="${CSS.escape(speaker)}"]`);
  const last = lines[lines.length - 1];
  if (!last) {
    appendTranscript(speaker, text, true);
    return;
  }

  const textEls = last.querySelectorAll('.sp-text');
  const textEl = textEls[textEls.length - 1];
  if (textEl) textEl.textContent = text;
  transcriptEl.scrollTop = transcriptEl.scrollHeight;
}

function clearTranscript() {
  transcriptEl.innerHTML = '';
  updateEmptyState();
  hideAnswer();
}

function getTranscriptLines() {
  const lines = [];
  transcriptEl.querySelectorAll('.sp-line:not(.sp-interim)').forEach((line) => {
    const speaker = line.dataset.speaker || 'Unknown';
    line.querySelectorAll('.sp-text').forEach((textEl) => {
      const text = textEl.textContent?.trim();
      if (text) lines.push({ speaker, text });
    });
  });
  return lines;
}

async function getTranscriptLinesForAnswer() {
  const local = getTranscriptLines();
  try {
    const state = await chrome.runtime.sendMessage({ type: 'GET_CAPTURE_STATE' });
    const remote = (state?.lines || [])
      .filter((l) => l.text && l.isFinal !== false && !l.update)
      .map((l) => ({ speaker: l.speakerName || 'Unknown', text: l.text }));
    if (!remote.length) return local;

    const seen = new Set(local.map((l) => `${l.speaker}\n${l.text}`));
    const merged = [...local];
    for (const line of remote) {
      const key = `${line.speaker}\n${line.text}`;
      if (!seen.has(key)) {
        seen.add(key);
        merged.push(line);
      }
    }
    return merged;
  } catch {
    return local;
  }
}


function setSection(el, text) {
  el.textContent = text || '';
  el.hidden = !text;
}

function clearAnswerSections() {
  setSection(answerQuestionEn, '');
  setSection(answerJa, '');
  setSection(answerEn, '');
  answerRomaji.textContent = '';
  answerRomaji.hidden = true;
}

function renderJapaneseSections(raw, { streaming = false } = {}) {
  const sections = parseAnswerSections(raw);
  const romaji = streaming
    ? extractStreamingRomaji(raw)
    : extractRomajiForDisplay(raw) || sections.romaji;

  setSection(answerQuestionEn, sections.qEn);
  answerText.textContent = romaji || (streaming ? '…' : '');
  setSection(answerJa, sections.ja);
  setSection(answerEn, sections.en);
}

function displayAnswerText(answer) {
  const locale = resolveMeetingLocale(settings);
  if (isJapaneseLocale(locale)) {
    renderJapaneseSections(answer);
    return;
  }

  answerText.textContent = answer;
  clearAnswerSections();
}

function displayStreamingPartial(partial) {
  const locale = resolveMeetingLocale(settings);
  if (isJapaneseLocale(locale)) {
    renderJapaneseSections(partial, { streaming: true });
    return;
  }
  answerText.textContent = partial;
}

function showAnswer(question, answer, source = 'ai') {
  answerQuestion.textContent = `${question.speaker}: ${question.question}`;
  displayAnswerText(answer);
  setAnswerSourceLabel(source);
  answerWrap.hidden = false;
}

function setAnswerSourceLabel(source) {
  const label = document.querySelector('.sp-answer-label');
  if (!label) return;
  if (source === 'archive') {
    label.textContent = 'Read aloud (romaji) · instant archive';
  } else {
    label.textContent = 'Read aloud (romaji)';
  }
}

function hideAnswer() {
  answerWrap.hidden = true;
  answerQuestion.textContent = '';
  answerText.textContent = '';
  clearAnswerSections();
}

function applyAnswerFontSize(size) {
  const px = Number(size) || 20;
  document.documentElement.style.setProperty('--sp-answer-size', `${px}px`);
  document.documentElement.style.setProperty('--sp-romaji-size', `${Math.max(12, px - 4)}px`);
  if (answerFontSize) answerFontSize.value = String(px);
}

function beginAnswerDisplay(question, source) {
  answerWrap.hidden = false;
  answerQuestion.textContent = `${question.speaker}: ${question.question}`;
  answerText.textContent = '';
  clearAnswerSections();
  if (source) setAnswerSourceLabel(source);
  btnAnswer.classList.add('sp-loading');
  btnAnswer.textContent = '…';
  answerWrap.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

function finishAnswerDisplay() {
  btnAnswer.classList.remove('sp-loading');
  btnAnswer.textContent = 'Answer';
}

async function generateAnswer() {
  if (!(await ensureBriefReady()) && !requireBrief('generate an answer')) return;

  const lines = await getTranscriptLinesForAnswer();
  if (!lines.length) {
    answerQuestion.textContent = 'No transcript yet. Start listening first.';
    answerText.textContent = '';
    answerWrap.hidden = false;
    return;
  }

  const question = findLatestAnswerTarget(
    lines,
    resolveMeetingLocale(settings),
    settings.yourSpeakerName || 'You'
  );
  if (!question) {
    answerQuestion.textContent =
      'No customer speech found. Turn on Google Meet captions (CC) and wait for the other speaker\'s lines to appear.';
    answerText.textContent = '';
    answerWrap.hidden = false;
    return;
  }

  beginAnswerDisplay(question);

  const tab = await getMeetingTab();

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'GENERATE_ANSWER',
      tabId: tab?.id,
      transcript: lines.slice(-12),
      question,
    });
    if (response?.ok && response.answer) {
      showAnswer(question, response.answer, response.source || 'ai');
    } else if (!response?.ok) {
      const err = response?.error || 'Failed to generate answer.';
      answerText.textContent = err;
      answerWrap.hidden = false;
    }
  } catch (err) {
    answerText.textContent = err.message || 'Failed to generate answer.';
    answerWrap.hidden = false;
  } finally {
    finishAnswerDisplay();
  }
}

async function copyAnswer() {
  const text = answerText.textContent?.trim();
  if (!text || text === '…' || text === 'Generating answer…') return;
  try {
    await navigator.clipboard.writeText(text);
    btnCopyAnswer.textContent = 'Copied!';
    setTimeout(() => {
      btnCopyAnswer.textContent = 'Copy';
    }, 1500);
  } catch {
    // ignore
  }
}

function setStatus(text, active = false) {
  statusEl.textContent = text;
  statusEl.classList.toggle('sp-active', active);
  isActive = active;
  btnStart.disabled = active;
  btnStop.disabled = !active;
}

function updateMeetingInfo(tab) {
  if (!tab?.url) {
    meetingInfoEl.textContent = 'No meeting detected';
    return;
  }
  if (tab.url.includes('meet.google.com')) {
    meetingInfoEl.textContent = 'Google Meet';
  } else if (isMeetingUrl(tab.url)) {
    meetingInfoEl.textContent = 'Zoom';
  } else {
    meetingInfoEl.textContent = 'Open a meeting tab to start';
  }
}

function updateHint(platform) {
  const japanese = isJapaneseLocale(resolveMeetingLocale(settings));
  if (platform === 'meet') {
    hintEl.textContent = japanese
      ? 'Save your brief first. Enable Meet captions (CC) in Japanese. Click Answer when you want a reply for the current customer turn.'
      : 'Save your brief first. Enable Meet captions (CC). Click Answer when you want a reply for the current customer turn.';
  } else if (platform === 'zoom') {
    hintEl.textContent = japanese
      ? 'Set meeting mode to Japanese in Settings. Add a Google Cloud API key for Zoom tab audio.'
      : 'Add a Google Cloud API key in Settings for Zoom tab audio.';
  } else {
    hintEl.textContent = 'Join Google Meet or Zoom in your browser, then click Start.';
  }
}

async function getMeetingTab() {
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (active?.id && isMeetingUrl(active.url)) return active;

  const tabs = await chrome.tabs.query({ url: MEETING_URL_PATTERNS });
  return tabs[0] || null;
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

async function refreshMeetingContext() {
  const tab = await getMeetingTab();
  updateMeetingInfo(tab);

  if (tab?.url?.includes('meet.google.com')) {
    updateHint('meet');
  } else if (tab && isMeetingUrl(tab.url)) {
    updateHint('zoom');
  } else {
    updateHint('none');
  }

  return tab;
}

async function startTranscription() {
  if (!requireBrief('start')) return;

  const tab = await getMeetingTab();
  if (!tab?.id) {
    setStatus('No meeting', false);
    meetingInfoEl.textContent = 'Open Google Meet or Zoom first';
    return;
  }

  try {
    await ensureContentScript(tab.id);
    const response = await chrome.runtime.sendMessage({
      type: 'START_CAPTURE',
      tabId: tab.id,
    });

    if (!response?.ok) {
      setStatus('Error', false);
      return;
    }

    setStatus('Listening…', true);
    updateMeetingInfo(tab);
    briefSection.classList.add('sp-brief-collapsed');
    btnBriefToggle.textContent = '▸';
  } catch (err) {
    console.error('Start failed:', err);
    setStatus('Error', false);
  }
}

async function stopTranscription() {
  try {
    await chrome.runtime.sendMessage({ type: 'STOP_CAPTURE' });
  } catch {
    // ignore
  }
  setStatus('Idle', false);
}

async function clearAll() {
  clearTranscript();
  try {
    await chrome.runtime.sendMessage({ type: 'CLEAR_CAPTURE' });
  } catch {
    // ignore
  }
}

btnStart.addEventListener('click', startTranscription);
btnStop.addEventListener('click', stopTranscription);
btnClear.addEventListener('click', clearAll);
btnSettings.addEventListener('click', () => chrome.runtime.openOptionsPage());
btnAnswer.addEventListener('click', generateAnswer);
btnCopyAnswer.addEventListener('click', copyAnswer);
if (answerFontSize) {
  answerFontSize.addEventListener('input', () => {
    const size = Number(answerFontSize.value) || 20;
    settings.answerFontSize = size;
    applyAnswerFontSize(size);
    chrome.storage.sync.set({ answerFontSize: size });
  });
}
btnBriefSave.addEventListener('click', saveBrief);
btnBriefToggle.addEventListener('click', toggleBriefSection);
briefSection.querySelector('.sp-brief-header').addEventListener('click', (e) => {
  if (e.target === btnBriefToggle || e.target.closest('#sp-brief-toggle')) return;
  toggleBriefSection();
});
briefTitleInput.addEventListener('input', markBriefDirty);
briefContentInput.addEventListener('input', markBriefDirty);

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  if (changes.meetingLocale?.newValue) {
    settings.meetingLocale = changes.meetingLocale.newValue;
    settings.language = changes.meetingLocale.newValue;
  }
  if (changes.language?.newValue) settings.language = changes.language.newValue;
  if (changes.showRomaji?.newValue !== undefined) settings.showRomaji = changes.showRomaji.newValue;
  if (changes.showInterim?.newValue !== undefined) settings.showInterim = changes.showInterim.newValue;
  if (changes.yourSpeakerName?.newValue) settings.yourSpeakerName = changes.yourSpeakerName.newValue;
  if (changes.autoAnswer?.newValue !== undefined) settings.autoAnswer = changes.autoAnswer.newValue;
  if (changes.answerFontSize?.newValue) {
    settings.answerFontSize = changes.answerFontSize.newValue;
    applyAnswerFontSize(settings.answerFontSize);
  }
});

chrome.runtime.onMessage.addListener((message, sender) => {
  // Content script messages are relayed by the background — ignore direct delivery.
  if (sender.tab) return;

  switch (message.type) {
    case 'TRANSCRIPT_APPEND':
      appendTranscript(message.speakerName, message.text, message.isFinal !== false);
      break;
    case 'TRANSCRIPT_UPDATE_LAST':
      updateLastSpeakerLine(message.speakerName, message.text);
      break;
    case 'STATUS_UPDATE':
      setStatus(message.status || 'Idle', message.isActive === true);
      break;
    case 'TRANSCRIPT_CLEAR':
      clearTranscript();
      break;
    case 'ANSWER_AUTO_START':
      beginAnswerDisplay(message.question);
      break;
    case 'ANSWER_CHUNK':
      if (message.source) setAnswerSourceLabel(message.source);
      displayStreamingPartial(message.partial || '');
      break;
    case 'ANSWER_DONE':
      showAnswer(message.question, message.answer || '', message.source || 'ai');
      finishAnswerDisplay();
      break;
    case 'ANSWER_ERROR':
      answerText.textContent = message.error || 'Failed to generate answer.';
      finishAnswerDisplay();
      break;
    default:
      break;
  }
});

chrome.tabs.onActivated.addListener(() => refreshMeetingContext());
chrome.tabs.onUpdated.addListener((_tabId, changeInfo) => {
  if (changeInfo.url || changeInfo.status === 'complete') {
    refreshMeetingContext();
  }
});

(async function init() {
  try {
    await chrome.runtime.sendMessage({ type: 'IMPORT_SETUP', force: true });
  } catch {
    // background not ready
  }

  await new Promise((resolve) => {
    chrome.storage.sync.get(
      ['language', 'meetingLocale', 'showRomaji', 'showInterim', 'yourSpeakerName', 'autoAnswer', 'answerFontSize'],
      (data) => {
        if (data.meetingLocale) {
          settings.meetingLocale = data.meetingLocale;
          settings.language = data.meetingLocale;
        } else if (data.language) {
          settings.language = data.language;
          settings.meetingLocale = data.language.startsWith('ja') ? 'ja-JP' : data.language;
        }
        if (data.showRomaji !== undefined) settings.showRomaji = data.showRomaji;
        if (data.showInterim !== undefined) settings.showInterim = data.showInterim;
        if (data.yourSpeakerName) settings.yourSpeakerName = data.yourSpeakerName;
        if (data.autoAnswer !== undefined) settings.autoAnswer = data.autoAnswer;
        if (data.answerFontSize) settings.answerFontSize = data.answerFontSize;
        applyAnswerFontSize(settings.answerFontSize || 20);
        resolve();
      }
    );
  });

  applyAnswerFontSize(settings.answerFontSize || 20);
  await loadBrief();
  await refreshMeetingContext();

  try {
    const state = await chrome.runtime.sendMessage({ type: 'GET_CAPTURE_STATE' });
    if (state?.isActive) {
      setStatus('Listening…', true);
    }
    if (state?.lines?.length) {
      for (const line of state.lines) {
        if (line.update) {
          updateLastSpeakerLine(line.speakerName, line.text);
        } else {
          appendTranscript(line.speakerName, line.text, line.isFinal !== false);
        }
      }
    }
  } catch {
    // background not ready
  }
})();
