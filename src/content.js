// YouTube content script:
// 1. Ostendo-style capture button in YouTube masthead + customizable shortcut (default Ctrl+D).
// 2. Capture Mode spotlight for YouTube Video Tiles, Comments (+1 reply), and Video Frame Screenshots.
// 3. Shadow-DOM Card Editor Modal with 10 themes, Full/Slim/Raw variants, drawing tools,
//    and live Outlier Tracker indicator baked onto the final exported PNG.
// 4. Optional inline Outlier Tracker feed badges when enabled in settings.

(() => {
  if (window.__OUTLIER_COLLECTOR_LOADED__) return;
  window.__OUTLIER_COLLECTOR_LOADED__ = true;

  const ID_RE = /^[\w-]{11}$/;
  const CARD_SEL =
    'yt-lockup-view-model, ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ' +
    'ytd-grid-video-renderer, ytd-playlist-video-renderer, ytd-reel-item-renderer, ytm-shorts-lockup-view-model';
  const COMMENT_SEL = 'ytd-comment-thread-renderer';
  const PLAYER_SEL = '#movie_player, ytd-player #container';
  const VIDEO_LINK = 'a[href*="/watch?"], a[href*="/shorts/"]';
  const TITLE_LINK = '#video-title, #video-title-link, h3 a, a:has(> h3)';
  const AGE_RE = /\b(ago|streamed|premiered|scheduled|just now)\b/i;
  const VIEWS_RE = /\b(views?|watching)\b|▷/i;

  let settings = { ...OstendoThemes.DEFAULT_SETTINGS };
  let captureActive = false;
  let hoveredTarget = null; // { kind: 'video' | 'comment' | 'player', el }
  let modalOpen = false;
  let backdropEl = null;
  let hoverRingEl = null;
  let hoverLabelEl = null;
  let barHostEl = null;
  let modalHostEl = null;

  // Shared outlier score cache across feed badges and captured cards
  const scoreCache = new Map();

  // ---------- Messaging Helper ----------

  function bg(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) {
            resolve({ ok: false, error: chrome.runtime.lastError.message });
          } else {
            resolve(res || { ok: false, error: 'No response' });
          }
        });
      } catch (e) {
        resolve({ ok: false, error: String(e?.message || e) });
      }
    });
  }

  async function loadSettings() {
    const res = await bg({ type: 'getSettings' });
    if (res?.ok && res.data) {
      settings = res.data;
      updateMastheadTooltip();
      syncFeedBadgesState();
    }
  }

  function updateSettingsPatch(patch) {
    settings = {
      ...settings,
      ...patch,
      shortcut: patch.shortcut ? { ...settings.shortcut, ...patch.shortcut } : settings.shortcut,
    };
    bg({ type: 'saveSettings', patch });
  }

  // ---------- Utility Helpers ----------

  function videoIdFromHref(href) {
    try {
      const u = new URL(href, location.origin);
      if (u.origin !== location.origin) return null;
      let id;
      if (u.pathname === '/watch') id = u.searchParams.get('v');
      else if (u.pathname.startsWith('/shorts/')) id = u.pathname.split('/')[2];
      return ID_RE.test(id || '') ? id : null;
    } catch {
      return null;
    }
  }

  function cleanText(el) {
    return (el?.textContent || '').replace(/\s+/g, ' ').trim();
  }

  function firstImgSrc(root, selectors) {
    for (const sel of selectors) {
      const img = root?.querySelector(sel);
      const src = img?.currentSrc || img?.getAttribute('src') || img?.dataset?.thumb;
      if (src && !src.startsWith('data:image/gif')) return src;
    }
    return '';
  }

  function channelHeaderInfo() {
    const name =
      cleanText(document.querySelector('yt-page-header-view-model h1')) ||
      cleanText(document.querySelector('#channel-header #channel-name #text')) ||
      cleanText(document.querySelector('ytd-c4-tabbed-header-renderer #channel-name #text'));
    const avatar = firstImgSrc(document, [
      'yt-page-header-view-model yt-avatar-shape img',
      'yt-decorated-avatar-view-model img',
      '#channel-header #avatar img',
    ]);
    return { name, avatar };
  }

  // ---------- YouTube DOM Extractors ----------

  function extractVideoCard(card) {
    const links = [...card.querySelectorAll(VIDEO_LINK)];
    let videoId = null;
    for (const a of links) {
      const id = videoIdFromHref(a.getAttribute('href'));
      if (id) {
        videoId = id;
        break;
      }
    }

    const titleEl =
      card.querySelector('#video-title') ||
      card.querySelector('#video-title-link') ||
      card.querySelector('.yt-lockup-metadata-view-model-wiz__title') ||
      card.querySelector('h3 a') ||
      card.querySelector('h3');
    const title =
      titleEl?.getAttribute('title') ||
      cleanText(titleEl) ||
      links.find((a) => a.getAttribute('title'))?.getAttribute('title') ||
      'Untitled Video';

    let channelName =
      cleanText(card.querySelector('ytd-channel-name #text')) ||
      cleanText(card.querySelector('ytd-channel-name a')) ||
      cleanText(card.querySelector('#channel-name #text')) ||
      cleanText(card.querySelector('.yt-content-metadata-view-model-wiz__metadata-row a')) ||
      cleanText(
        card.querySelector('.yt-content-metadata-view-model-wiz__metadata-row:first-child')
      );

    let avatarUrl = firstImgSrc(card, [
      '#avatar img',
      'yt-avatar-shape img',
      'yt-decorated-avatar-view-model img',
      'a#avatar-link img',
      '#channel-thumbnail img',
    ]);

    if (!channelName || !avatarUrl) {
      const ch = channelHeaderInfo();
      if (!channelName) channelName = ch.name;
      if (!avatarUrl) avatarUrl = ch.avatar;
    }

    const durationText =
      cleanText(card.querySelector('ytd-thumbnail-overlay-time-status-renderer #text')) ||
      cleanText(card.querySelector('badge-shape .badge-shape-wiz__text')) ||
      cleanText(card.querySelector('.yt-badge-shape__text')) ||
      cleanText(card.querySelector('.badge-style-type-simple'));

    // Parse views & relative age from metadata spans
    let viewsText = '';
    let ageText = '';
    const metaNodes = card.querySelectorAll(
      '#metadata-line span, .yt-content-metadata-view-model-wiz__metadata-text, .inline-metadata-item'
    );
    for (const node of metaNodes) {
      const t = cleanText(node);
      if (!t || t.length > 48) continue;
      if (!viewsText && VIEWS_RE.test(t)) viewsText = t;
      else if (!ageText && AGE_RE.test(t)) ageText = t;
    }

    // Fallback scan for views/age if YouTube changed class names
    if (!viewsText || !ageText) {
      const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const p = n.parentElement;
        if (!p || p.closest('#video-title, h3, [class^="yto-"]')) continue;
        const t = n.textContent.trim();
        if (!t || t.length > 44) continue;
        if (!viewsText && VIEWS_RE.test(t)) viewsText = t;
        else if (!ageText && AGE_RE.test(t)) ageText = t;
      }
    }

    const thumbnailUrl = firstImgSrc(card, [
      'ytd-thumbnail img',
      'yt-thumbnail-view-model img',
      'a[href*="/watch"] img',
      'a[href*="/shorts"] img',
      'img[src*="ytimg.com"]',
    ]);

    return {
      videoId,
      title,
      channelName,
      avatarUrl,
      thumbnailUrl,
      durationText: /^\d+:\d+/.test(durationText) ? durationText : '',
      viewsText,
      ageText,
    };
  }

  function extractWatchPageVideo() {
    const videoId = videoIdFromHref(location.href);
    const meta = document.querySelector('ytd-watch-metadata') || document;
    const title =
      cleanText(meta.querySelector('#title h1 yt-formatted-string')) ||
      cleanText(meta.querySelector('#title h1')) ||
      document.title.replace(/\s*-\s*YouTube$/, '').trim();
    const channelName =
      cleanText(meta.querySelector('#owner ytd-channel-name #text')) ||
      cleanText(meta.querySelector('ytd-channel-name #text'));
    const avatarUrl = firstImgSrc(meta, [
      '#owner #avatar img',
      'ytd-video-owner-renderer img',
    ]);

    let viewsText = '';
    let ageText = '';
    const infoSpans = meta.querySelectorAll('#info span, #info-strings yt-formatted-string');
    for (const s of infoSpans) {
      const t = cleanText(s);
      if (!t || t.length > 48) continue;
      if (!viewsText && VIEWS_RE.test(t)) viewsText = t;
      else if (!ageText && (AGE_RE.test(t) || /\b(20\d\d|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.test(t))) {
        ageText = t;
      }
    }

    let durationText = cleanText(document.querySelector('.ytp-time-duration'));
    if (!durationText) {
      const vid = document.querySelector('video.html5-main-video');
      if (vid && Number.isFinite(vid.duration) && vid.duration > 0) {
        durationText = OutlierMath.formatDuration(vid.duration);
      }
    }

    return {
      videoId,
      title,
      channelName,
      avatarUrl,
      thumbnailUrl: videoId ? `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg` : '',
      durationText,
      viewsText,
      ageText,
    };
  }

  function extractSingleComment(el) {
    if (!el) return null;
    const author =
      cleanText(el.querySelector('#author-text')) ||
      cleanText(el.querySelector('a#author-text span')) ||
      cleanText(el.querySelector('#header-author a'));
    const authorAvatarUrl = firstImgSrc(el, [
      '#author-thumbnail img',
      '#author-thumbnail-button img',
      'yt-img-shadow img',
    ]);
    const publishedText =
      cleanText(el.querySelector('#published-time-text a')) ||
      cleanText(el.querySelector('.published-time-text a')) ||
      cleanText(el.querySelector('#published-time-text'));
    const textEl = el.querySelector('#content-text');
    const text = (textEl?.innerText || textEl?.textContent || '').trim();
    const likes = cleanText(el.querySelector('#vote-count-middle'));
    if (!author && !text) return null;
    return { author, authorAvatarUrl, publishedText, text, likes };
  }

  function extractCommentThread(threadEl) {
    const mainEl =
      threadEl.querySelector(':scope > ytd-comment-view-model#comment') ||
      threadEl.querySelector(':scope > ytd-comment-renderer#comment') ||
      threadEl.querySelector('ytd-comment-view-model, ytd-comment-renderer');
    const main = extractSingleComment(mainEl);
    if (!main) return null;

    const replyEl = threadEl.querySelector(
      '#replies ytd-comment-view-model, #replies ytd-comment-renderer'
    );
    const reply = extractSingleComment(replyEl);

    return {
      ...main,
      reply: reply || null,
      video: extractWatchPageVideo(),
    };
  }

  function captureVideoFrame() {
    const video = document.querySelector('video.html5-main-video');
    if (!video || !video.videoWidth || !video.videoHeight) return null;
    try {
      const maxW = 1920;
      const scale = Math.min(1, maxW / video.videoWidth);
      const w = Math.round(video.videoWidth * scale);
      const h = Math.round(video.videoHeight * scale);
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      const ctx = c.getContext('2d');
      ctx.drawImage(video, 0, 0, w, h);
      return {
        frameDataUrl: c.toDataURL('image/png'),
        width: w,
        height: h,
        videoId: videoIdFromHref(location.href),
        timestamp: OutlierMath.formatDuration(video.currentTime),
      };
    } catch {
      return null;
    }
  }

  // ---------- Masthead Button ----------

  function shortcutLabel() {
    return settings?.shortcut?.label || 'Ctrl+D';
  }

  function updateMastheadTooltip() {
    const btn = document.getElementById('oc-masthead-btn');
    if (btn) {
      btn.title = `Outlier Collector – Capture YouTube Card (${shortcutLabel()})`;
    }
  }

  function ensureMastheadButton() {
    if (document.getElementById('oc-masthead-btn')) return;
    const container =
      document.querySelector('ytd-masthead #end #buttons') ||
      document.querySelector('#masthead #buttons');
    if (!container) return;

    const btn = document.createElement('button');
    btn.id = 'oc-masthead-btn';
    btn.type = 'button';
    btn.title = `Outlier Collector – Capture YouTube Card (${shortcutLabel()})`;
    btn.setAttribute('aria-label', 'Capture YouTube card with Outlier Collector');
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M2.2 12s3.7-6.5 9.8-6.5S21.8 12 21.8 12s-3.7 6.5-9.8 6.5S2.2 12 2.2 12Z"/>
        <circle cx="12" cy="12" r="3.2" fill="#1e9e5a" stroke="currentColor" stroke-width="1.6"/>
        <circle cx="19.2" cy="5.2" r="2.2" fill="#d62d4a" stroke="none"/>
      </svg>
    `;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleCaptureMode();
    });
    container.prepend(btn);
  }

  // ---------- Capture Mode Overlay ----------

  function enterCaptureMode() {
    if (modalOpen) closeModal();
    if (captureActive) return;
    captureActive = true;
    hoveredTarget = null;
    document.documentElement.classList.add('oc-capture-active');
    document.getElementById('oc-masthead-btn')?.classList.add('oc-active');

    backdropEl = document.createElement('div');
    backdropEl.id = 'oc-capture-backdrop';
    document.body.appendChild(backdropEl);

    hoverRingEl = document.createElement('div');
    hoverRingEl.id = 'oc-hover-ring';
    hoverLabelEl = document.createElement('div');
    hoverLabelEl.id = 'oc-hover-label';
    hoverRingEl.appendChild(hoverLabelEl);
    document.body.appendChild(hoverRingEl);

    mountCaptureBar();
    document.addEventListener('mousemove', onCaptureMouseMove, true);
    document.addEventListener('click', onCaptureClick, true);
    document.addEventListener('scroll', onCaptureScroll, true);
  }

  function exitCaptureMode() {
    if (!captureActive) return;
    captureActive = false;
    hoveredTarget = null;
    document.documentElement.classList.remove('oc-capture-active');
    document.getElementById('oc-masthead-btn')?.classList.remove('oc-active');

    backdropEl?.remove();
    backdropEl = null;
    hoverRingEl?.remove();
    hoverRingEl = null;
    hoverLabelEl = null;
    barHostEl?.remove();
    barHostEl = null;

    document.removeEventListener('mousemove', onCaptureMouseMove, true);
    document.removeEventListener('click', onCaptureClick, true);
    document.removeEventListener('scroll', onCaptureScroll, true);
  }

  function toggleCaptureMode() {
    if (captureActive) exitCaptureMode();
    else enterCaptureMode();
  }

  function mountCaptureBar() {
    barHostEl?.remove();
    barHostEl = document.createElement('div');
    barHostEl.id = 'oc-capture-bar-host';
    barHostEl.style.cssText = 'position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:2147483646;';
    const shadow = barHostEl.attachShadow({ mode: 'open' });
    const isWatch = location.pathname === '/watch' && !!videoIdFromHref(location.href);

    shadow.innerHTML = `
      <style>
        .bar {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 9px 14px;
          border-radius: 999px;
          background: rgba(16, 19, 27, 0.94);
          border: 1px solid rgba(255, 255, 255, 0.14);
          box-shadow: 0 14px 40px rgba(0, 0, 0, 0.55);
          color: #f8fafc;
          font: 600 13px/1.2 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          backdrop-filter: blur(12px);
          cursor: default;
        }
        .dot {
          width: 9px;
          height: 9px;
          border-radius: 50%;
          background: #22c55e;
          box-shadow: 0 0 0 3px rgba(34, 197, 94, 0.28);
          flex-shrink: 0;
        }
        .hint { color: #cbd5e1; font-weight: 500; white-space: nowrap; }
        .btn {
          border: 1px solid rgba(255, 255, 255, 0.14);
          background: rgba(255, 255, 255, 0.08);
          color: #ffffff;
          padding: 6px 11px;
          border-radius: 999px;
          font: 600 12px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          cursor: pointer;
          transition: background 0.14s ease, transform 0.12s ease;
          white-space: nowrap;
        }
        .btn:hover { background: rgba(255, 255, 255, 0.16); }
        .btn-accent {
          background: #1e9e5a;
          border-color: rgba(130, 238, 178, 0.38);
        }
        .btn-accent:hover { background: #19874c; }
        .btn-close {
          background: transparent;
          border-color: transparent;
          color: #94a3b8;
          padding: 5px 8px;
        }
        .btn-close:hover { color: #ffffff; background: rgba(255,255,255,0.08); }
      </style>
      <div class="bar">
        <span class="dot"></span>
        <span class="hint">Click a video card${isWatch ? ', comment, or player' : ''} to capture</span>
        ${
          isWatch
            ? `<button class="btn btn-accent" id="oc-bar-tile">Current Video Tile</button>
               <button class="btn" id="oc-bar-frame">Video Frame</button>`
            : ''
        }
        <button class="btn btn-close" id="oc-bar-exit" title="Exit (Esc)">Esc ✕</button>
      </div>
    `;

    shadow.getElementById('oc-bar-exit')?.addEventListener('click', (e) => {
      e.stopPropagation();
      exitCaptureMode();
    });
    shadow.getElementById('oc-bar-tile')?.addEventListener('click', (e) => {
      e.stopPropagation();
      exitCaptureMode();
      openTileEditor(extractWatchPageVideo());
    });
    shadow.getElementById('oc-bar-frame')?.addEventListener('click', (e) => {
      e.stopPropagation();
      exitCaptureMode();
      const frame = captureVideoFrame();
      if (frame) openScreenshotEditor(frame);
    });

    document.body.appendChild(barHostEl);
  }

  function findCapturableTarget(node) {
    if (!(node instanceof Element)) return null;
    if (node.closest('#oc-capture-bar-host, #oc-modal-host, #oc-masthead-btn')) return null;

    const comment = node.closest(COMMENT_SEL);
    if (comment) return { kind: 'comment', el: comment, label: 'Capture Comment Card' };

    const card = node.closest(CARD_SEL);
    if (card && card.querySelector(VIDEO_LINK)) {
      return { kind: 'video', el: card, label: 'Capture Video Tile + Outlier' };
    }

    if (location.pathname === '/watch') {
      const player = node.closest(PLAYER_SEL);
      if (player && document.querySelector('video.html5-main-video')) {
        return { kind: 'player', el: player, label: 'Capture Video Frame' };
      }
    }
    return null;
  }

  function positionHoverRing(target) {
    if (!hoverRingEl || !target?.el?.isConnected) {
      hoverRingEl?.classList.remove('oc-visible');
      return;
    }
    const rect = target.el.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) {
      hoverRingEl.classList.remove('oc-visible');
      return;
    }
    const pad = 6;
    hoverRingEl.style.top = `${Math.max(4, rect.top - pad)}px`;
    hoverRingEl.style.left = `${Math.max(4, rect.left - pad)}px`;
    hoverRingEl.style.width = `${rect.width + pad * 2}px`;
    hoverRingEl.style.height = `${rect.height + pad * 2}px`;
    hoverLabelEl.textContent = target.label;
    hoverRingEl.classList.add('oc-visible');
  }

  function onCaptureMouseMove(e) {
    if (!captureActive) return;
    const target = findCapturableTarget(e.target);
    hoveredTarget = target;
    positionHoverRing(target);
  }

  function onCaptureScroll() {
    if (captureActive && hoveredTarget) positionHoverRing(hoveredTarget);
  }

  function onCaptureClick(e) {
    if (!captureActive) return;
    if (e.target instanceof Element && e.target.closest('#oc-capture-bar-host, #oc-masthead-btn')) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();

    const target = findCapturableTarget(e.target) || hoveredTarget;
    if (!target) {
      exitCaptureMode();
      return;
    }
    exitCaptureMode();

    if (target.kind === 'video') {
      openTileEditor(extractVideoCard(target.el));
    } else if (target.kind === 'comment') {
      const commentData = extractCommentThread(target.el);
      if (commentData) openCommentEditor(commentData);
    } else if (target.kind === 'player') {
      const frame = captureVideoFrame();
      if (frame) openScreenshotEditor(frame);
    }
  }

  // ---------- Card Editor Modal (Shadow DOM) ----------

  function closeModal() {
    modalOpen = false;
    modalHostEl?.remove();
    modalHostEl = null;
  }

  function createModalShell(titleText) {
    closeModal();
    modalOpen = true;
    modalHostEl = document.createElement('div');
    modalHostEl.id = 'oc-modal-host';
    modalHostEl.style.cssText = 'position:fixed;inset:0;z-index:2147483647;';
    const shadow = modalHostEl.attachShadow({ mode: 'open' });

    shadow.innerHTML = `
      <style>
        *, *::before, *::after { box-sizing: border-box; }
        .overlay {
          position: fixed;
          inset: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 24px;
          background: rgba(6, 8, 14, 0.78);
          backdrop-filter: blur(10px);
          font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          color: #f8fafc;
        }
        .dialog {
          width: min(1060px, 96vw);
          max-height: 92vh;
          display: flex;
          flex-direction: column;
          background: #10131c;
          border: 1px solid rgba(255, 255, 255, 0.12);
          border-radius: 22px;
          box-shadow: 0 28px 80px rgba(0, 0, 0, 0.65);
          overflow: hidden;
        }
        .header {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 14px 20px;
          border-bottom: 1px solid rgba(255, 255, 255, 0.08);
          background: rgba(255, 255, 255, 0.02);
        }
        .title-group {
          display: flex;
          align-items: center;
          gap: 10px;
          min-width: 0;
        }
        .brand-dot {
          width: 10px;
          height: 10px;
          border-radius: 50%;
          background: linear-gradient(135deg, #22c55e, #d62d4a);
          flex-shrink: 0;
        }
        .title {
          font-size: 15px;
          font-weight: 700;
          letter-spacing: -0.01em;
          white-space: nowrap;
        }
        .status-chip {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 5px 10px;
          border-radius: 999px;
          font-size: 12px;
          font-weight: 600;
          background: rgba(255, 255, 255, 0.07);
          color: #cbd5e1;
          border: 1px solid rgba(255, 255, 255, 0.10);
          max-width: 360px;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .status-chip.clickable {
          cursor: pointer;
          color: #fde68a;
          border-color: rgba(251, 191, 36, 0.35);
          background: rgba(251, 191, 36, 0.12);
        }
        .status-chip.clickable:hover {
          background: rgba(251, 191, 36, 0.2);
        }
        .actions {
          display: flex;
          align-items: center;
          gap: 8px;
          flex-shrink: 0;
        }
        .btn {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          gap: 7px;
          padding: 8px 14px;
          border-radius: 10px;
          border: 1px solid rgba(255, 255, 255, 0.12);
          background: rgba(255, 255, 255, 0.07);
          color: #f8fafc;
          font: 600 13px/1 inherit;
          cursor: pointer;
          transition: background 0.15s ease, transform 0.1s ease, border-color 0.15s ease;
        }
        .btn:hover { background: rgba(255, 255, 255, 0.14); }
        .btn:active { transform: translateY(1px); }
        .btn-primary {
          background: #1e9e5a;
          border-color: rgba(130, 238, 178, 0.4);
          color: #ffffff;
        }
        .btn-primary:hover { background: #19874c; }
        .btn-icon {
          padding: 8px 10px;
          color: #94a3b8;
          background: transparent;
          border-color: transparent;
        }
        .btn-icon:hover { color: #ffffff; background: rgba(255, 255, 255, 0.08); }
        .body {
          display: grid;
          grid-template-columns: 1fr 290px;
          min-height: 0;
          flex: 1;
        }
        @media (max-width: 820px) {
          .body { grid-template-columns: 1fr; overflow-y: auto; }
        }
        .stage {
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 26px;
          background:
            radial-gradient(circle at 20% 20%, rgba(30, 158, 90, 0.08), transparent 48%),
            radial-gradient(circle at 80% 80%, rgba(214, 45, 74, 0.07), transparent 48%),
            #0b0d14;
          overflow: auto;
          position: relative;
        }
        canvas.preview {
          max-width: 100%;
          max-height: 70vh;
          width: auto;
          height: auto;
          border-radius: 14px;
          box-shadow: 0 20px 60px rgba(0, 0, 0, 0.55);
          display: block;
        }
        canvas.preview.drawable {
          cursor: crosshair;
          touch-action: none;
        }
        .controls {
          padding: 18px 18px 22px;
          border-left: 1px solid rgba(255, 255, 255, 0.08);
          background: #121621;
          overflow-y: auto;
          display: flex;
          flex-direction: column;
          gap: 18px;
        }
        .section-label {
          font-size: 11px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: 0.07em;
          color: #94a3b8;
          margin-bottom: 8px;
        }
        .segmented {
          display: grid;
          grid-auto-flow: column;
          grid-auto-columns: 1fr;
          gap: 4px;
          padding: 4px;
          border-radius: 10px;
          background: rgba(255, 255, 255, 0.05);
          border: 1px solid rgba(255, 255, 255, 0.07);
        }
        .seg-btn {
          border: 0;
          background: transparent;
          color: #94a3b8;
          padding: 7px 8px;
          border-radius: 7px;
          font: 600 12.5px/1 inherit;
          cursor: pointer;
          transition: background 0.14s ease, color 0.14s ease;
        }
        .seg-btn:hover { color: #f1f5f9; }
        .seg-btn.active {
          background: rgba(255, 255, 255, 0.14);
          color: #ffffff;
          box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
        }
        .swatches {
          display: grid;
          grid-template-columns: repeat(5, 1fr);
          gap: 9px;
        }
        .swatch {
          height: 36px;
          border-radius: 10px;
          border: 2px solid transparent;
          cursor: pointer;
          position: relative;
          transition: transform 0.12s ease, border-color 0.12s ease;
        }
        .swatch:hover { transform: scale(1.06); }
        .swatch.active {
          border-color: #ffffff;
          box-shadow: 0 0 0 2px rgba(34, 197, 94, 0.55);
        }
        .toggle-row {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 8px 0;
        }
        .toggle-label {
          font-size: 13px;
          font-weight: 600;
          color: #e2e8f0;
        }
        .toggle-sub {
          font-size: 11.5px;
          color: #94a3b8;
          margin-top: 2px;
        }
        .switch {
          position: relative;
          width: 40px;
          height: 22px;
          border-radius: 999px;
          border: 0;
          background: rgba(255, 255, 255, 0.16);
          cursor: pointer;
          transition: background 0.16s ease;
          flex-shrink: 0;
          padding: 0;
        }
        .switch::after {
          content: '';
          position: absolute;
          top: 3px;
          left: 3px;
          width: 16px;
          height: 16px;
          border-radius: 50%;
          background: #ffffff;
          transition: transform 0.16s ease;
        }
        .switch[aria-checked="true"] { background: #1e9e5a; }
        .switch[aria-checked="true"]::after { transform: translateX(18px); }
        .switch:disabled { opacity: 0.4; cursor: not-allowed; }
        .outlier-card {
          padding: 11px 12px;
          border-radius: 12px;
          background: rgba(255, 255, 255, 0.04);
          border: 1px solid rgba(255, 255, 255, 0.08);
          display: flex;
          flex-direction: column;
          gap: 8px;
        }
        .color-dots {
          display: flex;
          gap: 10px;
        }
        .color-dot {
          width: 32px;
          height: 32px;
          border-radius: 50%;
          border: 2.5px solid transparent;
          cursor: pointer;
          transition: transform 0.12s ease;
        }
        .color-dot:hover { transform: scale(1.1); }
        .color-dot.active {
          border-color: #ffffff;
          box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.35);
        }
        .btn-row {
          display: flex;
          gap: 8px;
        }
        .btn-row .btn { flex: 1; }
        .toast {
          position: fixed;
          bottom: 24px;
          left: 50%;
          transform: translateX(-50%) translateY(12px);
          padding: 10px 16px;
          border-radius: 999px;
          background: #1e9e5a;
          color: #ffffff;
          font: 700 13px/1 inherit;
          box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
          opacity: 0;
          pointer-events: none;
          transition: opacity 0.18s ease, transform 0.18s ease;
        }
        .toast.show {
          opacity: 1;
          transform: translateX(-50%) translateY(0);
        }
      </style>
      <div class="overlay" id="oc-overlay">
        <div class="dialog" role="dialog" aria-modal="true" aria-label="${titleText}">
          <div class="header">
            <div class="title-group">
              <span class="brand-dot"></span>
              <span class="title">${titleText}</span>
              <span class="status-chip" id="oc-status-chip" style="display:none;"></span>
            </div>
            <div class="actions">
              <button class="btn btn-primary" id="oc-copy-btn">Copy Image</button>
              <button class="btn" id="oc-download-btn">Download PNG</button>
              <button class="btn btn-icon" id="oc-close-btn" title="Close (Esc)">✕</button>
            </div>
          </div>
          <div class="body">
            <div class="stage">
              <canvas class="preview" id="oc-canvas"></canvas>
            </div>
            <div class="controls" id="oc-controls"></div>
          </div>
        </div>
        <div class="toast" id="oc-toast"></div>
      </div>
    `;

    shadow.getElementById('oc-close-btn').addEventListener('click', closeModal);
    shadow.getElementById('oc-overlay').addEventListener('click', (e) => {
      if (e.target.id === 'oc-overlay') closeModal();
    });

    document.body.appendChild(modalHostEl);

    const canvas = shadow.getElementById('oc-canvas');
    const controls = shadow.getElementById('oc-controls');
    const statusChip = shadow.getElementById('oc-status-chip');
    const toastEl = shadow.getElementById('oc-toast');
    const copyBtn = shadow.getElementById('oc-copy-btn');
    const downloadBtn = shadow.getElementById('oc-download-btn');

    let toastTimer = null;
    function showToast(msg, isError = false) {
      toastEl.textContent = msg;
      toastEl.style.background = isError ? '#dc2626' : '#1e9e5a';
      toastEl.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
    }

    async function copyCanvas() {
      try {
        const blob = await OstendoRenderer.canvasToBlob(canvas);
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        const prev = copyBtn.textContent;
        copyBtn.textContent = '✓ Copied!';
        showToast('Copied crisp PNG to clipboard');
        setTimeout(() => {
          if (copyBtn.isConnected) copyBtn.textContent = prev;
        }, 1600);
      } catch (err) {
        showToast(`Clipboard blocked: ${err.message}`, true);
      }
    }

    async function downloadCanvas(filename) {
      try {
        const blob = await OstendoRenderer.canvasToBlob(canvas);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showToast(`Saved ${filename}`);
      } catch (err) {
        showToast(`Download failed: ${err.message}`, true);
      }
    }

    return { shadow, canvas, controls, statusChip, copyBtn, downloadBtn, copyCanvas, downloadCanvas };
  }

  function updateStatusChip(chip, outlier) {
    if (!chip) return;
    chip.style.display = 'inline-flex';
    chip.classList.remove('clickable');
    chip.onclick = null;

    if (!outlier || outlier.status === 'loading') {
      chip.textContent = 'Calculating outlier score…';
      return;
    }
    if (outlier.status === 'no_key') {
      chip.textContent = '⚙ Add YouTube API key for Outlier Score';
      chip.classList.add('clickable');
      chip.onclick = () => bg({ type: 'openOptions' });
      return;
    }
    if (outlier.score == null) {
      chip.textContent = outlier.format
        ? `No baseline (${outlier.sample || 0}/3 mature ${outlier.format === 'short' ? 'Shorts' : 'videos'})`
        : 'Outlier score unavailable';
      return;
    }
    const scoreTxt = OutlierMath.formatScore(outlier.score, outlier.cachedAt);
    const medTxt = outlier.median != null ? `${OutlierMath.formatCompact(outlier.median)} med` : '';
    const sampleTxt = outlier.sample ? ` • ${outlier.sample} vids` : '';
    const tierCol = OutlierMath.tierStyle(outlier.score).bg;
    chip.innerHTML = `<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:${tierCol};"></span> <b>${scoreTxt}</b> ${medTxt ? `(${medTxt}${sampleTxt})` : ''}`;
  }

  // ---------- 1. Thumbnail Tile Card Editor ----------

  async function openTileEditor(initialData) {
    const shell = createModalShell('Thumbnail Tile Card');
    const state = {
      variant: settings.variant || 'full',
      themeId: settings.themeId || 'dark',
      showDuration: settings.showDuration !== false,
      metaMode: settings.metaMode || 'both',
      showOutlier: settings.showOutlier !== false,
      outlierStyle: settings.outlierStyle || 'detailed',
    };

    const cardData = {
      ...initialData,
      thumbnailDataUrl: null,
      avatarDataUrl: null,
      outlier: initialData.videoId
        ? scoreCache.get(initialData.videoId) || { status: 'loading' }
        : { status: 'unavailable', score: null },
    };

    const rerender = () => {
      if (!modalOpen) return;
      updateStatusChip(shell.statusChip, cardData.outlier);
      OstendoRenderer.renderTileCard(shell.canvas, cardData, state);
    };

    // Build Ostendo controls
    shell.controls.innerHTML = `
      <div>
        <div class="section-label">Card Shape</div>
        <div class="segmented" id="oc-variant">
          <button class="seg-btn" data-val="full">Full</button>
          <button class="seg-btn" data-val="slim">Slim</button>
          <button class="seg-btn" data-val="raw">Raw</button>
        </div>
      </div>

      <div id="oc-theme-section">
        <div class="section-label">Color Theme (10)</div>
        <div class="swatches" id="oc-themes"></div>
      </div>

      <div id="oc-meta-section">
        <div class="section-label">Metadata</div>
        <div class="segmented" id="oc-meta-mode">
          <button class="seg-btn" data-val="views">Views</button>
          <button class="seg-btn" data-val="age">Age</button>
          <button class="seg-btn" data-val="both">Both</button>
        </div>
        <div class="toggle-row" style="margin-top:8px;">
          <div>
            <div class="toggle-label">Video Length</div>
            <div class="toggle-sub">Duration pill on thumbnail</div>
          </div>
          <button class="switch" id="oc-toggle-duration" role="switch" aria-checked="true"></button>
        </div>
      </div>

      <div id="oc-outlier-section" class="outlier-card">
        <div class="toggle-row" style="padding:0;">
          <div>
            <div class="toggle-label">Outlier Indicator</div>
            <div class="toggle-sub">Views ÷ channel median</div>
          </div>
          <button class="switch" id="oc-toggle-outlier" role="switch" aria-checked="true"></button>
        </div>
        <div class="segmented" id="oc-outlier-style">
          <button class="seg-btn" data-val="compact">Compact</button>
          <button class="seg-btn" data-val="detailed">Detailed</button>
        </div>
      </div>
    `;

    const themesEl = shell.controls.querySelector('#oc-themes');
    for (const theme of OstendoThemes.TILE_THEMES) {
      const btn = document.createElement('button');
      btn.className = 'swatch';
      btn.dataset.id = theme.id;
      btn.title = theme.name;
      btn.style.background = `linear-gradient(135deg, ${theme.swatch[0]}, ${theme.swatch[1]})`;
      btn.addEventListener('click', () => {
        state.themeId = theme.id;
        updateSettingsPatch({ themeId: theme.id });
        syncControlsUI();
        rerender();
      });
      themesEl.appendChild(btn);
    }

    function bindSegmented(containerId, key) {
      const el = shell.controls.querySelector(`#${containerId}`);
      el.querySelectorAll('.seg-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          state[key] = btn.dataset.val;
          updateSettingsPatch({ [key]: state[key] });
          syncControlsUI();
          rerender();
        });
      });
    }

    bindSegmented('oc-variant', 'variant');
    bindSegmented('oc-meta-mode', 'metaMode');
    bindSegmented('oc-outlier-style', 'outlierStyle');

    const durSwitch = shell.controls.querySelector('#oc-toggle-duration');
    durSwitch.addEventListener('click', () => {
      state.showDuration = !state.showDuration;
      updateSettingsPatch({ showDuration: state.showDuration });
      syncControlsUI();
      rerender();
    });

    const outlierSwitch = shell.controls.querySelector('#oc-toggle-outlier');
    outlierSwitch.addEventListener('click', () => {
      state.showOutlier = !state.showOutlier;
      updateSettingsPatch({ showOutlier: state.showOutlier });
      syncControlsUI();
      rerender();
    });

    function syncControlsUI() {
      shell.controls.querySelectorAll('#oc-variant .seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.val === state.variant);
      });
      shell.controls.querySelectorAll('#oc-meta-mode .seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.val === state.metaMode);
      });
      shell.controls.querySelectorAll('#oc-outlier-style .seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.val === state.outlierStyle);
      });
      shell.controls.querySelectorAll('#oc-themes .swatch').forEach((b) => {
        b.classList.toggle('active', b.dataset.id === state.themeId);
      });
      durSwitch.setAttribute('aria-checked', String(state.showDuration));
      outlierSwitch.setAttribute('aria-checked', String(state.showOutlier));

      const isRaw = state.variant === 'raw';
      for (const sel of ['#oc-theme-section', '#oc-meta-section', '#oc-outlier-section']) {
        const sec = shell.controls.querySelector(sel);
        sec.style.opacity = isRaw ? '0.35' : '1';
        sec.style.pointerEvents = isRaw ? 'none' : 'auto';
      }
      shell.controls.querySelector('#oc-outlier-style').style.display = state.showOutlier
        ? 'grid'
        : 'none';
    }

    syncControlsUI();
    rerender();

    shell.copyBtn.addEventListener('click', shell.copyCanvas);
    shell.downloadBtn.addEventListener('click', () => {
      const id = cardData.videoId || 'youtube-tile';
      shell.downloadCanvas(`outlier-card-${id}-${state.variant}.png`);
    });

    // Fetch CORS-free high-res thumbnail, channel avatar, and Outlier Tracker score in parallel!
    const [thumbRes, avatarRes, outlierRes] = await Promise.all([
      bg({ type: 'fetchThumbnail', videoId: cardData.videoId, fallbackUrl: cardData.thumbnailUrl }),
      cardData.avatarUrl ? bg({ type: 'fetchImage', url: cardData.avatarUrl }) : Promise.resolve(null),
      cardData.videoId ? bg({ type: 'cardOutlier', videoId: cardData.videoId }) : Promise.resolve(null),
    ]);

    if (!modalOpen) return;
    if (thumbRes?.ok && thumbRes.data?.dataUrl) {
      cardData.thumbnailDataUrl = thumbRes.data.dataUrl;
    }
    if (avatarRes?.ok && avatarRes.data) {
      cardData.avatarDataUrl = avatarRes.data;
    }
    if (outlierRes?.ok && outlierRes.data) {
      const od = outlierRes.data;
      cardData.outlier = od;
      if (od.status === 'ready' || od.status === 'no_baseline') {
        scoreCache.set(cardData.videoId, od);
      }
      // Enrich any missing DOM fields from YouTube Data API v3
      if (od.video) {
        if (!cardData.title || cardData.title === 'Untitled Video') cardData.title = od.video.title;
        if (!cardData.channelName) cardData.channelName = od.channelTitle || od.video.channelTitle;
        if (!cardData.durationText && od.video.durationText) cardData.durationText = od.video.durationText;
        if (!cardData.viewsText && od.video.views != null) {
          cardData.viewsText = `${OutlierMath.formatCompact(od.video.views)} views`;
        }
        if (!cardData.ageText && od.video.publishedAt) {
          cardData.ageText = OutlierMath.formatRelativeAge(od.video.publishedAt);
        }
      }
    } else if (cardData.videoId) {
      cardData.outlier = { status: 'unavailable', score: null };
    }
    rerender();
  }

  // ---------- 2. Comment Card Editor ----------

  async function openCommentEditor(initialData) {
    const shell = createModalShell('Comment Card');
    const state = {
      commentTheme: settings.commentTheme || 'dark',
      showReply: settings.showReply !== false && !!initialData.reply,
      showCommentVideoHeader: settings.showCommentVideoHeader !== false,
      showOutlier: settings.showOutlier !== false,
    };

    const commentData = {
      ...initialData,
      video: {
        ...initialData.video,
        outlier: initialData.video?.videoId
          ? scoreCache.get(initialData.video.videoId) || { status: 'loading' }
          : { status: 'unavailable', score: null },
      },
    };

    const rerender = () => {
      if (!modalOpen) return;
      updateStatusChip(shell.statusChip, commentData.video?.outlier);
      OstendoRenderer.renderCommentCard(shell.canvas, commentData, state);
    };

    shell.controls.innerHTML = `
      <div>
        <div class="section-label">Comment Theme</div>
        <div class="segmented" id="oc-comment-theme">
          <button class="seg-btn" data-val="dark">Dark</button>
          <button class="seg-btn" data-val="light">Light</button>
        </div>
      </div>

      <div class="toggle-row">
        <div>
          <div class="toggle-label">Include 1st Reply</div>
          <div class="toggle-sub">${initialData.reply ? 'Show top reply in thread' : 'Expand replies first to include'}</div>
        </div>
        <button class="switch" id="oc-toggle-reply" role="switch" aria-checked="${state.showReply}" ${
          initialData.reply ? '' : 'disabled'
        }></button>
      </div>

      <div class="toggle-row">
        <div>
          <div class="toggle-label">Video Header</div>
          <div class="toggle-sub">Show source video banner</div>
        </div>
        <button class="switch" id="oc-toggle-vheader" role="switch" aria-checked="${
          state.showCommentVideoHeader
        }"></button>
      </div>

      <div class="toggle-row">
        <div>
          <div class="toggle-label">Outlier Badge</div>
          <div class="toggle-sub">Show video outlier score</div>
        </div>
        <button class="switch" id="oc-toggle-coutlier" role="switch" aria-checked="${
          state.showOutlier
        }"></button>
      </div>
    `;

    const themeBtns = shell.controls.querySelectorAll('#oc-comment-theme .seg-btn');
    const replySwitch = shell.controls.querySelector('#oc-toggle-reply');
    const headerSwitch = shell.controls.querySelector('#oc-toggle-vheader');
    const outlierSwitch = shell.controls.querySelector('#oc-toggle-coutlier');

    function syncUI() {
      themeBtns.forEach((b) => b.classList.toggle('active', b.dataset.val === state.commentTheme));
      replySwitch.setAttribute('aria-checked', String(state.showReply));
      headerSwitch.setAttribute('aria-checked', String(state.showCommentVideoHeader));
      outlierSwitch.setAttribute('aria-checked', String(state.showOutlier));
    }

    themeBtns.forEach((b) => {
      b.addEventListener('click', () => {
        state.commentTheme = b.dataset.val;
        updateSettingsPatch({ commentTheme: state.commentTheme });
        syncUI();
        rerender();
      });
    });

    replySwitch.addEventListener('click', () => {
      if (!initialData.reply) return;
      state.showReply = !state.showReply;
      updateSettingsPatch({ showReply: state.showReply });
      syncUI();
      rerender();
    });

    headerSwitch.addEventListener('click', () => {
      state.showCommentVideoHeader = !state.showCommentVideoHeader;
      updateSettingsPatch({ showCommentVideoHeader: state.showCommentVideoHeader });
      syncUI();
      rerender();
    });

    outlierSwitch.addEventListener('click', () => {
      state.showOutlier = !state.showOutlier;
      updateSettingsPatch({ showOutlier: state.showOutlier });
      syncUI();
      rerender();
    });

    syncUI();
    rerender();

    shell.copyBtn.addEventListener('click', shell.copyCanvas);
    shell.downloadBtn.addEventListener('click', () => {
      const id = commentData.video?.videoId || 'youtube';
      shell.downloadCanvas(`outlier-comment-${id}.png`);
    });

    const [authorRes, replyRes, thumbRes, outlierRes] = await Promise.all([
      commentData.authorAvatarUrl ? bg({ type: 'fetchImage', url: commentData.authorAvatarUrl }) : null,
      commentData.reply?.authorAvatarUrl
        ? bg({ type: 'fetchImage', url: commentData.reply.authorAvatarUrl })
        : null,
      commentData.video?.videoId
        ? bg({ type: 'fetchThumbnail', videoId: commentData.video.videoId })
        : null,
      commentData.video?.videoId
        ? bg({ type: 'cardOutlier', videoId: commentData.video.videoId })
        : null,
    ]);

    if (!modalOpen) return;
    if (authorRes?.ok && authorRes.data) commentData.authorAvatarDataUrl = authorRes.data;
    if (replyRes?.ok && replyRes.data && commentData.reply) {
      commentData.reply.authorAvatarDataUrl = replyRes.data;
    }
    if (thumbRes?.ok && thumbRes.data?.dataUrl) {
      commentData.video.thumbnailDataUrl = thumbRes.data.dataUrl;
    }
    if (outlierRes?.ok && outlierRes.data) {
      commentData.video.outlier = outlierRes.data;
      if (outlierRes.data.status === 'ready' || outlierRes.data.status === 'no_baseline') {
        scoreCache.set(commentData.video.videoId, outlierRes.data);
      }
    }
    rerender();
  }

  // ---------- 3. Video Frame Screenshot + Drawing Editor ----------

  async function openScreenshotEditor(frameData) {
    const shell = createModalShell(`Video Screenshot${frameData.timestamp ? ` (${frameData.timestamp})` : ''}`);
    shell.canvas.classList.add('drawable');

    const strokes = [];
    let activeStroke = null;
    let brushColor = OstendoThemes.BRUSH_COLORS[0].hex;
    let brushSize = OstendoThemes.BRUSH_SIZES[1].px;

    const rerender = () => {
      if (!modalOpen) return;
      OstendoRenderer.renderVideoScreenshot(shell.canvas, frameData, strokes);
    };

    shell.controls.innerHTML = `
      <div>
        <div class="section-label">Draw Color (4)</div>
        <div class="color-dots" id="oc-brush-colors"></div>
      </div>

      <div>
        <div class="section-label">Brush Size (3)</div>
        <div class="segmented" id="oc-brush-sizes">
          ${OstendoThemes.BRUSH_SIZES.map(
            (s) => `<button class="seg-btn" data-px="${s.px}">${s.name}</button>`
          ).join('')}
        </div>
      </div>

      <div>
        <div class="section-label">Annotations</div>
        <div class="btn-row">
          <button class="btn" id="oc-undo">Undo</button>
          <button class="btn" id="oc-clear">Clear</button>
        </div>
      </div>

      <div class="toggle-sub">Click and drag directly on the video frame to draw highlights or arrows.</div>
    `;

    const colorWrap = shell.controls.querySelector('#oc-brush-colors');
    for (const c of OstendoThemes.BRUSH_COLORS) {
      const dot = document.createElement('button');
      dot.className = 'color-dot';
      dot.style.background = c.hex;
      dot.title = c.name;
      dot.dataset.hex = c.hex;
      dot.addEventListener('click', () => {
        brushColor = c.hex;
        syncDrawUI();
      });
      colorWrap.appendChild(dot);
    }

    const sizeBtns = shell.controls.querySelectorAll('#oc-brush-sizes .seg-btn');
    sizeBtns.forEach((b) => {
      b.addEventListener('click', () => {
        brushSize = Number(b.dataset.px);
        syncDrawUI();
      });
    });

    shell.controls.querySelector('#oc-undo').addEventListener('click', () => {
      strokes.pop();
      rerender();
    });
    shell.controls.querySelector('#oc-clear').addEventListener('click', () => {
      strokes.length = 0;
      rerender();
    });

    function syncDrawUI() {
      colorWrap.querySelectorAll('.color-dot').forEach((d) => {
        d.classList.toggle('active', d.dataset.hex === brushColor);
      });
      sizeBtns.forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.px) === brushSize);
      });
    }

    function pointerPoint(e) {
      const rect = shell.canvas.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
        y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
      };
    }

    shell.canvas.addEventListener('pointerdown', (e) => {
      shell.canvas.setPointerCapture(e.pointerId);
      activeStroke = { color: brushColor, size: brushSize, points: [pointerPoint(e)] };
      strokes.push(activeStroke);
      rerender();
    });
    shell.canvas.addEventListener('pointermove', (e) => {
      if (!activeStroke) return;
      activeStroke.points.push(pointerPoint(e));
      rerender();
    });
    shell.canvas.addEventListener('pointerup', () => {
      activeStroke = null;
    });
    shell.canvas.addEventListener('pointercancel', () => {
      activeStroke = null;
    });

    syncDrawUI();
    rerender();

    shell.copyBtn.addEventListener('click', shell.copyCanvas);
    shell.downloadBtn.addEventListener('click', () => {
      const id = frameData.videoId || 'youtube-frame';
      shell.downloadCanvas(`outlier-frame-${id}.png`);
    });
  }

  // ---------- Optional YouTube Feed Outlier Badges (Forward-Future/outlier-tracker) ----------

  const badgeResults = new WeakMap();
  const observed = new Set();
  const nearby = new Set();
  const visible = new Set();
  const inFlight = new Set();
  const requests = new Map();
  const retries = new Map();
  let retryTimer = null;
  let scanTimer = null;
  let renderFrame = null;
  let feedDisabled = false;

  const visibilityObserver = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting && observed.has(target)) nearby.add(target);
        else nearby.delete(target);
      }
      scheduleFeedRender();
    },
    { rootMargin: '320px 0px' }
  );

  const viewportObserver = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting && observed.has(target)) visible.add(target);
      else visible.delete(target);
    }
    scheduleFeedRender();
  });

  function clearFeedBadges() {
    requests.clear();
    clearTimeout(retryTimer);
    retries.clear();
    inFlight.clear();
    for (const a of observed) {
      visibilityObserver.unobserve(a);
      viewportObserver.unobserve(a);
    }
    observed.clear();
    nearby.clear();
    visible.clear();
    document.querySelectorAll('.yto-badge, .yto-inline, .yto-chip').forEach((b) => b.remove());
  }

  function syncFeedBadgesState() {
    if (!settings.showFeedBadges) {
      clearFeedBadges();
    } else {
      feedDisabled = false;
      scheduleScan();
    }
  }

  function needsScore(id) {
    return !scoreCache.has(id) || !!scoreCache.get(id)?.cachedAt;
  }

  function settleFeedScore(id, result) {
    inFlight.delete(id);
    if (result?.retry) {
      const delay = Math.min(300000, (retries.get(id)?.delay || 1000) * 2);
      retries.set(id, { at: Date.now() + delay, delay });
    } else {
      retries.delete(id);
      scoreCache.set(id, result);
    }
  }

  function makeFeedBadge(r, cls, id) {
    const el = document.createElement('div');
    el.dataset.videoId = id;
    badgeResults.set(el, r);
    if (r === undefined) {
      el.className = `${cls} yto-loading`;
      el.textContent = 'Loading…';
      return el;
    }
    if (r?.score == null) {
      el.className = `${cls} yto-unavailable`;
      el.textContent = r?.format ? 'No baseline' : 'No score';
      return el;
    }
    el.className = `${cls} yto-${OutlierMath.tier(r.score)}`;
    el.textContent = OutlierMath.formatScore(r.score, r.cachedAt);
    el.title = r.median
      ? `${el.textContent} outlier (${OutlierMath.formatCompact(r.views)} views vs ${OutlierMath.formatCompact(r.median)} median)`
      : `${el.textContent} outlier`;
    return el;
  }

  function findFeedMetaTarget(card, a) {
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    let age = null;
    let views = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const p = n.parentElement;
      if (!p || a.contains(p) || p.closest('[class^="yto-"], #video-title, h3')) continue;
      const t = n.textContent.trim();
      if (!t || t.length > 40) continue;
      if (AGE_RE.test(t)) age = p;
      else if (VIEWS_RE.test(t)) views = p;
    }
    return age || views;
  }

  function applyFeedBadge(a, id, card) {
    const r = scoreCache.get(id);
    const existing = card
      ? card.querySelectorAll('.yto-inline, .yto-badge')
      : a.querySelectorAll(':scope > .yto-badge');
    let hasInline = false;
    for (const badge of existing) {
      const misplaced = badge.classList.contains('yto-badge') && badge.parentElement !== a;
      if (
        misplaced ||
        badge.dataset.videoId !== id ||
        !badgeResults.has(badge) ||
        badgeResults.get(badge) !== r
      ) {
        badge.remove();
      } else if (badge.classList.contains('yto-inline')) {
        hasInline = true;
      }
    }
    if (hasInline) return;
    const target = card && findFeedMetaTarget(card, a);
    if (target) {
      a.querySelectorAll(':scope > .yto-badge').forEach((b) => b.remove());
      target.insertAdjacentElement('afterend', makeFeedBadge(r, 'yto-inline', id));
    } else if (!a.querySelector(':scope > .yto-badge')) {
      const badge = makeFeedBadge(r, 'yto-badge', id);
      if (a.matches(TITLE_LINK)) badge.classList.add('yto-at-title');
      else if (getComputedStyle(a).position === 'static') a.style.position = 'relative';
      a.appendChild(badge);
    }
  }

  function scheduleFeedRender() {
    if (!settings.showFeedBadges || feedDisabled || renderFrame !== null) return;
    renderFrame = requestAnimationFrame(() => {
      renderFrame = null;
      renderFeedBadges();
    });
  }

  function renderFeedBadges() {
    if (!settings.showFeedBadges || feedDisabled) return;
    const first = new Set();
    const prefetch = new Set();
    const cards = new Map();

    // Watch page chip
    const watchId = videoIdFromHref(location.href);
    const watchTitle = document.querySelector('ytd-watch-metadata #title h1');
    document.querySelectorAll('.yto-chip').forEach((c) => {
      if (c.dataset.id !== watchId || c.parentElement !== watchTitle) c.remove();
    });
    if (watchId) {
      if (needsScore(watchId) && (watchTitle || location.pathname === '/watch')) first.add(watchId);
      if (watchTitle) {
        const r = scoreCache.get(watchId);
        const existing = watchTitle.querySelector('.yto-chip');
        if (!existing || badgeResults.get(existing) !== r) {
          existing?.remove();
          const chip = makeFeedBadge(r, 'yto-chip', watchId);
          chip.dataset.id = watchId;
          watchTitle.appendChild(chip);
        }
      }
    }

    for (const a of nearby) {
      if (!a.isConnected) continue;
      const id = videoIdFromHref(a.getAttribute('href'));
      if (!id) continue;
      const card = a.closest(CARD_SEL);
      const owner = card || a;
      if (!cards.has(owner)) cards.set(owner, { card });
      const item = cards.get(owner);
      if (a.matches(TITLE_LINK)) item.title = { a, id };
      else item.thumbnail = { a, id };
      if (visible.has(a)) item.visible = true;
    }

    for (const { card, title, thumbnail, visible: onScreen } of cards.values()) {
      const video = title || thumbnail;
      const anchor = thumbnail?.id === video.id ? thumbnail.a : video.a;
      if (needsScore(video.id)) (onScreen ? first : prefetch).add(video.id);
      applyFeedBadge(anchor, video.id, card);
    }

    clearTimeout(retryTimer);
    if (requests.size >= 2) return;
    const ready = [];
    let nextRetry = Infinity;
    const now = Date.now();
    const busy = [...first].some((id) => inFlight.has(id) || !(retries.get(id)?.at > now));
    const wanted = busy ? first : new Set([...first, ...prefetch]);
    for (const id of wanted) {
      if (inFlight.has(id)) continue;
      const at = retries.get(id)?.at;
      if (at > now) nextRetry = Math.min(nextRetry, at);
      else ready.push(id);
    }
    if (nextRetry < Infinity) retryTimer = setTimeout(scheduleFeedRender, nextRetry - now);
    for (let i = 0; i < ready.length && requests.size < 2; i += 50) {
      requestFeedScores(ready.slice(i, i + 50));
    }
  }

  async function requestFeedScores(ids) {
    const requestId = crypto.randomUUID();
    const remaining = new Set(ids);
    requests.set(requestId, remaining);
    ids.forEach((id) => inFlight.add(id));
    let rows;
    try {
      const res = await bg({ type: 'scores', ids, requestId });
      if (!requests.has(requestId)) return;
      if (!res?.ok) {
        if (res?.error === 'NO_KEY') feedDisabled = true;
        throw new Error(res?.error || 'Score request failed');
      }
      rows = res.data;
    } catch {
      // Handled via retry or NO_KEY disable
    } finally {
      if (requests.delete(requestId)) {
        for (const id of remaining) settleFeedScore(id, rows ? rows[id] || null : { retry: true });
        if (feedDisabled) {
          document.querySelectorAll('.yto-loading').forEach((b) => b.remove());
        } else {
          scheduleFeedRender();
        }
      }
    }
  }

  function scanFeed() {
    ensureMastheadButton();
    if (!settings.showFeedBadges || feedDisabled) return;
    const anchors = new Set(
      [...document.querySelectorAll(VIDEO_LINK)].filter(
        (a) =>
          a.querySelector('img, yt-image, yt-thumbnail-view-model') ||
          (a.matches(TITLE_LINK) && a.closest(CARD_SEL))
      )
    );
    for (const a of observed) {
      if (anchors.has(a)) continue;
      visibilityObserver.unobserve(a);
      viewportObserver.unobserve(a);
      a.querySelectorAll(':scope > .yto-badge').forEach((b) => b.remove());
      observed.delete(a);
      nearby.delete(a);
      visible.delete(a);
    }
    for (const a of anchors) {
      if (observed.has(a)) continue;
      observed.add(a);
      visibilityObserver.observe(a);
      viewportObserver.observe(a);
    }
    renderFeedBadges();
  }

  function scheduleScan() {
    if (scanTimer !== null) return;
    scanTimer = setTimeout(() => {
      scanTimer = null;
      scanFeed();
    }, 80);
  }

  // ---------- Keyboard Shortcuts & Runtime Events ----------

  function isEditableTarget(el) {
    if (!el) return false;
    const tag = el.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
  }

  function matchesShortcut(e, sc) {
    if (!sc || !sc.key) return false;
    return (
      Boolean(e.ctrlKey) === Boolean(sc.ctrlKey) &&
      Boolean(e.altKey) === Boolean(sc.altKey) &&
      Boolean(e.shiftKey) === Boolean(sc.shiftKey) &&
      Boolean(e.metaKey) === Boolean(sc.metaKey) &&
      e.key.toLowerCase() === String(sc.key).toLowerCase()
    );
  }

  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') {
        if (modalOpen) {
          e.preventDefault();
          closeModal();
        } else if (captureActive) {
          e.preventDefault();
          exitCaptureMode();
        }
        return;
      }
      if (isEditableTarget(e.target)) return;
      if (matchesShortcut(e, settings.shortcut)) {
        e.preventDefault();
        e.stopPropagation();
        toggleCaptureMode();
      }
    },
    true
  );

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.type === 'scoreProgress') {
      const ids = requests.get(message.requestId);
      if (!ids) return;
      for (const [id, result] of Object.entries(message.rows || {})) {
        if (!ids.has(id)) continue;
        if (result.cachedAt) {
          if (!scoreCache.has(id)) scoreCache.set(id, result);
        } else {
          ids.delete(id);
          settleFeedScore(id, result);
        }
      }
      if (!ids.size) requests.delete(message.requestId);
      scheduleFeedRender();
      return;
    }
    if (message?.type === 'toggleCaptureMode') {
      toggleCaptureMode();
      sendResponse({ ok: true, active: captureActive });
      return;
    }
    if (message?.type === 'captureWatchTile') {
      exitCaptureMode();
      if (location.pathname === '/watch' && videoIdFromHref(location.href)) {
        openTileEditor(extractWatchPageVideo());
        sendResponse({ ok: true });
      } else {
        enterCaptureMode();
        sendResponse({ ok: true });
      }
      return;
    }
    if (message?.type === 'captureWatchFrame') {
      exitCaptureMode();
      const frame = captureVideoFrame();
      if (frame) {
        openScreenshotEditor(frame);
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: false, error: 'No active YouTube video found on this tab.' });
      }
    }
  });

  chrome.storage.onChanged.addListener((changes) => {
    if (changes.settings?.newValue) {
      settings = {
        ...OstendoThemes.DEFAULT_SETTINGS,
        ...changes.settings.newValue,
        shortcut: {
          ...OstendoThemes.DEFAULT_SETTINGS.shortcut,
          ...(changes.settings.newValue.shortcut || {}),
        },
      };
      updateMastheadTooltip();
      syncFeedBadgesState();
    }
    if (changes.apiKey) {
      scoreCache.clear();
      feedDisabled = false;
      if (settings.showFeedBadges) {
        clearFeedBadges();
        scheduleScan();
      }
    }
  });

  new MutationObserver(scheduleScan).observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
  window.addEventListener('yt-navigate-finish', scheduleScan);

  loadSettings();
  ensureMastheadButton();
})();
