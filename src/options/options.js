const fields = [
  'language',
  'meetingLocale',
  'showRomaji',
  'autoAnswer',
  'showInterim',
  'sttProvider',
  'aiProvider',
  'ollamaUrl',
  'ollamaModel',
  'yourSpeakerName',
];

const CUSTOM_MODEL_VALUE = '__custom__';

const PRESET_MODELS = [
  { group: 'Qwen3', models: [
    { value: 'qwen3:1.7b', label: 'Qwen3 1.7B' },
    { value: 'qwen3:4b', label: 'Qwen3 4B' },
    { value: 'qwen3:8b', label: 'Qwen3 8B' },
    { value: 'qwen3:14b', label: 'Qwen3 14B' },
    { value: 'qwen3:latest', label: 'Qwen3 (latest)' },
  ]},
  { group: 'Qwen2.5', models: [
    { value: 'qwen2.5:0.5b', label: 'Qwen2.5 0.5B' },
    { value: 'qwen2.5:1.5b', label: 'Qwen2.5 1.5B' },
    { value: 'qwen2.5:3b', label: 'Qwen2.5 3B' },
    { value: 'qwen2.5:7b', label: 'Qwen2.5 7B' },
    { value: 'qwen2.5:14b', label: 'Qwen2.5 14B' },
    { value: 'qwen2.5:32b', label: 'Qwen2.5 32B' },
    { value: 'qwen2.5:latest', label: 'Qwen2.5 (latest)' },
  ]},
  { group: 'Mistral', models: [
    { value: 'mistral:latest', label: 'Mistral (latest)' },
    { value: 'mistral:7b', label: 'Mistral 7B' },
    { value: 'mistral-nemo:latest', label: 'Mistral Nemo' },
    { value: 'mixtral:8x7b', label: 'Mixtral 8x7B' },
  ]},
  { group: 'Llama & others', models: [
    { value: 'llama3.2:latest', label: 'Llama 3.2 (latest)' },
    { value: 'llama3.2:3b', label: 'Llama 3.2 3B' },
    { value: 'llama3.1:8b', label: 'Llama 3.1 8B' },
    { value: 'gemma2:latest', label: 'Gemma 2' },
    { value: 'phi3:latest', label: 'Phi-3' },
  ]},
];

let installedModels = [];

function getOllamaUrl() {
  return document.getElementById('ollamaUrl').value.trim() || 'http://localhost:11434';
}

function allKnownModelValues() {
  const values = new Set(PRESET_MODELS.flatMap((g) => g.models.map((m) => m.value)));
  for (const name of installedModels) values.add(name);
  return values;
}

function buildModelSelect(selectedModel) {
  const select = document.getElementById('ollamaModelSelect');
  select.innerHTML = '';

  for (const { group, models } of PRESET_MODELS) {
    const optgroup = document.createElement('optgroup');
    optgroup.label = group;
    for (const m of models) {
      const opt = document.createElement('option');
      opt.value = m.value;
      opt.textContent = m.label;
      optgroup.appendChild(opt);
    }
    select.appendChild(optgroup);
  }

  if (installedModels.length) {
    const presetValues = new Set(PRESET_MODELS.flatMap((g) => g.models.map((m) => m.value)));
    const installedGroup = document.createElement('optgroup');
    installedGroup.label = 'Installed on Ollama';
    for (const name of installedModels) {
      if (presetValues.has(name)) continue;
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      installedGroup.appendChild(opt);
    }
    if (installedGroup.children.length) {
      select.appendChild(installedGroup);
    }
  }

  const customOpt = document.createElement('option');
  customOpt.value = CUSTOM_MODEL_VALUE;
  customOpt.textContent = 'Custom model…';
  select.appendChild(customOpt);

  applyModelSelection(selectedModel);
}

