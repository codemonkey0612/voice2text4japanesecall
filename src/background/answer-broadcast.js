/** Broadcast answer events to side panel and Meet overlay. */

import { resolveMeetingTabId } from './meeting-tab.js';

async function injectScripts(tabId, files) {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files });
  } catch {
    // scripts may already be registered on this tab
  }
}

async function ensureOverlayOnTab(tabId) {
  await injectScripts(tabId, ['src/content/answer-overlay.js']);

  let ping = null;
  try {
    ping = await chrome.tabs.sendMessage(tabId, { type: 'PING' });
  } catch {
    // content script not loaded yet
  }

  if (!ping?.hasOverlay) {
    await injectScripts(tabId, ['src/content/answer-overlay.js']);
    await new Promise((resolve) => setTimeout(resolve, 80));
  }

  if (!ping?.ok) {
    await injectScripts(tabId, ['src/content/content.js']);
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
}

export async function broadcastAnswer(message, preferredTabId) {
  chrome.runtime.sendMessage(message).catch(() => {});

  const tabId = await resolveMeetingTabId(preferredTabId);
  if (!tabId) return;

  await ensureOverlayOnTab(tabId);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await chrome.tabs.sendMessage(tabId, message);
      return;
    } catch (err) {
      if (attempt === 2) {
        console.warn('Voice2Text: overlay message failed', err?.message || err);
        return;
      }
      await ensureOverlayOnTab(tabId);
      await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)));
    }
  }
}
