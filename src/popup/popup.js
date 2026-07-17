const statusDot = document.getElementById('status-dot');
const statusText = document.getElementById('status-text');
const btnToggle = document.getElementById('btn-toggle-panel');
const btnOptions = document.getElementById('btn-options');
const errorNote = document.getElementById('error-note');

function showError(message) {
  if (!errorNote) return;
  errorNote.textContent = message;
  errorNote.hidden = false;
}

async function openSidePanelFromPopup() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!chrome.sidePanel?.open) return false;

  await chrome.sidePanel.setOptions({
    path: 'src/sidepanel/sidepanel.html',
    enabled: true,
  });
  if (tab?.windowId != null) {
    await chrome.sidePanel.open({ windowId: tab.windowId });
  } else {
    await chrome.sidePanel.open({});
  }
  window.close();
  return true;
}

async function init() {
  try {
    if (await openSidePanelFromPopup()) return;
  } catch (err) {
    console.error('Voice2Text auto-open side panel:', err);
  }

  statusDot.classList.remove('active');
  statusText.textContent = 'Side panel unavailable — click below to retry';
  btnToggle.disabled = false;
  btnToggle.textContent = 'Open Voice2Text';
}

btnToggle.addEventListener('click', async () => {
  try {
    if (await openSidePanelFromPopup()) return;
  } catch (err) {
    console.error('Voice2Text side panel:', err);
  }
  showError('Could not open side panel. Update Chrome to the latest version and reload the extension.');
});

btnOptions.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

init();
