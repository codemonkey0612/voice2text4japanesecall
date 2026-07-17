(function () {
  'use strict';

  if (window.__voice2textOverlay) return;

  const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/;
  const MARKER_RE = /【\s*(Q[_\-\s]?EN|JA|ROMAJI|EN|日本語|ローマ字)\s*】/gi;
  const SECTION_RE = '【\\s*(Q[_\\-\\s]?EN|JA|ROMAJI|EN)\\s*】';

  function parseSections(raw) {
    const sections = { qEn: '', ja: '', romaji: '', en: '' };
    const text = (raw || '').trim();
    if (!text) return sections;
    const re = new RegExp(SECTION_RE, 'gi');
    const found = [];
    let match;
    while ((match = re.exec(text))) {
      found.push({ key: match[1].toUpperCase().replace(/[^A-Z]/g, ''), start: match.index, end: re.lastIndex });
    }
    for (let i = 0; i < found.length; i++) {
      const body = text.slice(found[i].end, i + 1 < found.length ? found[i + 1].start : text.length).trim();
      if (found[i].key === 'QEN') sections.qEn = body;
      else if (found[i].key === 'JA') sections.ja = body;
      else if (found[i].key === 'ROMAJI') sections.romaji = body;
      else if (found[i].key === 'EN') sections.en = body;
    }
    return sections;
  }

  function cleanRomajiBlock(text) {
    return (text || '')
      .replace(CJK_RE, '')
      .replace(MARKER_RE, '')
      .split(/\n/)
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .filter(Boolean)
      .join('\n\n');
  }

  function extractRomaji(raw) {
    if (!raw) return '';
    const marker = String(raw).match(/【ROMAJI】\s*([\s\S]*?)(?=【\s*EN\s*】|$)/i);
    if (marker) return cleanRomajiBlock(marker[1]);
    return cleanRomajiBlock(raw);
  }

  function extractStreamingRomaji(partial) {
    if (!partial) return '';
    const marker = String(partial).match(/【ROMAJI】\s*([\s\S]*?)(?=【\s*EN\s*】|$)/i);
    if (marker) return cleanRomajiBlock(marker[1]);
    if (!CJK_RE.test(partial) && !/【/.test(partial) && /[a-zA-ZāīūēōĀĪŪĒŌ]/.test(partial)) {
      return cleanRomajiBlock(partial);
    }
    return '';
  }

  const root = document.createElement('div');
  root.id = 'voice2text-answer-overlay';
  root.hidden = true;
  root.innerHTML = `
    <style>
      #voice2text-answer-overlay {
        position: fixed;
        top: 8px;
        left: 50%;
        transform: translateX(-50%);
        z-index: 2147483647;
        width: min(96vw, 1100px);
        max-width: 1100px;
        font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
        pointer-events: auto;
      }
      #voice2text-answer-overlay[hidden] { display: none !important; }
      #voice2text-answer-overlay .v2t-card {
        background: linear-gradient(145deg, rgba(20, 20, 42, 0.98), rgba(14, 14, 30, 0.99));
        border: 2px solid rgba(139, 108, 255, 0.65);
        border-radius: 14px;
        box-shadow: 0 16px 56px rgba(0, 0, 0, 0.65);
        padding: 14px 22px 18px;
        backdrop-filter: blur(10px);
        max-height: min(50vh, 560px);
        display: flex;
        flex-direction: column;
      }
      #voice2text-answer-overlay .v2t-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        margin-bottom: 8px;
        flex-shrink: 0;
      }
      #voice2text-answer-overlay .v2t-label {
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: #b9a5ff;
      }
      #voice2text-answer-overlay .v2t-actions {
        display: flex;
        gap: 8px;
      }
      #voice2text-answer-overlay .v2t-btn {
        border: 1px solid rgba(255,255,255,0.2);
        background: rgba(255,255,255,0.08);
        color: #e8e8f0;
        border-radius: 6px;
        padding: 4px 10px;
        font-size: 12px;
        cursor: pointer;
      }
      #voice2text-answer-overlay .v2t-btn:hover {
        background: rgba(255,255,255,0.16);
      }
      #voice2text-answer-overlay .v2t-question {
        font-size: 12px;
        color: #8b93ad;
        line-height: 1.4;
        margin-bottom: 4px;
        word-break: break-word;
        flex-shrink: 0;
      }
      #voice2text-answer-overlay .v2t-question-en {
        font-size: 13px;
        color: #9fd8ff;
        line-height: 1.45;
        margin: 0 0 10px;
        padding: 5px 10px;
        background: rgba(79, 140, 255, 0.14);
        border-left: 3px solid #4f8cff;
        border-radius: 0 8px 8px 0;
        word-break: break-word;
        flex-shrink: 0;
      }
      #voice2text-answer-overlay .v2t-question-en[hidden] { display: none; }
      #voice2text-answer-overlay .v2t-en {
        font-size: 13px;
        color: #b8f0cf;
        line-height: 1.5;
        margin: 10px 0 0;
        padding: 6px 10px;
        background: rgba(52, 199, 123, 0.12);
        border-left: 3px solid #34c77b;
        border-radius: 0 8px 8px 0;
        word-break: break-word;
        white-space: pre-wrap;
      }
      #voice2text-answer-overlay .v2t-en[hidden] { display: none; }
      #voice2text-answer-overlay .v2t-body {
        overflow-y: auto;
        flex: 1;
        min-height: 0;
        padding-right: 4px;
      }
      #voice2text-answer-overlay .v2t-body::-webkit-scrollbar {
        width: 6px;
      }
      #voice2text-answer-overlay .v2t-body::-webkit-scrollbar-thumb {
        background: rgba(255,255,255,0.2);
        border-radius: 3px;
      }
      #voice2text-answer-overlay .v2t-romaji {
        font-size: clamp(17px, 1.9vw, 24px);
        line-height: 1.7;
        color: #f8f8ff;
        font-weight: 500;
        word-break: break-word;
        white-space: pre-wrap;
      }
      #voice2text-answer-overlay .v2t-romaji.v2t-loading {
        color: #b0bec5;
        font-style: italic;
      }
    </style>
    <div class="v2t-card">
      <div class="v2t-header">
        <span class="v2t-label">Read aloud (romaji)</span>
        <div class="v2t-actions">
          <button type="button" class="v2t-btn" data-action="copy">Copy</button>
          <button type="button" class="v2t-btn" data-action="close">✕</button>
        </div>
      </div>
      <p class="v2t-question"></p>
      <p class="v2t-question-en" hidden></p>
      <div class="v2t-body">
        <p class="v2t-romaji v2t-loading"></p>
        <p class="v2t-en" hidden></p>
      </div>
    </div>
  `;

  const questionEl = root.querySelector('.v2t-question');
  const questionEnEl = root.querySelector('.v2t-question-en');
  const romajiEl = root.querySelector('.v2t-romaji');
  const enEl = root.querySelector('.v2t-en');

  function show() {
    if (!root.parentElement) document.documentElement.appendChild(root);
    root.hidden = false;
  }

  function hide() {
    root.hidden = true;
    questionEl.textContent = '';
    romajiEl.textContent = '';
    romajiEl.classList.add('v2t-loading');
    setTranslations({ qEn: '', en: '' });
  }

  function setTranslations(sections) {
    const qEn = (sections.qEn || '').trim();
    const en = (sections.en || '').trim();
    questionEnEl.textContent = qEn ? `EN: ${qEn}` : '';
    questionEnEl.hidden = !qEn;
    enEl.textContent = en ? `You're saying: ${en}` : '';
    enEl.hidden = !en;
  }

  function setQuestion(question) {
    if (!question) {
      questionEl.textContent = '';
      return;
    }
    questionEl.textContent = `${question.speaker || 'Customer'}: ${question.question || ''}`;
  }

  function setRomaji(text, loading = false) {
    romajiEl.textContent = text || (loading ? '…' : '');
    romajiEl.classList.toggle('v2t-loading', loading && !text);
  }

  root.addEventListener('click', (event) => {
    const action = event.target?.dataset?.action;
    if (action === 'close') hide();
    if (action === 'copy') {
      const text = romajiEl.textContent?.trim();
      if (text && text !== '…') navigator.clipboard.writeText(text).catch(() => {});
    }
  });

  window.__voice2textOverlay = {
    showStart(question) {
      show();
      setQuestion(question);
      setRomaji('', true);
      setTranslations({ qEn: '', en: '' });
    },
    showChunk(partial) {
      show();
      const sections = parseSections(partial);
      setTranslations(sections);
      const romaji = extractStreamingRomaji(partial);
      if (romaji) setRomaji(romaji, false);
    },
    showDone(question, answer) {
      show();
      setQuestion(question);
      const sections = parseSections(answer);
      setTranslations(sections);
      const romaji = extractRomaji(answer);
      setRomaji(romaji || '…', !romaji);
    },
    showError(error) {
      show();
      questionEl.textContent = '';
      setTranslations({ qEn: '', en: '' });
      setRomaji(error || 'Failed to generate answer.', false);
    },
    hide,
    extractRomaji,
    extractStreamingRomaji,
  };
})();