function applyModelSelection(model) {
  const select = document.getElementById('ollamaModelSelect');
  const customInput = document.getElementById('ollamaModelCustom');
  const known = allKnownModelValues();

  if (model && known.has(model)) {
    select.value = model;
    customInput.hidden = true;
    return;
  }

  if (model) {
    select.value = CUSTOM_MODEL_VALUE;
    customInput.hidden = false;
    customInput.value = model;
    return;
  }

  select.value = 'qwen3:4b';
  customInput.hidden = true;
}

function getSelectedModel() {
  const select = document.getElementById('ollamaModelSelect');
  if (select.value === CUSTOM_MODEL_VALUE) {
    return document.getElementById('ollamaModelCustom').value.trim() || 'qwen3:4b';
  }
  return select.value;
}

function onModelSelectChange() {
  const isCustom = document.getElementById('ollamaModelSelect').value === CUSTOM_MODEL_VALUE;
  document.getElementById('ollamaModelCustom').hidden = !isCustom;
}

async function refreshOllamaModels() {
  const status = document.getElementById('ollama-refresh-status');
  const btn = document.getElementById('ollama-refresh');
  const current = getSelectedModel();

  btn.disabled = true;
  status.textContent = 'Fetching models from Ollama…';

  try {
    const response = await fetch(`${getOllamaUrl().replace(/\/$/, '')}/api/tags`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);

    const data = await response.json();
    installedModels = (data.models || [])
      .map((m) => m.name)
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));

    buildModelSelect(current);
    status.textContent = installedModels.length
      ? `Found ${installedModels.length} installed model(s).`
      : 'No models installed. Run: ollama pull qwen3:4b';
  } catch {
    status.textContent = 'Could not reach Ollama. Is it running? (ollama serve)';
  } finally {
    btn.disabled = false;
  }
}

const KEY_FIELDS = ['anthropicApiKey', 'openaiApiKey', 'geminiApiKey', 'googleSttKey'];

function updateProviderVisibility(provider) {
  document.getElementById('anthropic-settings').hidden = provider !== 'anthropic';
  document.getElementById('openai-settings').hidden = provider !== 'openai';
  document.getElementById('gemini-settings').hidden = provider !== 'gemini';
  document.getElementById('ollama-settings').hidden = provider !== 'ollama';
}

document.addEventListener('DOMContentLoaded', async () => {
  const data = await chrome.storage.sync.get(fields);
  const local = await chrome.storage.local.get(['meetingBrief', ...KEY_FIELDS]);

  for (const field of KEY_FIELDS) {
    if (local[field]) document.getElementById(field).value = local[field];
  }

  if (data.language) document.getElementById('language').value = data.language;
  if (data.meetingLocale) {
    document.getElementById('meetingLocale').value = data.meetingLocale;
  } else if ((data.language || '').startsWith('ja')) {
    document.getElementById('meetingLocale').value = 'ja-JP';
  }
  document.getElementById('showRomaji').checked = data.showRomaji !== false;
  document.getElementById('autoAnswer').checked = false;
  if (data.sttProvider) document.getElementById('sttProvider').value = data.sttProvider;
  if (data.aiProvider) document.getElementById('aiProvider').value = data.aiProvider;
  if (data.ollamaUrl) document.getElementById('ollamaUrl').value = data.ollamaUrl;
  if (data.yourSpeakerName) document.getElementById('yourSpeakerName').value = data.yourSpeakerName;
  if (local.meetingBrief?.title) document.getElementById('meetingBriefTitle').value = local.meetingBrief.title;
  if (local.meetingBrief?.content) document.getElementById('meetingBriefContent').value = local.meetingBrief.content;
  document.getElementById('showInterim').checked = data.showInterim !== false;

  buildModelSelect(data.ollamaModel || 'qwen3:4b');

  const provider = data.aiProvider || 'anthropic';
  document.getElementById('aiProvider').value = provider;
  updateProviderVisibility(provider);

  if (provider === 'ollama') {
    refreshOllamaModels();
  }

  document.getElementById('aiProvider').addEventListener('change', (e) => {
    updateProviderVisibility(e.target.value);
    if (e.target.value === 'ollama') refreshOllamaModels();
  });
  document.getElementById('ollamaModelSelect').addEventListener('change', onModelSelectChange);
  document.getElementById('ollama-refresh').addEventListener('click', refreshOllamaModels);
  document.getElementById('meetingLocale').addEventListener('change', (e) => {
    const locale = e.target.value;
    if (locale === 'ja-JP') {
      document.getElementById('language').value = 'ja-JP';
      document.getElementById('showRomaji').checked = true;
    } else if (locale === 'en-US') {
      document.getElementById('language').value = 'en-US';
    }
  });
  document.getElementById('save').addEventListener('click', save);
  document.getElementById('saveBrief').addEventListener('click', saveMeetingBrief);
  document.getElementById('importSetup').addEventListener('click', importSetup);
});

