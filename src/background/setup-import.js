/** Auto-import meeting profile + settings from bundled extension_import.json */

const BUNDLE_PATH = 'src/data/extension_import.json';

export async function autoImportSetupBundle({ force = false } = {}) {
  const existing = await chrome.storage.local.get(['setupImported', 'profileReference']);
  const hasProfile = Boolean((existing.profileReference || '').trim());
  if (!force && existing.setupImported && hasProfile) {
    return { ok: true, skipped: true };
  }

  let data;
  try {
    const response = await fetch(chrome.runtime.getURL(BUNDLE_PATH));
    if (!response.ok) {
      return { ok: false, error: 'Setup bundle not found. Reload the extension.' };
    }
    data = await response.json();
  } catch (err) {
    return { ok: false, error: err.message || 'Failed to load setup bundle' };
  }

  const localPayload = {
    useProfileReference: data.useProfileReference !== false,
    setupImported: true,
    setupImportedAt: Date.now(),
  };

  if (data.profileReference) {
    localPayload.profileReference = data.profileReference;
  }

  if (data.meetingBrief) {
    localPayload.meetingBrief = {
      title: data.meetingBrief.title || 'Meeting profile',
      content: data.meetingBrief.content || '',
      updatedAt: Date.now(),
    };
  }

  await chrome.storage.local.set(localPayload);

  if (data.syncSettings && typeof data.syncSettings === 'object') {
    const { anthropicApiKey, openaiApiKey, geminiApiKey, googleApiKey, ...safeSync } = data.syncSettings;
    await chrome.storage.sync.set(safeSync);
  }

  await chrome.storage.sync.remove(['anthropicApiKey', 'openaiApiKey', 'geminiApiKey', 'googleApiKey']);

  return { ok: true, imported: true };
}
