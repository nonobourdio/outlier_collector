// Ostendo-style popup controller with live interactive Canvas Preview Tile,
// Shape/Theme/Highlight controls, 5 accent color dots, Dismiss toggle, and S/M/L resolution.

let settings = { ...OstendoThemes.DEFAULT_SETTINGS };
let recordingShortcut = false;
let activeTab = null;
let sampleThumbDataUrl = null;

function bg(msg) {
  return chrome.runtime.sendMessage(msg);
}

function normalizeSettings(raw) {
  const merged = {
    ...OstendoThemes.DEFAULT_SETTINGS,
    ...(raw || {}),
    shortcut: {
      ...OstendoThemes.DEFAULT_SETTINGS.shortcut,
      ...(raw?.shortcut || {}),
    },
  };
  const t = OstendoThemes.getTileTheme(merged.themeId);
  merged.themeBase = merged.themeBase || t.base;
  merged.themeAccent = merged.themeAccent || t.accent;
  merged.themeId = OstendoThemes.resolveThemeId(merged.themeBase, merged.themeAccent);
  return merged;
}

// Generates a crisp offline sample thumbnail for the live popup Preview Tile
function createSampleThumb() {
  if (sampleThumbDataUrl) return sampleThumbDataUrl;
  const c = document.createElement('canvas');
  c.width = 480;
  c.height = 270;
  const ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, 480, 270);
  g.addColorStop(0, '#0f766e');
  g.addColorStop(0.55, '#1d4ed8');
  g.addColorStop(1, '#7c3aed');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 480, 270);

  // Subtle decorative glow orbs
  const orb = ctx.createRadialGradient(350, 95, 10, 350, 95, 160);
  orb.addColorStop(0, 'rgba(250, 204, 21, 0.55)');
  orb.addColorStop(1, 'rgba(250, 204, 21, 0)');
  ctx.fillStyle = orb;
  ctx.fillRect(0, 0, 480, 270);

  // Bold YouTube-thumbnail-style sample typography
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 42px Roboto, Arial, sans-serif';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
  ctx.shadowBlur = 12;
  ctx.fillText('100 DAYS', 34, 110);
  ctx.fillStyle = '#fde047';
  ctx.fillText('OUTLIER', 34, 162);

  sampleThumbDataUrl = c.toDataURL('image/png');
  return sampleThumbDataUrl;
}

async function savePatch(patch) {
  const next = normalizeSettings({
    ...settings,
    ...patch,
    shortcut: patch.shortcut ? { ...settings.shortcut, ...patch.shortcut } : settings.shortcut,
  });
  const res = await bg({
    type: 'saveSettings',
    patch: {
      ...patch,
      themeBase: next.themeBase,
      themeAccent: next.themeAccent,
      themeId: next.themeId,
    },
  });
  settings = res?.ok && res.data ? normalizeSettings(res.data) : next;
  renderUI();
}

function buildAccentDots() {
  const wrap = document.getElementById('accent-dots');
  wrap.innerHTML = '';
  for (const opt of OstendoThemes.ACCENT_OPTIONS) {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'accent-dot';
    dot.dataset.accent = opt.id;
    dot.addEventListener('click', () => savePatch({ themeAccent: opt.id }));
    wrap.appendChild(dot);
  }
}

function renderPreviewTile() {
  const canvas = document.getElementById('preview-canvas');
  const sampleVideo = {
    title: 'How This One Video Outperformed the Entire Channel',
    channelName: 'Creator Studio',
    verified: true,
    durationText: '12:34',
    viewsText: '842K views',
    ageText: '3 weeks ago',
    thumbnailDataUrl: createSampleThumb(),
    outlier: {
      status: 'ready',
      score: 4.2,
      median: 200000,
      format: 'long',
      sample: 30,
    },
  };
  OstendoRenderer.renderTileCard(canvas, sampleVideo, {
    scale: 1.4,
    variant: settings.variant === 'slim' ? 'slim' : 'full',
    themeId: settings.themeId,
    showDuration: settings.showDuration !== false,
    metaMode: settings.metaMode || 'views',
    showOutlier: settings.showOutlier !== false,
    outlierStyle: settings.outlierStyle || 'compact',
  });
}

