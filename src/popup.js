// Toolbar popup logic: controls default Ostendo card preferences, shortcut customization,
// YouTube Capture Mode triggers, and Outlier API status.

let settings = { ...OstendoThemes.DEFAULT_SETTINGS };
let recordingShortcut = false;
let activeTab = null;

function bg(msg) {
  return chrome.runtime.sendMessage(msg);
}

async function savePatch(patch) {
  const res = await bg({ type: 'saveSettings', patch });
  if (res?.ok && res.data) {
    settings = res.data;
    renderUI();
  }
}

function buildSwatches() {
  const wrap = document.getElementById('theme-swatches');
  wrap.innerHTML = '';
  for (const t of OstendoThemes.TILE_THEMES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swatch';
    btn.dataset.id = t.id;
    btn.title = t.name;
    btn.style.background = `linear-gradient(135deg, ${t.swatch[0]}, ${t.swatch[1]})`;
    btn.addEventListener('click', () => savePatch({ themeId: t.id }));
    wrap.appendChild(btn);
  }
}

function renderUI() {
  document.querySelectorAll('#variant-seg .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.val === settings.variant);
  });
  document.querySelectorAll('#meta-seg .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.val === settings.metaMode);
  });
  document.querySelectorAll('#theme-swatches .swatch').forEach((b) => {
    b.classList.toggle('active', b.dataset.id === settings.themeId);
  });
  document
    .getElementById('toggle-duration')
    .setAttribute('aria-checked', String(settings.showDuration !== false));
  document
    .getElementById('toggle-outlier')
    .setAttribute('aria-checked', String(settings.showOutlier !== false));
  document
    .getElementById('toggle-feed')
    .setAttribute('aria-checked', String(Boolean(settings.showFeedBadges)));

  const kbd = document.getElementById('shortcut-btn');
  kbd.classList.toggle('recording', recordingShortcut);
  kbd.textContent = recordingShortcut ? 'Press keys…' : settings.shortcut?.label || 'Ctrl+D';
}

function formatShortcutLabel(e) {
  const parts = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Meta');
  const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  parts.push(key);
  return parts.join('+');
}

async function sendToTab(msg) {
  if (!activeTab?.id) return;
  try {
    await chrome.tabs.sendMessage(activeTab.id, msg);
    window.close();
  } catch {
    const hint = document.getElementById('tab-hint');
    hint.hidden = false;
    hint.textContent = 'Reload this YouTube tab once after installing the extension.';
  }
}

async function init() {
  buildSwatches();

  const [settingsRes, hasKeyRes, tabs] = await Promise.all([
    bg({ type: 'getSettings' }),
    bg({ type: 'hasKey' }),
    chrome.tabs.query({ active: true, currentWindow: true }),
  ]);

  if (settingsRes?.ok && settingsRes.data) settings = settingsRes.data;
  activeTab = tabs?.[0] || null;

  const pill = document.getElementById('api-pill');
  if (hasKeyRes?.ok && hasKeyRes.data) {
    pill.textContent = 'API Ready';
    pill.className = 'pill pill-ok';
  } else {
    pill.textContent = 'Set API Key';
    pill.className = 'pill pill-warn';
  }

  const url = activeTab?.url || '';
  const isYouTube = /^https:\/\/www\.youtube\.com\//.test(url);
  const isWatch = /^https:\/\/www\.youtube\.com\/watch\?/.test(url);

  document.getElementById('btn-capture').disabled = !isYouTube;
  document.getElementById('watch-actions').hidden = !isWatch;
  document.getElementById('tab-hint').hidden = isYouTube;

  renderUI();

  // Bind controls
  document.querySelectorAll('#variant-seg .seg-btn').forEach((b) => {
    b.addEventListener('click', () => savePatch({ variant: b.dataset.val }));
  });
  document.querySelectorAll('#meta-seg .seg-btn').forEach((b) => {
    b.addEventListener('click', () => savePatch({ metaMode: b.dataset.val }));
  });
  document.getElementById('toggle-duration').addEventListener('click', () => {
    savePatch({ showDuration: !(settings.showDuration !== false) });
  });
  document.getElementById('toggle-outlier').addEventListener('click', () => {
    savePatch({ showOutlier: !(settings.showOutlier !== false) });
  });
  document.getElementById('toggle-feed').addEventListener('click', () => {
    savePatch({ showFeedBadges: !settings.showFeedBadges });
  });

  document.getElementById('btn-capture').addEventListener('click', () => {
    sendToTab({ type: 'toggleCaptureMode' });
  });
  document.getElementById('btn-watch-tile').addEventListener('click', () => {
    sendToTab({ type: 'captureWatchTile' });
  });
  document.getElementById('btn-watch-frame').addEventListener('click', () => {
    sendToTab({ type: 'captureWatchFrame' });
  });

  const openOptions = () => chrome.runtime.openOptionsPage();
  pill.addEventListener('click', openOptions);
  document.getElementById('btn-options').addEventListener('click', openOptions);

  // Shortcut recorder
  document.getElementById('shortcut-btn').addEventListener('click', () => {
    recordingShortcut = !recordingShortcut;
    renderUI();
  });
  document.getElementById('shortcut-reset').addEventListener('click', () => {
    recordingShortcut = false;
    savePatch({ shortcut: OstendoThemes.DEFAULT_SETTINGS.shortcut });
  });

  window.addEventListener('keydown', (e) => {
    if (!recordingShortcut) return;
    if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
    e.preventDefault();
    if (e.key === 'Escape') {
      recordingShortcut = false;
      renderUI();
      return;
    }
    if (!e.ctrlKey && !e.altKey && !e.metaKey) return;
    recordingShortcut = false;
    savePatch({
      shortcut: {
        ctrlKey: e.ctrlKey,
        altKey: e.altKey,
        shiftKey: e.shiftKey,
        metaKey: e.metaKey,
        key: e.key.toLowerCase(),
        label: formatShortcutLabel(e),
      },
    });
  });
}

init();
