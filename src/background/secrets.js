/** Resolve API keys: user-entered keys (chrome.storage.local) first, then optional bundled secrets file. */

const SECRETS_PATH = 'src/data/secrets.json';
const USER_KEY_FIELDS = ['anthropicApiKey', 'openaiApiKey', 'geminiApiKey', 'googleSttKey'];
let cachedSecrets = null;

export async function loadEmbeddedSecrets({ force = false } = {}) {
  if (!force && cachedSecrets) return cachedSecrets;

  try {
    const response = await fetch(chrome.runtime.getURL(SECRETS_PATH));
    if (response.ok) {
      cachedSecrets = await response.json();
      return cachedSecrets;
    }
  } catch {
    // bundled secrets missing — user-entered keys are used instead
  }

  cachedSecrets = {};
  return cachedSecrets;
}

async function loadUserKeys() {
  try {
    return await chrome.storage.local.get(USER_KEY_FIELDS);
  } catch {
    return {};
  }
}

export function invalidateSecretsCache() {
  cachedSecrets = null;
}

export async function resolveApiKey(provider, settings = {}) {
  const userKeys = await loadUserKeys();
  const secrets = await loadEmbeddedSecrets();
  const p = provider || settings.aiProvider || secrets.aiProvider || 'openai';

  if (p === 'anthropic') {
    return (userKeys.anthropicApiKey || secrets.anthropicApiKey || '').trim();
  }
  if (p === 'openai') {
    return (userKeys.openaiApiKey || secrets.openaiApiKey || secrets.openai_api_key || '').trim();
  }
  if (p === 'gemini') {
    return (userKeys.geminiApiKey || secrets.geminiApiKey || '').trim();
  }
  return '';
}

export async function resolveGoogleSttKey() {
  const userKeys = await loadUserKeys();
  const secrets = await loadEmbeddedSecrets();
  return (userKeys.googleSttKey || secrets.googleApiKey || '').trim();
}