function renderUI() {
  const tileShape = settings.variant === 'slim' ? 'slim' : 'full';
  document.querySelectorAll('#variant-seg .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.val === tileShape);
  });
  document.querySelectorAll('#base-seg .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.val === settings.themeBase);
  });
  const hl = settings.metaMode === 'age' ? 'age' : 'views';
  document.querySelectorAll('#meta-seg .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.val === hl);
  });

  document.querySelectorAll('#accent-dots .accent-dot').forEach((dot) => {
    const opt = OstendoThemes.ACCENT_OPTIONS.find((x) => x.id === dot.dataset.accent);
    if (!opt) return;
    dot.style.background = settings.themeBase === 'light' ? opt.dotLight : opt.dotDark;
    dot.title = `${settings.themeBase === 'light' ? 'Light' : 'Dark'} – ${
      settings.themeBase === 'light' ? opt.nameLight : opt.nameDark
    }`;
    dot.classList.toggle('active', settings.themeAccent === opt.id);
  });

  const durBtn = document.getElementById('toggle-duration');
  durBtn.classList.toggle('off', settings.showDuration === false);

  const outlierVal = !settings.showOutlier
    ? 'off'
    : settings.outlierStyle === 'detailed'
    ? 'detailed'
    : 'compact';
  document.querySelectorAll('#outlier-seg .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.val === outlierVal);
  });

  document.querySelectorAll('#res-seg .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.val === (settings.exportResolution || 'M'));
  });

  document
    .getElementById('toggle-dismiss')
    .setAttribute('aria-checked', String(Boolean(settings.dismissAfterExport)));
  document
    .getElementById('toggle-feed')
    .setAttribute('aria-checked', String(Boolean(settings.showFeedBadges)));

  const kbd = document.getElementById('shortcut-btn');
  kbd.classList.toggle('recording', recordingShortcut);
  kbd.textContent = recordingShortcut ? 'Press keys…' : settings.shortcut?.label || 'Ctrl+D';

  renderPreviewTile();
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
    hint.textContent = 'Reload this YouTube tab once after installing or updating.';
  }
}

async function init() {
  buildAccentDots();

  const [settingsRes, hasKeyRes, tabs] = await Promise.all([
    bg({ type: 'getSettings' }),
    bg({ type: 'hasKey' }),
    chrome.tabs.query({ active: true, currentWindow: true }),
  ]);

  if (settingsRes?.ok && settingsRes.data) settings = normalizeSettings(settingsRes.data);
  activeTab = tabs?.[0] || null;

  const pill = document.getElementById('api-pill');
  if (hasKeyRes?.ok && hasKeyRes.data) {
    pill.textContent = 'API Ready';
    pill.className = 'pill pill-ok';
  } else {
    pill.textContent = 'API Key';
    pill.className = 'pill pill-warn';
  }

  const url = activeTab?.url || '';
  const isYouTube = /^https:\/\/www\.youtube\.com\//.test(url);
  const isWatch = /^https:\/\/www\.youtube\.com\/watch\?/.test(url);

  document.getElementById('btn-capture').disabled = !isYouTube;
  document.getElementById('watch-actions').hidden = !isWatch;
  document.getElementById('tab-hint').hidden = isYouTube;

  renderUI();

  document.querySelectorAll('#variant-seg .seg-btn').forEach((b) => {
    b.addEventListener('click', () => savePatch({ variant: b.dataset.val }));
  });
  document.querySelectorAll('#base-seg .seg-btn').forEach((b) => {
    b.addEventListener('click', () => savePatch({ themeBase: b.dataset.val }));
  });
  document.querySelectorAll('#meta-seg .seg-btn').forEach((b) => {
    b.addEventListener('click', () => savePatch({ metaMode: b.dataset.val }));
  });
  document.getElementById('toggle-duration').addEventListener('click', () => {
    savePatch({ showDuration: !(settings.showDuration !== false) });
  });
  document.querySelectorAll('#outlier-seg .seg-btn').forEach((b) => {
    b.addEventListener('click', () => {
      if (b.dataset.val === 'off') {
        savePatch({ showOutlier: false });
      } else {
        savePatch({ showOutlier: true, outlierStyle: b.dataset.val });
      }
    });
  });
  document.querySelectorAll('#res-seg .seg-btn').forEach((b) => {
    b.addEventListener('click', () => savePatch({ exportResolution: b.dataset.val }));
  });
  document.getElementById('toggle-dismiss').addEventListener('click', () => {
    savePatch({ dismissAfterExport: !settings.dismissAfterExport });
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
