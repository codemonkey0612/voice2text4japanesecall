(function () {
  'use strict';

  if (window.__voice2textLoaded) return;
  window.__voice2textLoaded = true;

  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const isGoogleMeet = location.hostname === 'meet.google.com';

  let isActive = false;
  let micRecognition = null;
  let captionObserver = null;
  let captionPollTimer = null;
  let captionContainer = null;
  let captionRowId = 0;
  const captionNodeToKey = new WeakMap();
  const captionPendingRows = new Map();
  const captionLastCommitted = new Map();
  const captionSeenHashes = new Map();
  const CAPTION_STABILITY_MS = 400;
  const CAPTION_POLL_MS = 300;
  const CAPTION_MAX_PENDING_MS = 3500;
  const CAPTION_SEEN_TTL_MS = 10 * 60 * 1000;
  const CAPTION_UI_BLOCKLIST = [
    'arrow_downward',
    'jump to bottom',
    'jump to the bottom',
    'open caption settings',
    'caption settings',
    'picture-in-picture',
    'looking for others',
  ];

  const settings = { language: 'en-US', meetingLocale: 'en-US', showInterim: true, yourSpeakerName: 'You' };
  let lastMicText = '';
  let lastMicTime = 0;
  let lastMicFinalSent = '';
  let micRestartTimer = null;
  const recentMicFinals = [];
  let captionFallbackTimer = null;
  let captionsDetected = false;

  chrome.storage.sync.get(['language', 'meetingLocale', 'showInterim', 'yourSpeakerName'], (data) => {
    if (data.meetingLocale) {
      settings.meetingLocale = data.meetingLocale;
      settings.language = data.meetingLocale;
    } else if (data.language) {
      settings.language = data.language;
      settings.meetingLocale = data.language;
    }
    if (data.showInterim !== undefined) settings.showInterim = data.showInterim;
    if (data.yourSpeakerName) settings.yourSpeakerName = data.yourSpeakerName;
  });

  function yourSpeakerLabel() {
    return (settings.yourSpeakerName || 'You').trim() || 'You';
  }

  function sendAppend(speakerName, text, isFinal) {
    chrome.runtime.sendMessage({
      type: 'TRANSCRIPT_APPEND',
      speakerName,
      text,
      isFinal,
    }).catch(() => {});
  }

  function sendStatus(status, active) {
    chrome.runtime.sendMessage({
      type: 'STATUS_UPDATE',
      status,
      isActive: active,
    }).catch(() => {});
  }

  function clearCaptionState() {
    captionPendingRows.clear();
    captionLastCommitted.clear();
    captionSeenHashes.clear();
    captionContainer = null;
  }

  async function startCapture() {
    if (isActive) return;
    isActive = true;
    sendStatus('Listening…', true);

    startMicRecognition();
    startCaptionObserver();
  }

  async function stopCapture() {
    if (!isActive) return;
    isActive = false;

    stopMicRecognition();
    stopCaptionObserver();
    sendStatus('Idle', false);

    try {
      await chrome.runtime.sendMessage({ type: 'STOP_TRANSCRIPTION' });
    } catch {
      // ignore
    }
  }

  function normalizeText(text) {
    return (text || '').replace(/\s+/g, ' ').trim().toLowerCase();
  }

  function isRecentMicDuplicate(text) {
    const norm = normalizeText(text);
    if (!norm) return true;
    const now = Date.now();
    return recentMicFinals.some(
      (entry) => entry.text === norm && now - entry.time < 8000
    );
  }

  function rememberMicFinal(text) {
    const norm = normalizeText(text);
    if (!norm) return;
    recentMicFinals.push({ text: norm, time: Date.now() });
    if (recentMicFinals.length > 20) recentMicFinals.shift();
    lastMicText = norm;
    lastMicTime = Date.now();
    lastMicFinalSent = norm;
  }

  function scheduleMicRestart(delayMs = 80) {
    if (micRestartTimer) clearTimeout(micRestartTimer);
    micRestartTimer = setTimeout(() => {
      micRestartTimer = null;
      if (!isActive || !micRecognition) return;
      try {
        micRecognition.start();
      } catch {
        scheduleMicRestart(300);
      }
    }, delayMs);
  }

  function startMicRecognition() {
    if (!SpeechRecognition) {
      sendAppend(yourSpeakerLabel(), 'Speech recognition is not supported in this browser.', true);
      return;
    }

    micRecognition = new SpeechRecognition();
    micRecognition.lang = settings.language;
    micRecognition.continuous = true;
    micRecognition.interimResults = settings.showInterim;
    micRecognition.maxAlternatives = 1;

    micRecognition.onresult = (event) => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = (result[0].transcript || '').trim();
        if (!text) continue;

        if (result.isFinal) {
          if (isRecentMicDuplicate(text)) continue;
          rememberMicFinal(text);
          sendAppend(yourSpeakerLabel(), text, true);
        } else if (settings.showInterim) {
          sendAppend(yourSpeakerLabel(), text, false);
        }
      }
    };

    micRecognition.onerror = (event) => {
      if (event.error === 'not-allowed') {
        sendAppend(
          yourSpeakerLabel(),
          'Microphone unavailable — continuing with Meet captions only.',
          true
        );
        stopMicRecognition();
        return;
      } else if (event.error === 'no-speech' || event.error === 'aborted') {
        // benign — recognition will restart
      } else {
        console.warn('Mic recognition error:', event.error);
        scheduleMicRestart(200);
      }
    };

    micRecognition.onend = () => {
      if (isActive) scheduleMicRestart();
    };

    try {
      micRecognition.start();
    } catch (err) {
      sendAppend(yourSpeakerLabel(), `Could not start microphone: ${err.message}`, true);
    }
  }

  function stopMicRecognition() {
    if (micRestartTimer) {
      clearTimeout(micRestartTimer);
      micRestartTimer = null;
    }
    if (micRecognition) {
      micRecognition.onend = null;
      micRecognition.abort();
      micRecognition = null;
    }
  }

  function findMeetCaptionContainer() {
    if (!isGoogleMeet) return findZoomCaptionContainer();

    const labels = ['Captions', 'Sous-titres', 'Untertitel', 'Leyendas', '字幕', 'キャプション', '字幕（'];
    for (const label of labels) {
      const region = document.querySelector(`[role="region"][aria-label*="${label}"]`);
      if (region) return region;
    }

    for (const region of document.querySelectorAll('[role="region"]')) {
      const label = (region.getAttribute('aria-label') || '').toLowerCase();
      if (/caption|subtitle|字幕|legenda|sous.titre|untertitel/.test(label)) {
        return region;
      }
    }

    for (const jsname of ['tgaKEf', 'dsyhDe', 'rQC7Ie', 'WUFI9b']) {
      const node = document.querySelector(`[jsname="${jsname}"]`);
      if (node) return node.closest('[role="region"]') || node;
    }

    for (const el of document.querySelectorAll('[aria-live="polite"], [aria-live="assertive"]')) {
      const text = (el.textContent || '').trim();
      if (text.length >= 2 && text.length < 4000 && !el.closest('button')) {
        return el;
      }
    }

    return null;
  }

  function findCaptionFallbackRoots() {
    const roots = [];
    const selectors = [
      '[jsname="dsyhDe"]',
      '[jsname="tgaKEf"]',
      '[jsname="rQC7Ie"]',
      '[data-caption-window]',
      '.a4cQT',
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el && !roots.includes(el)) roots.push(el);
    }
    return roots;
  }

  function findZoomCaptionContainer() {
    const selectors = [
      '.live-transcription-subtitle__box',
      '.live-transcription-subtitle__item',
      '.zmclosedcaption',
      '.closed-caption__text',
      '.caption-text',
      '[data-live-caption-text]',
    ];
    for (const sel of selectors) {
      const node = document.querySelector(sel);
      if (node) return node.closest('[role="log"]') || node.parentElement || node;
    }
    return null;
  }

  function isProfileImg(img) {
    if (!img || img.tagName !== 'IMG') return false;
    const src = (img.getAttribute('src') || '').trim();
    return src.length > 0 && (src.startsWith('http') || src.startsWith('data:'));
  }

  function parseMeetCaptionRow(element) {
    if (!element?.querySelector) return null;

    const img = element.querySelector('img');
    if (img && isProfileImg(img)) {
      const speakerDiv = img.nextElementSibling;
      const transcriptDiv = img.parentElement?.nextElementSibling;
      const text = (transcriptDiv?.textContent || '').replace(/\s+/g, ' ').trim();
      if (!text) return null;
      const speaker = (speakerDiv?.textContent || '').replace(/\s+/g, ' ').trim();
      return { speaker, text };
    }

    const raw = (element.textContent || '').replace(/\s+/g, ' ').trim();
    if (!raw) return null;

    const colonIndex = raw.indexOf(':');
    if (colonIndex > 0 && colonIndex < 60) {
      const speaker = raw.slice(0, colonIndex).trim();
      const text = raw.slice(colonIndex + 1).trim();
      if (text) return { speaker, text };
    }

    return { speaker: '', text: raw };
  }

  function getMeetCaptionRows(container) {
    const rows = [];
    const seen = new Set();

    for (const img of container.querySelectorAll('img')) {
      if (!isProfileImg(img)) continue;
      const text = (img.parentElement?.nextElementSibling?.textContent || '').trim();
      if (!text) continue;

      const rowWrapper = img.parentElement?.parentElement;
      if (!rowWrapper || seen.has(rowWrapper)) continue;
      if (rowWrapper.closest('button') || rowWrapper.querySelector('button')) continue;

      seen.add(rowWrapper);
      const parsed = parseMeetCaptionRow(rowWrapper);
      if (parsed && isReasonableCaptionText(parsed.text)) {
        rows.push({ node: rowWrapper, ...parsed });
      }
    }

    if (rows.length > 0) return rows;

    for (const child of container.children || []) {
      if (child.closest('button') || child.querySelector('button')) continue;
      if (child.getAttribute('aria-label')?.toLowerCase().includes('settings')) continue;
      const parsed = parseMeetCaptionRow(child);
      if (parsed && !isCaptionUiNoise(parsed.speaker, parsed.text)) {
        rows.push({ node: child, ...parsed });
      }
    }

    return rows;
  }

  function captionRowKey(node) {
    let id = captionNodeToKey.get(node);
    if (!id) {
      captionRowId += 1;
      id = `v2t-row-${captionRowId}`;
      captionNodeToKey.set(node, id);
    }
    return id;
  }

  function captionHash(speaker, text) {
    return `${speaker}\n${text}`;
  }

  function isCaptionSeen(speaker, text) {
    const h = captionHash(speaker, text);
    const t = captionSeenHashes.get(h);
    if (t == null) return false;
    if (Date.now() - t > CAPTION_SEEN_TTL_MS) {
      captionSeenHashes.delete(h);
      return false;
    }
    return true;
  }

  function markCaptionSeen(speaker, text) {
    captionSeenHashes.set(captionHash(speaker, text), Date.now());
  }

  function isReasonableCaptionText(text) {
    if (!text || text.length < 1) return false;
    if (text.length > 500) return false;
    const words = text.split(/\s+/).filter(Boolean);
    if (words.length > 80) return false;
    return true;
  }

  function isReasonableCaptionChunk(text) {
    if (!text || text.length < 1) return false;
    if (text.length > 200) return false;
    return true;
  }

  function isCaptionUiNoise(speaker, text) {
    const combined = `${speaker} ${text}`.toLowerCase();
    if (CAPTION_UI_BLOCKLIST.some((phrase) => combined.includes(phrase))) return true;
    if (/yellow.*cyan.*magenta/.test(combined)) return true;
    return false;
  }

  function getSelfSpeakerNames() {
    const names = new Set(['you']);
    const yours = yourSpeakerLabel().toLowerCase();
    if (yours) names.add(yours);
    document.querySelectorAll('[data-self-name]').forEach((el) => {
      const name = el.getAttribute('data-self-name')?.trim();
      if (name) names.add(name.toLowerCase());
    });
    return names;
  }

  function normalizeSpeakerName(speaker) {
    return (speaker || '')
      .replace(/[（(][^）)]*[）)]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isSelfSpeaker(speaker) {
    const normalized = normalizeSpeakerName(speaker).toLowerCase();
    if (!normalized) return false;
    return getSelfSpeakerNames().has(normalized);
  }

  function isDuplicateOfMic(text) {
    if (!lastMicText || Date.now() - lastMicTime > 8000) return false;
    const normalized = normalizeText(text);
    if (!normalized) return false;
    return normalized === lastMicText;
  }

  function commitCaptionRow(key, speaker, text) {
    if (!text || isCaptionUiNoise(speaker, text)) return;

    const displaySpeaker = normalizeSpeakerName(speaker) || 'Other';
    if (!displaySpeaker) return;
    if (isSelfSpeaker(displaySpeaker) || isDuplicateOfMic(text)) return;

    const prev = captionLastCommitted.get(key);
    let toCommit = text;

    if (prev && prev.speaker === displaySpeaker) {
      if (text.startsWith(prev.text)) {
        toCommit = text.slice(prev.text.length).trim();
        if (!toCommit) return;
      } else if (normalizeText(text) === normalizeText(prev.text)) {
        return;
      }
      // New utterance on same DOM node — commit full text as a new line
    } else if (!isReasonableCaptionText(text)) {
      return;
    }

    if (!isReasonableCaptionChunk(toCommit) && !isReasonableCaptionText(toCommit)) return;
    if (isCaptionSeen(displaySpeaker, toCommit)) return;

    markCaptionSeen(displaySpeaker, toCommit);
    captionLastCommitted.set(key, { speaker: displaySpeaker, text });

    captionsDetected = true;
    if (captionFallbackTimer) {
      clearTimeout(captionFallbackTimer);
      captionFallbackTimer = null;
    }

    sendAppend(displaySpeaker, toCommit, true);
  }

  function processCaptionContainer(container) {
    const rows = getMeetCaptionRows(container);
    const currentKeys = new Set();
    const now = Date.now();

    for (const row of rows) {
      const key = captionRowKey(row.node);
      currentKeys.add(key);
      const existing = captionPendingRows.get(key);

      if (existing) {
        if (existing.text !== row.text || existing.speaker !== row.speaker) {
          existing.speaker = row.speaker;
          existing.text = row.text;
          existing.lastUpdated = now;
        }
        const stableFor = now - existing.lastUpdated;
        const pendingFor = now - (existing.firstSeen || existing.lastUpdated);
        if (stableFor >= CAPTION_STABILITY_MS || pendingFor >= CAPTION_MAX_PENDING_MS) {
          commitCaptionRow(key, existing.speaker, existing.text);
          captionPendingRows.delete(key);
        }
      } else {
        captionPendingRows.set(key, {
          speaker: row.speaker,
          text: row.text,
          lastUpdated: now,
          firstSeen: now,
        });
      }
    }

    for (const [key, data] of captionPendingRows.entries()) {
      if (!currentKeys.has(key)) {
        commitCaptionRow(key, data.speaker, data.text);
        captionPendingRows.delete(key);
        captionLastCommitted.delete(key);
      }
    }
  }

  function parseOverlayCaptionBar(el) {
    if (!el?.textContent?.trim()) return null;

    const parsed = parseMeetCaptionRow(el);
    if (parsed?.text && parsed.speaker) return parsed;

    const directChildren = [...el.children].filter((c) => (c.textContent || '').trim());
    if (directChildren.length >= 2) {
      const speaker = (directChildren[0].textContent || '').replace(/\s+/g, ' ').trim();
      const text = directChildren
        .slice(1)
        .map((c) => c.textContent)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (speaker && text && speaker.length < 80 && isReasonableCaptionText(text)) {
        return { speaker, text };
      }
    }

    const raw = (el.textContent || '').replace(/\s+/g, ' ').trim();
    const colonIndex = raw.indexOf(':');
    if (colonIndex > 0 && colonIndex < 60) {
      const speaker = raw.slice(0, colonIndex).trim();
      const text = raw.slice(colonIndex + 1).trim();
      if (speaker && text) return { speaker, text };
    }

    return parsed;
  }

  function findMeetVideoOverlayRoots() {
    const roots = [];
    const selectors = ['.a4cQT', '[jsname="WUFI9b"]', '[jsname="VbkSUe"]', '[data-call-caption-text]'];
    for (const sel of selectors) {
      document.querySelectorAll(sel).forEach((el) => {
        const rect = el.getBoundingClientRect();
        if (rect.width > 40 && rect.height > 8 && rect.bottom > window.innerHeight * 0.45) {
          roots.push(el);
        }
      });
    }
    return roots;
  }

  function scanMeetVideoOverlayCaptions() {
    if (!isGoogleMeet) return;

    for (const root of findMeetVideoOverlayRoots()) {
      const parsed = parseOverlayCaptionBar(root);
      if (!parsed?.text) continue;

      const key = captionRowKey(root);
      const now = Date.now();
      const existing = captionPendingRows.get(key);

      if (existing && existing.speaker === parsed.speaker && parsed.text.startsWith(existing.text)) {
        captionPendingRows.set(key, { ...existing, text: parsed.text, lastUpdated: now });
      } else if (!existing || existing.text !== parsed.text) {
        if (existing && existing.text !== parsed.text) {
          commitCaptionRow(key, existing.speaker, existing.text);
        }
        captionPendingRows.set(key, {
          speaker: parsed.speaker,
          text: parsed.text,
          lastUpdated: now,
          firstSeen: now,
        });
      }
    }
  }

  function pollCaptions() {
    if (!isActive) return;

    const roots = new Set();
    const primary = findMeetCaptionContainer();
    if (primary) roots.add(primary);
    for (const root of findCaptionFallbackRoots()) {
      roots.add(root);
    }
    for (const root of findMeetVideoOverlayRoots()) {
      roots.add(root);
    }

    if (isGoogleMeet) {
      scanMeetVideoOverlayCaptions();
    }

    if (!roots.size) {
      captionContainer = null;
      return;
    }

    captionContainer = primary || [...roots][0];
    for (const root of roots) {
      processCaptionContainer(root);
    }
  }

  function startCaptionObserver() {
    if (captionObserver) return;

    captionsDetected = false;
    pollCaptions();
    captionObserver = new MutationObserver(pollCaptions);
    captionObserver.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    captionPollTimer = setInterval(pollCaptions, CAPTION_POLL_MS);

    if (captionFallbackTimer) clearTimeout(captionFallbackTimer);
    captionFallbackTimer = setTimeout(() => {
      captionFallbackTimer = null;
      if (!isActive || captionsDetected) return;
      chrome.runtime.sendMessage({ type: 'START_TRANSCRIPTION' }).catch(() => {});
    }, 8000);
  }

  function stopCaptionObserver() {
    if (captionFallbackTimer) {
      clearTimeout(captionFallbackTimer);
      captionFallbackTimer = null;
    }
    captionsDetected = false;

    if (captionObserver) {
      captionObserver.disconnect();
      captionObserver = null;
    }
    if (captionPollTimer) {
      clearInterval(captionPollTimer);
      captionPollTimer = null;
    }

    for (const [key, data] of captionPendingRows.entries()) {
      commitCaptionRow(key, data.speaker, data.text);
    }
    clearCaptionState();
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    switch (message.type) {
      case 'PING':
        sendResponse({ ok: true, hasOverlay: Boolean(window.__voice2textOverlay) });
        break;
      case 'START_CAPTURE':
        startCapture().then(() => sendResponse({ ok: true }));
        return true;
      case 'STOP_CAPTURE':
        stopCapture().then(() => sendResponse({ ok: true }));
        return true;
      case 'CLEAR_CAPTURE':
        clearCaptionState();
        window.__voice2textOverlay?.hide();
        sendResponse({ ok: true });
        break;
      case 'ANSWER_AUTO_START':
        window.__voice2textOverlay?.showStart(message.question);
        break;
      case 'ANSWER_CHUNK':
        window.__voice2textOverlay?.showChunk(message.partial || '');
        break;
      case 'ANSWER_DONE':
        window.__voice2textOverlay?.showDone(message.question, message.answer || '');
        break;
      case 'ANSWER_ERROR':
        window.__voice2textOverlay?.showError(message.error);
        break;
      default:
        break;
    }
    return false;
  });
})();
