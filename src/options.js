const keyInput = document.getElementById('api-key');
const statusEl = document.getElementById('status');
document.getElementById('version').textContent = `Version ${chrome.runtime.getManifest().version}.`;

function setStatus(text, cls = '') {
  statusEl.textContent = text;
  statusEl.className = `status ${cls}`.trim();
}

chrome.storage.sync.get('apiKey').then(({ apiKey }) => {
  if (apiKey) keyInput.value = apiKey;
});

document.getElementById('btn-save').addEventListener('click', async () => {
  const key = keyInput.value.trim();
  if (!key) {
    await chrome.storage.sync.remove('apiKey');
    return setStatus('API key removed.');
  }
  setStatus('Testing key…');
  const res = await chrome.runtime.sendMessage({ type: 'testKey', key });
  if (!res?.ok) {
    return setStatus(`Key test failed: ${res?.error || 'Unknown error'}`, 'err');
  }
  await chrome.storage.sync.set({ apiKey: key });
  setStatus('Saved & verified! Outlier scores are now active on your cards.', 'ok');
});

document.getElementById('btn-clear').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'clearCache' });
  setStatus('Cached scores and baselines cleared.', 'ok');
});
