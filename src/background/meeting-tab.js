/** Active meeting tab id for content-script overlays. */

let meetingTabId = null;

const MEET_URL_PATTERNS = ['https://meet.google.com/*', 'https://*.zoom.us/*', 'https://zoom.us/*'];

export function setMeetingTabId(tabId) {
  meetingTabId = tabId ?? null;
}

export function getMeetingTabId() {
  return meetingTabId;
}

function isMeetingUrl(url) {
  if (!url) return false;
  return url.includes('meet.google.com') || /\.zoom\.us/.test(url) || /:\/\/zoom\.us\//.test(url);
}

export async function resolveMeetingTabId(preferredTabId) {
  if (preferredTabId) {
    meetingTabId = preferredTabId;
    return preferredTabId;
  }
  if (meetingTabId) return meetingTabId;

  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (active?.id && isMeetingUrl(active.url)) {
    meetingTabId = active.id;
    return active.id;
  }

  const tabs = await chrome.tabs.query({ url: MEET_URL_PATTERNS });
  if (tabs[0]?.id) {
    meetingTabId = tabs[0].id;
    return tabs[0].id;
  }

  return null;
}