async function importSetup() {
  try {
    const result = await chrome.runtime.sendMessage({ type: 'IMPORT_SETUP', force: true });
    if (!result?.ok) {
      alert(result?.error || 'Auto-import failed. Reload the extension and try again.');
      return;
    }
    const local = await chrome.storage.local.get(['meetingBrief']);
    if (local.meetingBrief) {
      document.getElementById('meetingBriefTitle').value = local.meetingBrief.title || '';
      document.getElementById('meetingBriefContent').value = local.meetingBrief.content || '';
    }
    const sync = await chrome.storage.sync.get(fields);
    if (sync.aiProvider) document.getElementById('aiProvider').value = sync.aiProvider;
    if (sync.meetingLocale) document.getElementById('meetingLocale').value = sync.meetingLocale;
    if (sync.language) document.getElementById('language').value = sync.language;
    if (sync.showRomaji !== undefined) document.getElementById('showRomaji').checked = sync.showRomaji;
    if (sync.yourSpeakerName) document.getElementById('yourSpeakerName').value = sync.yourSpeakerName;
    updateProviderVisibility(sync.aiProvider || 'openai');
    const msg = document.getElementById('import-setup-msg');
    msg.textContent = result.skipped ? 'Already imported' : 'Imported!';
    msg.hidden = false;
    setTimeout(() => {
      msg.hidden = true;
      msg.textContent = 'Imported!';
    }, 2500);
  } catch (err) {
    alert(`Import failed: ${err.message}`);
  }
}

async function saveMeetingBrief() {
  const title = document.getElementById('meetingBriefTitle').value.trim();
  const content = document.getElementById('meetingBriefContent').value.trim();

  if (!content) return;

  await chrome.storage.local.set({
    meetingBrief: { title, content, updatedAt: Date.now() },
  });

  const msg = document.getElementById('brief-saved-msg');
  msg.hidden = false;
  setTimeout(() => {
    msg.hidden = true;
  }, 2000);
}

async function save() {
  const meetingLocale = document.getElementById('meetingLocale').value;
  const settings = {
    meetingLocale,
    language: document.getElementById('language').value,
    showRomaji: document.getElementById('showRomaji').checked,
    autoAnswer: false,
    showInterim: document.getElementById('showInterim').checked,
    sttProvider: document.getElementById('sttProvider').value,
    aiProvider: document.getElementById('aiProvider').value,
    ollamaUrl: getOllamaUrl(),
    ollamaModel: getSelectedModel(),
    yourSpeakerName: document.getElementById('yourSpeakerName').value.trim() || 'You',
  };

  await chrome.storage.sync.set(settings);

  // API keys stay on this device only — never in sync storage.
  const keys = {};
  for (const field of KEY_FIELDS) {
    keys[field] = document.getElementById(field).value.trim();
  }
  await chrome.storage.local.set(keys);

  const msg = document.getElementById('saved-msg');
  msg.hidden = false;
  setTimeout(() => {
    msg.hidden = true;
  }, 2000);
}
