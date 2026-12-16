// YouTube content script matching Ostendo's floating capture & editor UI,
// with integrated Outlier Tracker performance indicators on the final exported cards.

(() => {
  if (window.__OUTLIER_COLLECTOR_LOADED__) return;
  window.__OUTLIER_COLLECTOR_LOADED__ = true;

  const ID_RE = /^[\w-]{11}$/;
  const CARD_SEL =
    'yt-lockup-view-model, ytd-rich-item-renderer, ytd-video-renderer, ytd-compact-video-renderer, ' +
    'ytd-grid-video-renderer, ytd-playlist-video-renderer, ytd-reel-item-renderer, ytm-shorts-lockup-view-model';
  const PREVIEW_EXCLUDE_SEL =
    'ytd-video-preview, ytd-video-preview-loader, #video-preview, #video-preview-container, ' +
    'ytd-moving-thumbnail-renderer, #mouseover-overlay, #inline-preview-player, ' +
    '.html5-video-player, ytd-miniplayer, ytd-player';
  const COMMENT_SEL = 'ytd-comment-thread-renderer';
  const PLAYER_SEL = '#movie_player, ytd-player #container';
  const VIDEO_LINK = 'a[href*="/watch?"], a[href*="/shorts/"]';
  const TITLE_LINK =
    '#video-title, #video-title-link, .ytLockupMetadataViewModelTitle, h3 a, a:has(> h3)';
  const AGE_RE =
    /\b(ago|streamed|premiered|scheduled|just now|il y a|diffus[ée]|en attente|hace|vor|h[aá]|fa)\b/i;
  const VIEWS_RE =
    /\b(views?|watching|vues?|spectateurs?|en direct|vistas?|visualiza[cç][õo]es|aufrufe|visualizzazioni)\b|▷/i;
  const META_ROW_SEL =
    '.ytContentMetadataViewModelMetadataText, .yt-content-metadata-view-model-wiz__metadata-text, ' +
    '#metadata-line .inline-metadata-item, #metadata-line span';

  let settings = { ...OstendoThemes.DEFAULT_SETTINGS };
  let captureActive = false;
  let modalOpen = false;
  let backdropEl = null;
  let previewHostEl = null;
  let previewShadow = null;
  let previewContainerEl = null;
  let previewEntries = new Map(); // source DOM element -> { node, kind, videoId, data }
  let previewSyncFrame = null;
  let captureNoKey = false;
  let barHostEl = null;
  let modalHostEl = null;

  // Shared outlier score cache across feed badges, capture previews, and captured cards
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

  function normalizeSettings(raw) {
    const merged = {
      ...OstendoThemes.DEFAULT_SETTINGS,
      ...(raw || {}),
      shortcut: {
        ...OstendoThemes.DEFAULT_SETTINGS.shortcut,
        ...(raw?.shortcut || {}),
      },
    };
    const resolvedTheme = OstendoThemes.getTileTheme(merged.themeId);
    merged.themeBase = merged.themeBase || resolvedTheme.base;
    merged.themeAccent = merged.themeAccent || resolvedTheme.accent;
    merged.themeId = OstendoThemes.resolveThemeId(merged.themeBase, merged.themeAccent);
    return merged;
  }

  async function loadSettings() {
    const res = await bg({ type: 'getSettings' });
    if (res?.ok && res.data) {
      settings = normalizeSettings(res.data);
      updateMastheadTooltip();
      syncFeedBadgesState();
    }
  }

  function updateSettingsPatch(patch) {
    settings = normalizeSettings({
      ...settings,
      ...patch,
      shortcut: patch.shortcut ? { ...settings.shortcut, ...patch.shortcut } : settings.shortcut,
    });
    bg({
      type: 'saveSettings',
      patch: {
        ...patch,
        themeBase: settings.themeBase,
        themeAccent: settings.themeAccent,
        themeId: settings.themeId,
      },
    });
  }

  // ---------- Utility & DOM Extractors ----------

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

  function hasVerifiedBadge(root) {
    if (!root) return false;
    return Boolean(
      root.querySelector(
        '.badge-style-type-verified, .badge-style-type-verified-artist, ' +
          'ytd-badge-supported-renderer [aria-label*="Verified" i], ' +
          'ytd-badge-supported-renderer [aria-label*="Valid" i], ' +
          '[aria-label*="Verified" i] svg, span[aria-label*="Verified" i]'
      )
    );
  }

  function channelHeaderInfo() {
    const name =
      cleanText(document.querySelector('yt-page-header-view-model h1')) ||
      cleanText(document.querySelector('#channel-header #channel-name #text')) ||
      cleanText(document.querySelector('ytd-c4-tabbed-header-renderer #channel-name #text'));
    const verified = hasVerifiedBadge(
      document.querySelector('yt-page-header-view-model, #channel-header')
    );
    return { name, verified };
  }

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
      card.querySelector('.ytLockupMetadataViewModelTitle') ||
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
      cleanText(card.querySelector('.ytContentMetadataViewModelMetadataRow a')) ||
      cleanText(card.querySelector('.yt-content-metadata-view-model-wiz__metadata-row a')) ||
      cleanText(
        card.querySelector(
          '.ytContentMetadataViewModelMetadataRow:first-child .ytContentMetadataViewModelMetadataText'
        )
      ) ||
      cleanText(
        card.querySelector('.yt-content-metadata-view-model-wiz__metadata-row:first-child')
      );
    let verified = hasVerifiedBadge(card);

    if (!channelName) {
      const ch = channelHeaderInfo();
      channelName = ch.name;
      verified = verified || ch.verified;
    }

    const durationText =
      cleanText(card.querySelector('ytd-thumbnail-overlay-time-status-renderer #text')) ||
      cleanText(card.querySelector('.ytBadgeShapeText')) ||
      cleanText(card.querySelector('badge-shape .badge-shape-wiz__text')) ||
      cleanText(card.querySelector('.yt-badge-shape__text')) ||
      cleanText(card.querySelector('.badge-style-type-simple'));

    let viewsText = '';
    let ageText = '';
    const metaNodes = [...card.querySelectorAll(META_ROW_SEL)].filter(
      (node) => !node.closest('[class^="yto-"], #video-title, h3')
    );
    for (const node of metaNodes) {
      const t = cleanText(node);
      const label = node.getAttribute('aria-label') || '';
      const probe = `${t} ${label}`;
      if (!t || t.length > 48) continue;
      if (!viewsText && VIEWS_RE.test(probe)) viewsText = t;
      else if (!ageText && AGE_RE.test(probe)) ageText = t;
    }

    if (!viewsText || !ageText) {
      const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const p = n.parentElement;
        if (!p || p.closest('#video-title, h3, [class^="yto-"]')) continue;
        const t = n.textContent.trim();
        const label = p.getAttribute('aria-label') || '';
        const probe = `${t} ${label}`;
        if (!t || t.length > 44) continue;
        if (!viewsText && VIEWS_RE.test(probe)) viewsText = t;
        else if (!ageText && AGE_RE.test(probe)) ageText = t;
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
      verified,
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
    const verified = hasVerifiedBadge(meta.querySelector('#owner') || meta);

    let viewsText = '';
    let ageText = '';
    const infoSpans = meta.querySelectorAll('#info span, #info-strings yt-formatted-string');
    for (const s of infoSpans) {
      const t = cleanText(s);
      if (!t || t.length > 48) continue;
      if (!viewsText && VIEWS_RE.test(t)) viewsText = t;
      else if (
        !ageText &&
        (AGE_RE.test(t) ||
          /\b(20\d\d|Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/i.test(t))
      ) {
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
      verified,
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
    const isOwner = Boolean(
      el.querySelector('#author-comment-badge ytd-author-comment-badge-renderer, ytd-author-comment-badge-renderer')
    );
    const verified = hasVerifiedBadge(el);
    if (!author && !text) return null;
    return { author, authorAvatarUrl, publishedText, text, isOwner, verified };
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

  function captureVideoFrame({ pause = true, maxWidth = 1920 } = {}) {
    const video = document.querySelector('video.html5-main-video');
    if (!video || !video.videoWidth || !video.videoHeight) return null;
    if (pause) {
      try {
        if (!video.paused) video.pause();
      } catch {}
    }
    try {
      const scale = Math.min(1, maxWidth / video.videoWidth);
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

  // ---------- Masthead Eye Button ----------

  function shortcutLabel() {
    return settings?.shortcut?.label || 'Ctrl+D';
  }

  function updateMastheadTooltip() {
    const btn = document.getElementById('oc-masthead-btn');
    if (btn) {
      btn.title = `Outlier Collector – Capture (${shortcutLabel()})`;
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
    btn.title = `Outlier Collector – Capture (${shortcutLabel()})`;
    btn.setAttribute('aria-label', 'Toggle Outlier Collector capture mode');
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M2.2 12s3.7-6.4 9.8-6.4S21.8 12 21.8 12s-3.7 6.4-9.8 6.4S2.2 12 2.2 12Z"/>
        <circle cx="12" cy="12" r="3.4"/>
        <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/>
      </svg>
    `;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      toggleCaptureMode();
    });
    // Place immediately beside the profile avatar (matching Ostendo)
    const avatarBtn = container.querySelector('ytd-topbar-menu-button-renderer:last-of-type');
    if (avatarBtn) container.insertBefore(btn, avatarBtn);
    else container.appendChild(btn);
  }

  // ---------- Capture Mode Overlay with Live Lifted Ostendo Card Previews ----------

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function previewMetricText(data) {
    if (settings.metaMode === 'none') return '';
    const views = data.viewsText || '';
    const age = data.ageText || '';
    if (settings.metaMode === 'age') return age || views;
    if (settings.metaMode === 'both') return [views, age].filter(Boolean).join(' • ');
    return views || age;
  }

  function applyPreviewThemeVars() {
    if (!previewContainerEl) return;
    const tileTheme = OstendoThemes.getTileTheme(settings.themeId);
    const commentTheme = OstendoThemes.getCommentTheme(settings.commentTheme);
    const s = previewContainerEl.style;
    s.setProperty('--oc-bg', tileTheme.cardBg);
    s.setProperty('--oc-pill', tileTheme.pillBg);
    s.setProperty('--oc-border', tileTheme.cardBorder);
    s.setProperty('--oc-title', tileTheme.titleColor);
    s.setProperty('--oc-meta', tileTheme.metaColor);
    s.setProperty('--oc-dur-bg', tileTheme.durationBg);
    s.setProperty('--oc-dur-fg', tileTheme.durationColor);
    s.setProperty('--oc-c-bg', commentTheme.cardBg);
    s.setProperty('--oc-c-border', commentTheme.cardBorder);
    s.setProperty('--oc-c-author', commentTheme.authorColor);
    s.setProperty('--oc-c-text', commentTheme.textColor);
  }

  function mountPreviewLayer() {
    previewHostEl?.remove();
    previewEntries.clear();

    previewHostEl = document.createElement('div');
    previewHostEl.id = 'oc-preview-layer-host';
    previewHostEl.style.cssText =
      'position:fixed;inset:0;z-index:2147483643;pointer-events:none;overflow:hidden;';
    previewShadow = previewHostEl.attachShadow({ mode: 'open' });

    previewShadow.innerHTML = `
      <style>
        *, *::before, *::after { box-sizing: border-box; }
        .layer {
          position: fixed;
          inset: 0;
          pointer-events: none;
          font-family: Roboto, Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        }
        @keyframes oc-pop-in {
          from { opacity: 0; transform: scale(0.95); }
          to { opacity: 1; transform: scale(1); }
        }
        .oc-card {
          position: fixed;
          pointer-events: auto;
          cursor: pointer;
          border-radius: 15px;
          padding: 7px;
          background: var(--oc-bg, rgb(20, 20, 20));
          border: 1px solid var(--oc-border, rgba(255, 255, 255, 0.14));
          box-shadow: 0 12px 32px rgba(0, 0, 0, 0.52);
          overflow: hidden;
          display: flex;
          flex-direction: column;
          gap: 7px;
          animation: oc-pop-in 0.14s cubic-bezier(0.2, 0.8, 0.2, 1) both;
          transition: transform 0.14s ease, box-shadow 0.14s ease, border-color 0.14s ease;
          user-select: none;
        }
        .oc-card:hover {
          transform: translateY(-3px) scale(1.022);
          z-index: 90 !important;
          border-color: rgba(255, 255, 255, 0.85);
          box-shadow: 0 20px 48px rgba(0, 0, 0, 0.72), 0 0 0 2px rgba(255, 255, 255, 0.45);
        }
        .oc-glow {
          position: absolute;
          inset: 0;
          width: 100%;
          height: 100%;
          object-fit: cover;
          transform: scale(1.45);
          filter: blur(22px) brightness(0.85) saturate(3.2);
          -webkit-mask-image: linear-gradient(rgba(0, 0, 0, 0.30), rgba(0, 0, 0, 0));
          mask-image: linear-gradient(rgba(0, 0, 0, 0.30), rgba(0, 0, 0, 0));
          pointer-events: none;
          z-index: 0;
        }
        .oc-card > *:not(.oc-glow) {
          position: relative;
          z-index: 1;
        }
        .oc-thumb-wrap {
          position: relative;
          width: 100%;
          aspect-ratio: 16 / 9;
          border-radius: 9px;
          overflow: hidden;
          background: #18181b;
          flex-shrink: 0;
        }
        .oc-card.is-short .oc-thumb-wrap {
          aspect-ratio: 9 / 14;
        }
        .oc-thumb {
          width: 100%;
          height: 100%;
          object-fit: cover;
          display: block;
        }
        .oc-dur {
          position: absolute;
          right: 5px;
          bottom: 5px;
          padding: 3px 6px;
          border-radius: 6px;
          background: var(--oc-dur-bg, rgba(0, 0, 0, 0.65));
          color: var(--oc-dur-fg, #ffffff);
          backdrop-filter: blur(2px);
          font-size: 11px;
          font-weight: 600;
          line-height: 1.1;
        }
        .oc-body {
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          gap: 7px;
          flex: 1;
          min-width: 0;
        }
        .oc-title {
          color: var(--oc-title, #ffffff);
          font-size: 13.5px;
          font-weight: 500;
          line-height: 1.3;
          display: -webkit-box;
          -webkit-line-clamp: 2;
          -webkit-box-orient: vertical;
          overflow: hidden;
          padding: 0 2px;
        }
        .oc-pill {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 6px;
          padding: 5px 8px;
          border-radius: 8px;
          background: var(--oc-pill, rgba(48, 48, 48, 0.5));
          color: var(--oc-meta, #cdcdcd);
          font-size: 11.5px;
          font-weight: 500;
          line-height: 1.2;
          min-height: 26px;
        }
        .oc-ch {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          min-width: 0;
          overflow: hidden;
        }
        .oc-ch-name {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .oc-verified {
          width: 12px;
          height: 12px;
          flex-shrink: 0;
          fill: currentColor;
        }
        .oc-right-meta {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          flex-shrink: 0;
          max-width: 65%;
        }
        .oc-metric {
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .oc-outlier-badge {
          display: inline-flex;
          align-items: center;
          padding: 2px 6px;
          border-radius: 5px;
          font-size: 10.5px;
          font-weight: 700;
          line-height: 1.2;
          color: #ffffff;
          white-space: nowrap;
          flex-shrink: 0;
        }
        .oc-outlier-badge:empty {
          display: none;
        }

        /* Slim horizontal preview card (Watch sidebar / Search results) */
        .oc-card.is-slim {
          flex-direction: row;
          align-items: stretch;
          border-radius: 12px;
          padding: 6px;
          gap: 9px;
        }
        .oc-card.is-slim .oc-thumb-wrap {
          width: auto;
          height: 100%;
          max-width: 44%;
          aspect-ratio: 16 / 9;
          border-radius: 7px;
        }
        .oc-card.is-slim .oc-title {
          font-size: 12px;
          line-height: 1.25;
        }
        .oc-card.is-slim .oc-pill {
          padding: 3px 6px;
          font-size: 10.5px;
          min-height: 21px;
          border-radius: 6px;
        }
        .oc-card.is-slim .oc-dur {
          font-size: 9.5px;
          padding: 2px 4px;
        }
        .oc-card.is-slim .oc-outlier-badge {
          font-size: 9.5px;
          padding: 1.5px 5px;
        }

        /* Comment preview card */
        .oc-comment-card {
          position: fixed;
          pointer-events: auto;
          cursor: pointer;
          border-radius: 14px;
          padding: 11px 13px;
          background: var(--oc-c-bg, rgb(20, 20, 20));
          border: 1px solid var(--oc-c-border, rgba(255, 255, 255, 0.14));
          box-shadow: 0 12px 30px rgba(0, 0, 0, 0.52);
          display: flex;
          align-items: flex-start;
          gap: 11px;
          overflow: hidden;
          animation: oc-pop-in 0.14s cubic-bezier(0.2, 0.8, 0.2, 1) both;
          transition: transform 0.14s ease, box-shadow 0.14s ease, border-color 0.14s ease;
          user-select: none;
        }
        .oc-comment-card:hover {
          transform: translateY(-2px) scale(1.014);
          z-index: 90 !important;
          border-color: rgba(255, 255, 255, 0.85);
          box-shadow: 0 18px 42px rgba(0, 0, 0, 0.72), 0 0 0 2px rgba(255, 255, 255, 0.45);
        }
        .oc-c-avatar {
          width: 34px;
          height: 34px;
          border-radius: 50%;
          object-fit: cover;
          background: #3f3f46;
          flex-shrink: 0;
        }
        .oc-c-body {
          flex: 1;
          min-width: 0;
        }
        .oc-c-head {
          display: flex;
          align-items: center;
          gap: 8px;
          margin-bottom: 3px;
        }
        .oc-c-author {
          color: var(--oc-c-author, #aaaaaa);
          font-size: 12px;
          font-weight: 500;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .oc-c-tag {
          padding: 2px 6px;
          border-radius: 5px;
          background: rgba(255, 255, 255, 0.10);
          color: #d4d4d8;
          font-size: 10px;
          font-weight: 600;
          flex-shrink: 0;
        }
        .oc-c-text {
          color: var(--oc-c-text, #f5f5f5);
          font-size: 13px;
          line-height: 1.38;
          display: -webkit-box;
          -webkit-line-clamp: 3;
          -webkit-box-orient: vertical;
          overflow: hidden;
        }

        /* Watch-page video player preview card */
        .oc-player-card {
          position: fixed;
          pointer-events: auto;
          cursor: pointer;
          border-radius: 16px;
          padding: 8px;
          background: rgb(20, 20, 20);
          border: 1px solid rgba(255, 255, 255, 0.20);
          box-shadow: 0 18px 48px rgba(0, 0, 0, 0.68);
          overflow: hidden;
          animation: oc-pop-in 0.14s cubic-bezier(0.2, 0.8, 0.2, 1) both;
          transition: transform 0.14s ease, box-shadow 0.14s ease, border-color 0.14s ease;
          user-select: none;
        }
        .oc-player-card:hover {
          transform: scale(1.01);
          z-index: 90 !important;
          border-color: rgba(255, 255, 255, 0.9);
          box-shadow: 0 24px 56px rgba(0, 0, 0, 0.8), 0 0 0 2px rgba(255, 255, 255, 0.45);
        }
        .oc-player-img {
          width: 100%;
          height: 100%;
          object-fit: cover;
          border-radius: 10px;
          display: block;
          background: #000;
        }
        .oc-player-pill {
          position: absolute;
          left: 50%;
          bottom: 18px;
          transform: translateX(-50%);
          padding: 7px 14px;
          border-radius: 10px;
          background: rgba(20, 20, 20, 0.9);
          border: 1px solid rgba(255, 255, 255, 0.22);
          color: #ffffff;
          font-size: 12.5px;
          font-weight: 600;
          white-space: nowrap;
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.45);
        }
      </style>
      <div class="layer" id="oc-preview-layer"></div>
    `;

    previewContainerEl = previewShadow.getElementById('oc-preview-layer');
    applyPreviewThemeVars();
    document.body.appendChild(previewHostEl);
  }

  function formatPreviewOutlierBadge(badgeEl, videoId) {
    if (!badgeEl) return;
    if (!settings.showOutlier || !videoId) {
      badgeEl.textContent = '';
      badgeEl.style.background = '';
      return;
    }
    const r = scoreCache.get(videoId);
    if (!r || r.score == null) {
      badgeEl.textContent = '';
      badgeEl.style.background = '';
      return;
    }
    const text = OutlierMath.formatScore(r.score, r.cachedAt);
    const style = OutlierMath.tierStyle(r.score);
    badgeEl.textContent =
      settings.outlierStyle === 'detailed' && r.median != null
        ? `${text} • ${OutlierMath.formatCompact(r.median)}`
        : text;
    badgeEl.style.background = style.bg;
  }

  function refreshCaptureOutlierBadges() {
    if (!captureActive || !previewEntries.size) return;
    for (const entry of previewEntries.values()) {
      if (entry.kind === 'video' && entry.outlierEl) {
        formatPreviewOutlierBadge(entry.outlierEl, entry.videoId);
      }
    }
  }

  async function requestCaptureScores(ids) {
    if (captureNoKey || !ids.length) return;
    const unique = [...new Set(ids)].filter((id) => !inFlight.has(id) && needsScore(id));
    if (!unique.length) return;
    for (let i = 0; i < unique.length; i += 50) {
      const batch = unique.slice(i, i + 50);
      const requestId = crypto.randomUUID();
      const remaining = new Set(batch);
      requests.set(requestId, remaining);
      batch.forEach((id) => inFlight.add(id));
      let rows;
      try {
        const res = await bg({ type: 'scores', ids: batch, requestId });
        if (!requests.has(requestId)) continue;
        if (!res?.ok) {
          if (res?.error === 'NO_KEY') captureNoKey = true;
          throw new Error(res?.error || 'Score lookup failed');
        }
        rows = res.data;
      } catch {
        // Silently skip if no API key or transient error
      } finally {
        if (requests.delete(requestId)) {
          for (const id of remaining) settleFeedScore(id, rows ? rows[id] || null : { retry: true });
          refreshCaptureOutlierBadges();
          if (settings.showFeedBadges) scheduleFeedRender();
        }
      }
    }
  }

  function isElementVisibleInViewport(el, minW, minH) {
    if (!el || !el.isConnected) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width < minW || rect.height < minH) return null;
    if (rect.bottom <= 56 || rect.top >= window.innerHeight) return null;
    if (rect.right <= 0 || rect.left >= window.innerWidth) return null;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return null;
    return rect;
  }

  function collectVisibleCaptureTargets() {
    const targets = [];

    // 1. Video cards (deduplicate nested renderers like ytd-rich-item-renderer > yt-lockup-view-model)
    const rawCards = [...document.querySelectorAll(CARD_SEL)];
    const validCards = [];
    for (const el of rawCards) {
      const rect = isElementVisibleInViewport(el, 120, 55);
      if (!rect) continue;
      const link = el.querySelector(VIDEO_LINK);
      const videoId = link ? videoIdFromHref(link.getAttribute('href')) : null;
      if (!videoId) continue;
      validCards.push({ el, rect, videoId });
    }

    const chosenCards = [];
    for (const item of validCards) {
      // If a tighter child card with the same videoId is also in validCards, skip this outer wrapper
      const hasTighterChild = validCards.some(
        (other) => other !== item && other.videoId === item.videoId && item.el.contains(other.el)
      );
      if (hasTighterChild) continue;
      // Avoid duplicate overlapping previews at nearly identical coordinates
      const overlaps = chosenCards.some(
        (c) =>
          Math.abs(c.rect.left - item.rect.left) < 12 &&
          Math.abs(c.rect.top - item.rect.top) < 12 &&
          Math.abs(c.rect.width - item.rect.width) < 24
      );
      if (overlaps) continue;
      chosenCards.push(item);
      targets.push({ kind: 'video', el: item.el, rect: item.rect, videoId: item.videoId });
    }

    // 2. Comment threads (on watch pages)
    for (const el of document.querySelectorAll(COMMENT_SEL)) {
      const rect = isElementVisibleInViewport(el, 220, 44);
      if (!rect) continue;
      targets.push({ kind: 'comment', el, rect });
    }

    // 3. Active watch-page video player
    if (location.pathname === '/watch') {
      const player = document.querySelector('#movie_player');
      const rect = isElementVisibleInViewport(player, 300, 160);
      if (rect && document.querySelector('video.html5-main-video')) {
        targets.push({ kind: 'player', el: player, rect });
      }
    }

    return targets;
  }

  function createVideoPreviewNode(el, rect, videoId) {
    const data = extractVideoCard(el);
    const ratio = rect.width / Math.max(1, rect.height);
    const isSlim = ratio > 1.85;
    const isShort = !isSlim && rect.height > rect.width * 1.15;

    const card = document.createElement('div');
    card.className = `oc-card${isSlim ? ' is-slim' : ''}${isShort ? ' is-short' : ''}`;
    const thumbSrc =
      data.thumbnailUrl || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '');
    const metric = previewMetricText(data);
    const verifiedSvg = data.verified
      ? `<svg class="oc-verified" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10 10-4.5 10-10S17.5 2 12 2zm-1.8 14.3-3.5-3.5 1.4-1.4 2.1 2.1 5.7-5.7 1.4 1.4-7.1 7.1z"/></svg>`
      : '';

    card.innerHTML = `
      ${thumbSrc ? `<img class="oc-glow" src="${escapeHtml(thumbSrc)}" alt="" />` : ''}
      <div class="oc-thumb-wrap">
        ${thumbSrc ? `<img class="oc-thumb" src="${escapeHtml(thumbSrc)}" alt="" />` : ''}
        ${
          settings.showDuration !== false && data.durationText
            ? `<span class="oc-dur">${escapeHtml(data.durationText)}</span>`
            : ''
        }
      </div>
      <div class="oc-body">
        <div class="oc-title">${escapeHtml(data.title)}</div>
        <div class="oc-pill">
          <span class="oc-ch">
            <span class="oc-ch-name">${escapeHtml(data.channelName)}</span>
            ${verifiedSvg}
          </span>
          <span class="oc-right-meta">
            ${metric ? `<span class="oc-metric">${escapeHtml(metric)}</span>` : ''}
            <span class="oc-outlier-badge"></span>
          </span>
        </div>
      </div>
    `;

    const outlierEl = card.querySelector('.oc-outlier-badge');
    formatPreviewOutlierBadge(outlierEl, videoId);

    card.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const freshData = extractVideoCard(el);
      exitCaptureMode();
      openTileEditor(freshData);
    });

    return { node: card, kind: 'video', videoId, outlierEl, isSlim, isShort };
  }

  function createCommentPreviewNode(el) {
    const data = extractCommentThread(el);
    if (!data) return null;

    const card = document.createElement('div');
    card.className = 'oc-comment-card';
    card.innerHTML = `
      ${
        data.authorAvatarUrl
          ? `<img class="oc-c-avatar" src="${escapeHtml(data.authorAvatarUrl)}" alt="" />`
          : `<div class="oc-c-avatar"></div>`
      }
      <div class="oc-c-body">
        <div class="oc-c-head">
          <span class="oc-c-author">${escapeHtml(data.author || '@user')}</span>
          ${data.reply ? `<span class="oc-c-tag">+1 reply</span>` : ''}
        </div>
        <div class="oc-c-text">${escapeHtml(data.text)}</div>
      </div>
    `;

    card.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const freshComment = extractCommentThread(el);
      exitCaptureMode();
      if (freshComment) openCommentEditor(freshComment);
    });

    return { node: card, kind: 'comment' };
  }

  function createPlayerPreviewNode(el) {
    const snap = captureVideoFrame({ pause: false, maxWidth: 960 });
    const card = document.createElement('div');
    card.className = 'oc-player-card';
    card.innerHTML = `
      ${snap?.frameDataUrl ? `<img class="oc-player-img" src="${snap.frameDataUrl}" alt="" />` : '<div class="oc-player-img"></div>'}
      <div class="oc-player-pill">Click to Capture &amp; Annotate Video Frame</div>
    `;

    card.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      exitCaptureMode();
      const frame = captureVideoFrame({ pause: true });
      if (frame) openScreenshotEditor(frame);
    });

    return { node: card, kind: 'player', el };
  }

  function positionPreviewEntry(entry, rect) {
    const n = entry.node;
    if (entry.kind === 'video') {
      n.style.left = `${Math.round(rect.left)}px`;
      n.style.top = `${Math.round(rect.top)}px`;
      n.style.width = `${Math.round(rect.width)}px`;
      if (entry.isSlim) {
        n.style.height = `${Math.max(76, Math.round(rect.height))}px`;
      } else {
        n.style.minHeight = `${Math.round(rect.height)}px`;
      }
    } else if (entry.kind === 'comment') {
      n.style.left = `${Math.round(rect.left)}px`;
      n.style.top = `${Math.round(rect.top)}px`;
      n.style.width = `${Math.round(Math.min(rect.width, 680))}px`;
      n.style.maxHeight = `${Math.max(78, Math.min(Math.round(rect.height), 170))}px`;
    } else if (entry.kind === 'player') {
      n.style.left = `${Math.round(rect.left)}px`;
      n.style.top = `${Math.round(rect.top)}px`;
      n.style.width = `${Math.round(rect.width)}px`;
      n.style.height = `${Math.round(rect.height)}px`;
    }
  }

  function syncCapturePreviews() {
    if (!captureActive || !previewContainerEl) return;
    const visibleTargets = collectVisibleCaptureTargets();
    const seen = new Set();
    const videoIdsToScore = [];

    for (const target of visibleTargets) {
      seen.add(target.el);
      let entry = previewEntries.get(target.el);

      // Rebuild entry if YouTube recycled a card element for a different video
      if (entry && entry.kind === 'video' && entry.videoId !== target.videoId) {
        entry.node.remove();
        previewEntries.delete(target.el);
        entry = null;
      }

      if (!entry) {
        if (target.kind === 'video') {
          entry = createVideoPreviewNode(target.el, target.rect, target.videoId);
        } else if (target.kind === 'comment') {
          entry = createCommentPreviewNode(target.el);
        } else if (target.kind === 'player') {
          entry = createPlayerPreviewNode(target.el);
        }
        if (!entry) continue;
        previewEntries.set(target.el, entry);
        previewContainerEl.appendChild(entry.node);
      }

      positionPreviewEntry(entry, target.rect);
      if (target.kind === 'video' && target.videoId && settings.showOutlier) {
        videoIdsToScore.push(target.videoId);
      }
    }

    // Remove previews that scrolled out of view or detached
    for (const [el, entry] of previewEntries) {
      if (!seen.has(el)) {
        entry.node.remove();
        previewEntries.delete(el);
      }
    }

    if (videoIdsToScore.length) {
      requestCaptureScores(videoIdsToScore);
    }
  }

  function scheduleCapturePreviewSync() {
    if (!captureActive || previewSyncFrame !== null) return;
    previewSyncFrame = requestAnimationFrame(() => {
      previewSyncFrame = null;
      syncCapturePreviews();
    });
  }

  function enterCaptureMode() {
    hideHoverCard();
    if (modalOpen) closeModal();
    if (captureActive) return;
    captureActive = true;
    document.documentElement.classList.add('oc-capture-active');
    document.getElementById('oc-masthead-btn')?.classList.add('oc-active');

    backdropEl = document.createElement('div');
    backdropEl.id = 'oc-capture-backdrop';
    document.body.appendChild(backdropEl);

    mountPreviewLayer();
    mountCaptureBar();
    syncCapturePreviews();

    document.addEventListener('click', onCaptureOutsideClick, true);
    document.addEventListener('scroll', scheduleCapturePreviewSync, true);
    window.addEventListener('resize', scheduleCapturePreviewSync);
  }

  function exitCaptureMode() {
    if (!captureActive) return;
    captureActive = false;
    document.documentElement.classList.remove('oc-capture-active');
    document.getElementById('oc-masthead-btn')?.classList.remove('oc-active');

    if (previewSyncFrame !== null) {
      cancelAnimationFrame(previewSyncFrame);
      previewSyncFrame = null;
    }
    previewEntries.clear();
    previewHostEl?.remove();
    previewHostEl = null;
    previewShadow = null;
    previewContainerEl = null;

    backdropEl?.remove();
    backdropEl = null;
    barHostEl?.remove();
    barHostEl = null;

    document.removeEventListener('click', onCaptureOutsideClick, true);
    document.removeEventListener('scroll', scheduleCapturePreviewSync, true);
    window.removeEventListener('resize', scheduleCapturePreviewSync);
  }

  function toggleCaptureMode() {
    if (captureActive) exitCaptureMode();
    else enterCaptureMode();
  }

  function mountCaptureBar() {
    barHostEl?.remove();
    barHostEl = document.createElement('div');
    barHostEl.id = 'oc-capture-bar-host';
    barHostEl.style.cssText =
      'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:2147483646;';
    const shadow = barHostEl.attachShadow({ mode: 'open' });
    const isWatch = location.pathname === '/watch' && !!videoIdFromHref(location.href);

    shadow.innerHTML = `
      <style>
        .bar {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 7px 14px;
          border-radius: 14px;
          background: rgba(20, 20, 20, 0.94);
          border: 1px solid rgba(255, 255, 255, 0.18);
          box-shadow: 0 14px 38px rgba(0, 0, 0, 0.6);
          color: #ffffff;
          font: 500 13px/1.2 Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          backdrop-filter: blur(12px);
          cursor: default;
        }
        .eye-pill {
          width: 28px;
          height: 28px;
          border-radius: 8px;
          border: 0;
          background: #ffffff;
          color: #141414;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          flex-shrink: 0;
        }
        .eye-pill svg { width: 17px; height: 17px; }
        .hint { color: #e4e4e7; white-space: nowrap; }
        .btn {
          border: 1px solid rgba(255, 255, 255, 0.16);
          background: rgba(255, 255, 255, 0.08);
          color: #ffffff;
          padding: 6px 11px;
          border-radius: 9px;
          font: 500 12px/1 inherit;
          cursor: pointer;
          transition: background 0.14s ease;
          white-space: nowrap;
        }
        .btn:hover { background: rgba(255, 255, 255, 0.18); }
        .btn-close {
          background: transparent;
          border-color: transparent;
          color: #a1a1aa;
          padding: 5px 8px;
        }
        .btn-close:hover { color: #ffffff; background: rgba(255, 255, 255, 0.1); }
      </style>
      <div class="bar">
        <button class="eye-pill" id="oc-bar-eye" title="Exit Capture Mode">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M2.2 12s3.7-6.4 9.8-6.4S21.8 12 21.8 12s-3.7 6.4-9.8 6.4S2.2 12 2.2 12Z"/>
            <circle cx="12" cy="12" r="3.4"/>
            <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/>
          </svg>
        </button>
        <span class="hint">Select any card${isWatch ? ', comment, or video frame' : ''} to capture</span>
        ${
          isWatch
            ? `<button class="btn" id="oc-bar-tile">Current Video Tile</button>
               <button class="btn" id="oc-bar-frame">Video Frame</button>`
            : ''
        }
        <button class="btn btn-close" id="oc-bar-exit" title="Exit (Esc)">Esc ✕</button>
      </div>
    `;

    const close = (e) => {
      e.stopPropagation();
      exitCaptureMode();
    };
    shadow.getElementById('oc-bar-eye')?.addEventListener('click', close);
    shadow.getElementById('oc-bar-exit')?.addEventListener('click', close);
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

  function onCaptureOutsideClick(e) {
    if (!captureActive) return;
    const path = e.composedPath ? e.composedPath() : [e.target];
    if (
      path.some(
        (n) =>
          n === previewHostEl ||
          n === barHostEl ||
          (n instanceof Element && n.id === 'oc-masthead-btn')
      )
    ) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    exitCaptureMode();
  }

  // ---------- Exact Ostendo Floating Editor Shell (Shadow DOM) ----------

  const ICONS = {
    copy: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`,
    download: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
    bulb: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.2 1.1 2.3h5.8c.1-1.1.5-1.8 1.1-2.3A7 7 0 0 0 12 2Z"/></svg>`,
    shape: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>`,
    clock: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/></svg>`,
    eye: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.7-6.5 10-6.5S22 12 22 12s-3.7 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>`,
    outlier: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/></svg>`,
    reply: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>`,
    undo: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>`,
    trash: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>`,
  };

  function closeModal() {
    modalOpen = false;
    modalHostEl?.remove();
    modalHostEl = null;
  }

  function createFloatingShell() {
    closeModal();
    modalOpen = true;
    modalHostEl = document.createElement('div');
    modalHostEl.id = 'oc-modal-host';
    modalHostEl.style.cssText = 'position:fixed;inset:0;z-index:2147483647;';
    const shadow = modalHostEl.attachShadow({ mode: 'open' });

    shadow.innerHTML = `
      <style>
        *, *::before, *::after { box-sizing: border-box; }
        .backdrop {
          position: fixed;
          inset: 0;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 16px;
          padding: 24px;
          background: rgba(10, 10, 14, 0.68);
          backdrop-filter: blur(10px);
          font-family: Roboto, Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          color: #ffffff;
        }
        .top-actions {
          display: flex;
          align-items: center;
          justify-content: center;
          flex-wrap: wrap;
          gap: 10px;
        }
        .action-pill {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 10px 18px;
          border-radius: 12px;
          border: 1px solid rgba(255, 255, 255, 0.16);
          background: rgba(20, 20, 20, 0.92);
          color: #ffffff;
          font: 500 13.5px/1 inherit;
          cursor: pointer;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.42);
          transition: background 0.14s ease, border-color 0.14s ease, transform 0.1s ease;
        }
        .action-pill:hover {
          background: rgba(38, 38, 38, 0.96);
          border-color: rgba(255, 255, 255, 0.28);
        }
        .action-pill:active { transform: translateY(1px); }
        .action-pill svg { width: 16px; height: 16px; flex-shrink: 0; }
        .stage-row {
          display: flex;
          align-items: stretch;
          justify-content: center;
          gap: 14px;
          max-width: 96vw;
        }
        .rail {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 10px;
          padding: 4px 0;
        }
        .rail-right {
          justify-content: space-between;
        }
        .icon-btn {
          width: 40px;
          height: 40px;
          border-radius: 12px;
          border: 1px solid rgba(255, 255, 255, 0.16);
          background: rgba(20, 20, 20, 0.92);
          color: #e4e4e7;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.38);
          transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease, transform 0.1s ease;
          position: relative;
        }
        .icon-btn:hover {
          background: rgba(42, 42, 42, 0.96);
          color: #ffffff;
          border-color: rgba(255, 255, 255, 0.30);
        }
        .icon-btn.active {
          background: #ffffff;
          color: #141414;
          border-color: #ffffff;
        }
        .icon-btn.dimmed {
          opacity: 0.45;
        }
        .icon-btn:disabled {
          opacity: 0.32;
          cursor: not-allowed;
        }
        .icon-btn svg { width: 18px; height: 18px; }
        .accent-rail {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 8px;
          padding: 8px 7px;
          border-radius: 12px;
          background: rgba(20, 20, 20, 0.92);
          border: 1px solid rgba(255, 255, 255, 0.16);
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.38);
        }
        .accent-dot {
          width: 22px;
          height: 22px;
          border-radius: 50%;
          border: 2px solid rgba(255, 255, 255, 0.28);
          cursor: pointer;
          transition: transform 0.12s ease, border-color 0.12s ease, box-shadow 0.12s ease;
          padding: 0;
        }
        .accent-dot:hover { transform: scale(1.12); }
        .accent-dot.active {
          border-color: #ffffff;
          box-shadow: 0 0 0 2px rgba(255, 255, 255, 0.38);
        }
        .canvas-wrap {
          display: flex;
          align-items: center;
          justify-content: center;
          position: relative;
        }
        canvas.preview {
          max-width: min(720px, 76vw);
          max-height: 70vh;
          width: auto;
          height: auto;
          display: block;
          filter: drop-shadow(0 24px 56px rgba(0, 0, 0, 0.65));
        }
        canvas.preview.wide {
          max-width: min(980px, 84vw);
          max-height: 72vh;
        }
        canvas.preview.drawable {
          cursor: crosshair;
          touch-action: none;
        }
        .bottom-bar {
          display: flex;
          align-items: center;
          justify-content: center;
          flex-wrap: wrap;
          gap: 10px;
        }
        .seg-pill {
          display: inline-flex;
          align-items: center;
          gap: 3px;
          padding: 4px;
          border-radius: 11px;
          background: rgba(20, 20, 20, 0.92);
          border: 1px solid rgba(255, 255, 255, 0.16);
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
        }
        .seg-btn {
          border: 0;
          background: transparent;
          color: #a1a1aa;
          padding: 6px 12px;
          border-radius: 8px;
          font: 500 12.5px/1 inherit;
          cursor: pointer;
          transition: background 0.14s ease, color 0.14s ease;
        }
        .seg-btn:hover { color: #ffffff; }
        .seg-btn.active {
          background: rgba(255, 255, 255, 0.16);
          color: #ffffff;
        }
        .status-chip {
          display: inline-flex;
          align-items: center;
          gap: 7px;
          padding: 7px 12px;
          border-radius: 11px;
          background: rgba(20, 20, 20, 0.92);
          border: 1px solid rgba(255, 255, 255, 0.14);
          color: #d4d4d8;
          font-size: 12px;
          font-weight: 500;
          box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
        }
        .status-chip.clickable {
          cursor: pointer;
          color: #fde68a;
          border-color: rgba(251, 191, 36, 0.42);
        }
        .status-chip.clickable:hover {
          background: rgba(36, 30, 18, 0.95);
        }
        .draw-toolbar {
          display: inline-flex;
          align-items: center;
          gap: 10px;
          padding: 8px 14px;
          border-radius: 14px;
          background: rgba(20, 20, 20, 0.94);
          border: 1px solid rgba(255, 255, 255, 0.16);
          box-shadow: 0 10px 30px rgba(0, 0, 0, 0.5);
        }
        .draw-divider {
          width: 1px;
          height: 22px;
          background: rgba(255, 255, 255, 0.14);
        }
        .size-btn {
          width: 30px;
          height: 30px;
          border-radius: 8px;
          border: 1px solid transparent;
          background: transparent;
          color: #a1a1aa;
          font: 700 12px/1 inherit;
          cursor: pointer;
        }
        .size-btn.active {
          background: rgba(255, 255, 255, 0.16);
          color: #ffffff;
        }
        .toast {
          position: fixed;
          bottom: 24px;
          left: 50%;
          transform: translateX(-50%) translateY(10px);
          padding: 9px 16px;
          border-radius: 10px;
          background: rgba(20, 20, 20, 0.95);
          border: 1px solid rgba(255, 255, 255, 0.18);
          color: #ffffff;
          font: 600 12.5px/1 inherit;
          box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
          opacity: 0;
          pointer-events: none;
          transition: opacity 0.16s ease, transform 0.16s ease;
        }
        .toast.show {
          opacity: 1;
          transform: translateX(-50%) translateY(0);
        }
      </style>
      <div class="backdrop" id="oc-backdrop">
        <div class="top-actions">
          <button class="action-pill" id="oc-copy-btn" type="button">
            ${ICONS.copy}
            <span>Copy To Clipboard</span>
          </button>
          <button class="action-pill" id="oc-download-btn" type="button">
            ${ICONS.download}
            <span>Download Image</span>
          </button>
        </div>

        <div class="stage-row">
          <div class="rail rail-left" id="oc-left-rail"></div>
          <div class="canvas-wrap">
            <canvas class="preview" id="oc-canvas"></canvas>
          </div>
          <div class="rail rail-right" id="oc-right-rail"></div>
        </div>

        <div class="bottom-bar" id="oc-bottom-bar"></div>
        <div class="toast" id="oc-toast"></div>
      </div>
    `;

    shadow.getElementById('oc-backdrop').addEventListener('click', (e) => {
      if (e.target.id === 'oc-backdrop') closeModal();
    });

    document.body.appendChild(modalHostEl);

    const canvas = shadow.getElementById('oc-canvas');
    const leftRail = shadow.getElementById('oc-left-rail');
    const rightRail = shadow.getElementById('oc-right-rail');
    const bottomBar = shadow.getElementById('oc-bottom-bar');
    const copyBtn = shadow.getElementById('oc-copy-btn');
    const downloadBtn = shadow.getElementById('oc-download-btn');
    const toastEl = shadow.getElementById('oc-toast');

    let toastTimer = null;
    function showToast(msg, isError = false) {
      toastEl.textContent = msg;
      toastEl.style.borderColor = isError ? 'rgba(239,68,68,0.6)' : 'rgba(255,255,255,0.2)';
      toastEl.classList.add('show');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2000);
    }

    async function copyCanvas() {
      try {
        const blob = await OstendoRenderer.canvasToBlob(canvas);
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
        const label = copyBtn.querySelector('span');
        const prev = label.textContent;
        label.textContent = 'Copied!';
        showToast('Copied PNG to clipboard');
        if (settings.dismissAfterExport) {
          setTimeout(closeModal, 350);
        } else {
          setTimeout(() => {
            if (label.isConnected) label.textContent = prev;
          }, 1400);
        }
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
        if (settings.dismissAfterExport) {
          setTimeout(closeModal, 350);
        }
      } catch (err) {
        showToast(`Download failed: ${err.message}`, true);
      }
    }

    return { shadow, canvas, leftRail, rightRail, bottomBar, copyBtn, downloadBtn, copyCanvas, downloadCanvas };
  }

  function renderStatusChip(chip, outlier) {
    if (!chip) return;
    chip.classList.remove('clickable');
    chip.onclick = null;
    if (!outlier || outlier.status === 'loading') {
      chip.textContent = 'Calculating outlier…';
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
        ? `No baseline (${outlier.sample || 0}/3 mature ${outlier.format === 'short' ? 'Shorts' : 'vids'})`
        : 'Outlier unavailable';
      return;
    }
    const scoreTxt = OutlierMath.formatScore(outlier.score, outlier.cachedAt);
    const medTxt = outlier.median != null ? `vs ${OutlierMath.formatCompact(outlier.median)} med` : '';
    const dotCol = OutlierMath.tierStyle(outlier.score).bg;
    chip.innerHTML = `<span style="width:8px;height:8px;border-radius:50%;background:${dotCol};display:inline-block;"></span><b>${scoreTxt}</b><span>${medTxt}</span>`;
  }

  // ---------- 1. Floating Ostendo Thumbnail Tile Editor ----------

  async function openTileEditor(initialData) {
    const shell = createFloatingShell();
    const state = {
      variant: settings.variant || 'full',
      themeBase: settings.themeBase || 'dark',
      themeAccent: settings.themeAccent || 'neutral',
      showDuration: settings.showDuration !== false,
      metaMode: settings.metaMode || 'views',
      showOutlier: settings.showOutlier !== false,
      outlierStyle: settings.outlierStyle || 'compact',
      exportResolution: settings.exportResolution || 'M',
    };

    const cardData = {
      ...initialData,
      thumbnailDataUrl: null,
      outlier: initialData.videoId
        ? scoreCache.get(initialData.videoId) || { status: 'loading' }
        : { status: 'unavailable', score: null },
    };

    // Left rail: Ostendo Lightbulb (Dark/Light) + 5 accent color dots
    const bulbBtn = document.createElement('button');
    bulbBtn.type = 'button';
    bulbBtn.className = 'icon-btn';
    bulbBtn.innerHTML = ICONS.bulb;
    bulbBtn.title = 'Switch Dark / Light theme';
    bulbBtn.addEventListener('click', () => {
      state.themeBase = state.themeBase === 'dark' ? 'light' : 'dark';
      updateSettingsPatch({ themeBase: state.themeBase });
      syncUI();
      rerender();
    });

    const accentRail = document.createElement('div');
    accentRail.className = 'accent-rail';
    const accentBtns = OstendoThemes.ACCENT_OPTIONS.map((opt) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'accent-dot';
      dot.dataset.accent = opt.id;
      dot.addEventListener('click', () => {
        state.themeAccent = opt.id;
        updateSettingsPatch({ themeAccent: opt.id });
        syncUI();
        rerender();
      });
      accentRail.appendChild(dot);
      return { opt, dot };
    });

    shell.leftRail.append(bulbBtn, accentRail);

    // Right rail: Ostendo Shape (Full/Slim), Clock (Length), Eye (Views/Age/None), Outlier Spark
    const shapeBtn = document.createElement('button');
    shapeBtn.type = 'button';
    shapeBtn.className = 'icon-btn';
    shapeBtn.innerHTML = ICONS.shape;
    shapeBtn.title = 'Toggle Full / Slim shape';
    shapeBtn.addEventListener('click', () => {
      state.variant = state.variant === 'slim' ? 'full' : 'slim';
      updateSettingsPatch({ variant: state.variant });
      syncUI();
      rerender();
    });

    const clockBtn = document.createElement('button');
    clockBtn.type = 'button';
    clockBtn.className = 'icon-btn';
    clockBtn.innerHTML = ICONS.clock;
    clockBtn.title = 'Show / Hide video length';
    clockBtn.addEventListener('click', () => {
      state.showDuration = !state.showDuration;
      updateSettingsPatch({ showDuration: state.showDuration });
      syncUI();
      rerender();
    });

    const META_CYCLE = ['views', 'age', 'both', 'none'];
    const eyeBtn = document.createElement('button');
    eyeBtn.type = 'button';
    eyeBtn.className = 'icon-btn';
    eyeBtn.innerHTML = ICONS.eye;
    eyeBtn.title = 'Cycle highlight: Views → Age → Both → None';
    eyeBtn.addEventListener('click', () => {
      const idx = META_CYCLE.indexOf(state.metaMode);
      state.metaMode = META_CYCLE[(idx + 1) % META_CYCLE.length];
      updateSettingsPatch({ metaMode: state.metaMode });
      syncUI();
      rerender();
    });

    const outlierBtn = document.createElement('button');
    outlierBtn.type = 'button';
    outlierBtn.className = 'icon-btn';
    outlierBtn.innerHTML = ICONS.outlier;
    outlierBtn.title = 'Cycle Outlier badge: Compact → Detailed → Hidden';
    outlierBtn.addEventListener('click', () => {
      if (!state.showOutlier) {
        state.showOutlier = true;
        state.outlierStyle = 'compact';
      } else if (state.outlierStyle === 'compact') {
        state.outlierStyle = 'detailed';
      } else {
        state.showOutlier = false;
      }
      updateSettingsPatch({ showOutlier: state.showOutlier, outlierStyle: state.outlierStyle });
      syncUI();
      rerender();
    });

    shell.rightRail.append(shapeBtn, clockBtn, eyeBtn, outlierBtn);

    // Bottom bar: Ostendo Thumb | Tile toggle + Outlier status chip
    const modeSeg = document.createElement('div');
    modeSeg.className = 'seg-pill';
    modeSeg.innerHTML = `
      <button class="seg-btn" data-mode="raw" type="button">Thumb</button>
      <button class="seg-btn" data-mode="tile" type="button">Tile</button>
    `;
    let lastTileVariant = state.variant === 'raw' ? 'full' : state.variant;
    modeSeg.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.mode === 'raw') {
          if (state.variant !== 'raw') lastTileVariant = state.variant;
          state.variant = 'raw';
        } else {
          state.variant = lastTileVariant;
        }
        updateSettingsPatch({ variant: state.variant });
        syncUI();
        rerender();
      });
    });

    const statusChip = document.createElement('div');
    statusChip.className = 'status-chip';
    shell.bottomBar.append(modeSeg, statusChip);

    function syncUI() {
      const isRaw = state.variant === 'raw';
      shell.leftRail.style.visibility = isRaw ? 'hidden' : 'visible';
      shell.rightRail.style.visibility = isRaw ? 'hidden' : 'visible';

      bulbBtn.classList.toggle('active', state.themeBase === 'light');
      for (const { opt, dot } of accentBtns) {
        dot.style.background = state.themeBase === 'light' ? opt.dotLight : opt.dotDark;
        dot.title = `${state.themeBase === 'light' ? 'Light' : 'Dark'} – ${
          state.themeBase === 'light' ? opt.nameLight : opt.nameDark
        }`;
        dot.classList.toggle('active', state.themeAccent === opt.id);
      }

      shapeBtn.classList.toggle('active', state.variant === 'slim');
      shapeBtn.title = `Shape: ${state.variant === 'slim' ? 'Slim' : 'Full'} (click to switch)`;

      clockBtn.classList.toggle('dimmed', !state.showDuration);
      clockBtn.title = `Video length: ${state.showDuration ? 'Shown' : 'Hidden'}`;

      eyeBtn.classList.toggle('dimmed', state.metaMode === 'none');
      eyeBtn.title = `Highlight: ${state.metaMode.toUpperCase()} (click to cycle)`;

      outlierBtn.classList.toggle('dimmed', !state.showOutlier);
      outlierBtn.classList.toggle('active', state.showOutlier && state.outlierStyle === 'detailed');
      outlierBtn.title = state.showOutlier
        ? `Outlier badge: ${state.outlierStyle === 'detailed' ? 'Detailed' : 'Compact'} (click to cycle)`
        : 'Outlier badge: Hidden (click to enable)';

      modeSeg.querySelectorAll('.seg-btn').forEach((b) => {
        b.classList.toggle('active', isRaw ? b.dataset.mode === 'raw' : b.dataset.mode === 'tile');
      });
    }

    const rerender = () => {
      if (!modalOpen) return;
      renderStatusChip(statusChip, cardData.outlier);
      OstendoRenderer.renderTileCard(shell.canvas, cardData, {
        ...state,
        themeId: OstendoThemes.resolveThemeId(state.themeBase, state.themeAccent),
      });
    };

    syncUI();
    rerender();

    shell.copyBtn.addEventListener('click', shell.copyCanvas);
    shell.downloadBtn.addEventListener('click', () => {
      const id = cardData.videoId || 'youtube-tile';
      shell.downloadCanvas(`ostendo-outlier-${id}-${state.variant}.png`);
    });

    const [thumbRes, outlierRes] = await Promise.all([
      bg({ type: 'fetchThumbnail', videoId: cardData.videoId, fallbackUrl: cardData.thumbnailUrl }),
      cardData.videoId ? bg({ type: 'cardOutlier', videoId: cardData.videoId }) : Promise.resolve(null),
    ]);

    if (!modalOpen) return;
    if (thumbRes?.ok && thumbRes.data?.dataUrl) {
      cardData.thumbnailDataUrl = thumbRes.data.dataUrl;
    }
    if (outlierRes?.ok && outlierRes.data) {
      const od = outlierRes.data;
      cardData.outlier = od;
      if (od.status === 'ready' || od.status === 'no_baseline') {
        scoreCache.set(cardData.videoId, od);
      }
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

  // ---------- 2. Floating Ostendo Comment Tile Editor ----------

  async function openCommentEditor(initialData) {
    const shell = createFloatingShell();
    const state = {
      commentTheme: settings.commentTheme || 'dark',
      showReply: settings.showReply !== false && !!initialData.reply,
      showOutlier: settings.showOutlier !== false,
      metaMode: settings.metaMode || 'age',
      exportResolution: settings.exportResolution || 'M',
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

    // Left rail: Lightbulb (Dark / Light)
    const bulbBtn = document.createElement('button');
    bulbBtn.type = 'button';
    bulbBtn.className = 'icon-btn';
    bulbBtn.innerHTML = ICONS.bulb;
    bulbBtn.title = 'Switch Dark / Light comment theme';
    bulbBtn.addEventListener('click', () => {
      state.commentTheme = state.commentTheme === 'dark' ? 'light' : 'dark';
      updateSettingsPatch({ commentTheme: state.commentTheme });
      syncUI();
      rerender();
    });
    shell.leftRail.append(bulbBtn);

    // Right rail: Eye (header metric), Reply (toggle 1st reply), Outlier Spark
    const META_CYCLE = ['age', 'views', 'none'];
    const eyeBtn = document.createElement('button');
    eyeBtn.type = 'button';
    eyeBtn.className = 'icon-btn';
    eyeBtn.innerHTML = ICONS.eye;
    eyeBtn.title = 'Cycle header metric: Age → Views → None';
    eyeBtn.addEventListener('click', () => {
      const idx = META_CYCLE.indexOf(state.metaMode);
      state.metaMode = META_CYCLE[(idx + 1) % META_CYCLE.length];
      syncUI();
      rerender();
    });

    const replyBtn = document.createElement('button');
    replyBtn.type = 'button';
    replyBtn.className = 'icon-btn';
    replyBtn.innerHTML = ICONS.reply;
    replyBtn.disabled = !initialData.reply;
    replyBtn.title = initialData.reply
      ? 'Show / Hide 1st reply'
      : 'Expand replies on YouTube first to include a reply';
    replyBtn.addEventListener('click', () => {
      if (!initialData.reply) return;
      state.showReply = !state.showReply;
      updateSettingsPatch({ showReply: state.showReply });
      syncUI();
      rerender();
    });

    const outlierBtn = document.createElement('button');
    outlierBtn.type = 'button';
    outlierBtn.className = 'icon-btn';
    outlierBtn.innerHTML = ICONS.outlier;
    outlierBtn.title = 'Show / Hide video outlier indicator';
    outlierBtn.addEventListener('click', () => {
      state.showOutlier = !state.showOutlier;
      updateSettingsPatch({ showOutlier: state.showOutlier });
      syncUI();
      rerender();
    });

    shell.rightRail.append(eyeBtn, replyBtn, outlierBtn);

    const statusChip = document.createElement('div');
    statusChip.className = 'status-chip';
    shell.bottomBar.append(statusChip);

    function syncUI() {
      bulbBtn.classList.toggle('active', state.commentTheme === 'light');
      eyeBtn.classList.toggle('dimmed', state.metaMode === 'none');
      replyBtn.classList.toggle('dimmed', !state.showReply);
      outlierBtn.classList.toggle('dimmed', !state.showOutlier);
    }

    const rerender = () => {
      if (!modalOpen) return;
      renderStatusChip(statusChip, commentData.video?.outlier);
      OstendoRenderer.renderCommentCard(shell.canvas, commentData, state);
    };

    syncUI();
    rerender();

    shell.copyBtn.addEventListener('click', shell.copyCanvas);
    shell.downloadBtn.addEventListener('click', () => {
      const id = commentData.video?.videoId || 'youtube';
      shell.downloadCanvas(`ostendo-comment-${id}.png`);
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

  // ---------- 3. Floating Ostendo Video Screenshot + Drawing Editor ----------

  async function openScreenshotEditor(frameData) {
    const shell = createFloatingShell();
    shell.canvas.classList.add('wide', 'drawable');

    const strokes = [];
    let activeStroke = null;
    let brushColor = OstendoThemes.BRUSH_COLORS[0].hex;
    let brushSize = OstendoThemes.BRUSH_SIZES[1].px;

    const toolbar = document.createElement('div');
    toolbar.className = 'draw-toolbar';

    const colorDots = OstendoThemes.BRUSH_COLORS.map((c) => {
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'accent-dot';
      dot.style.background = c.hex;
      dot.title = c.name;
      dot.addEventListener('click', () => {
        brushColor = c.hex;
        syncUI();
      });
      toolbar.appendChild(dot);
      return { c, dot };
    });

    const d1 = document.createElement('div');
    d1.className = 'draw-divider';
    toolbar.appendChild(d1);

    const sizeBtns = OstendoThemes.BRUSH_SIZES.map((s) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'size-btn';
      btn.textContent = s.name;
      btn.title = `Brush size: ${s.name}`;
      btn.addEventListener('click', () => {
        brushSize = s.px;
        syncUI();
      });
      toolbar.appendChild(btn);
      return { s, btn };
    });

    const d2 = document.createElement('div');
    d2.className = 'draw-divider';
    toolbar.appendChild(d2);

    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'icon-btn';
    undoBtn.style.cssText = 'width:32px;height:32px;border-radius:8px;box-shadow:none;';
    undoBtn.innerHTML = ICONS.undo;
    undoBtn.title = 'Undo last stroke';
    undoBtn.addEventListener('click', () => {
      strokes.pop();
      rerender();
    });

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'icon-btn';
    clearBtn.style.cssText = 'width:32px;height:32px;border-radius:8px;box-shadow:none;';
    clearBtn.innerHTML = ICONS.trash;
    clearBtn.title = 'Clear drawing';
    clearBtn.addEventListener('click', () => {
      strokes.length = 0;
      rerender();
    });

    toolbar.append(undoBtn, clearBtn);
    shell.bottomBar.append(toolbar);

    function syncUI() {
      colorDots.forEach(({ c, dot }) => dot.classList.toggle('active', c.hex === brushColor));
      sizeBtns.forEach(({ s, btn }) => btn.classList.toggle('active', s.px === brushSize));
    }

    const rerender = () => {
      if (!modalOpen) return;
      OstendoRenderer.renderVideoScreenshot(shell.canvas, frameData, strokes);
    };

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

    syncUI();
    rerender();

    shell.copyBtn.addEventListener('click', shell.copyCanvas);
    shell.downloadBtn.addEventListener('click', () => {
      const id = frameData.videoId || 'youtube-frame';
      shell.downloadCanvas(`ostendo-frame-${id}.png`);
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

  function videoAnchorCount(el) {
    const ids = new Set();
    for (const a of el.querySelectorAll(VIDEO_LINK)) {
      const id = videoIdFromHref(a.getAttribute('href'));
      if (id) ids.add(id);
    }
    return ids.size;
  }

  function findFeedCard(a) {
    const known = a.closest(CARD_SEL);
    if (known) return known;
    let el = a.parentElement;
    for (let i = 0; el && i < 8; i++, el = el.parentElement) {
      if (videoAnchorCount(el) > 1) return null;
      if (AGE_RE.test(el.textContent) || VIEWS_RE.test(el.textContent)) return el;
    }
    return null;
  }

  function makeFeedBadge(r, cls, id) {
    const el = document.createElement('div');
    el.dataset.videoId = id;
    badgeResults.set(el, r);
    if (r === undefined) {
      el.className = `${cls} yto-loading`;
      el.textContent = 'Loading…';
      el.dataset.loading = 'true';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-busy', 'true');
      el.setAttribute('aria-label', 'Loading outlier score');
      return el;
    }
    el.tabIndex = 0;
    if (r?.score == null) {
      el.className = `${cls} yto-unavailable`;
      el.textContent = r?.format ? 'No baseline' : 'No score';
      if (!r?.format) {
        el.title = 'Video or channel data is unavailable.';
      } else if (r.median === 0) {
        el.title = 'The channel median is zero views, so a multiplier cannot be calculated.';
      } else {
        const format = r.format === 'short' ? 'Shorts' : 'long-form uploads';
        el.title = `A comparison needs at least 3 ${format} from this channel that are at least 2 days old. Found ${r.sample || 0}.`;
      }
      el.setAttribute('aria-label', `${el.textContent}. ${el.title}`);
      return el;
    }
    el.className = `${cls} yto-${OutlierMath.tier(r.score)}`;
    el.textContent = OutlierMath.formatScore(r.score, r.cachedAt);
    if (r.cachedAt) {
      el.dataset.cached = 'true';
      el.title = `Cached score from ${new Date(r.cachedAt).toLocaleString()}. Refreshing…`;
    } else {
      el.title = r.median
        ? `${el.textContent} outlier (${OutlierMath.formatCompact(r.views)} views vs ${OutlierMath.formatCompact(r.median)} median). Hover for details or capture.`
        : `${el.textContent} outlier. Hover for details or capture.`;
    }
    el.setAttribute('aria-label', `${el.textContent} outlier. Hover or focus for video performance.`);
    return el;
  }

  // Language-independent metadata target lookup (supports 2026 camelCase YouTube DOM,
  // legacy #metadata-line, and multilingual text/aria-label fallback).
  function findFeedMetaTarget(card, a) {
    if (!card) return null;
    // 1. Exact 2026 YouTube lockup last metadata part (e.g. "1d ago" / "il y a 1 j")
    const lastPart = card.querySelector('.ytContentMetadataViewModelMetadataTextLastPart');
    if (lastPart && !a.contains(lastPart) && !lastPart.closest('[class^="yto-"]')) {
      return lastPart;
    }

    // 2. Last non-empty metadata text item in structural metadata rows
    const metaItems = [...card.querySelectorAll(META_ROW_SEL)].filter(
      (el) =>
        !a.contains(el) &&
        !el.closest('[class^="yto-"], #video-title, h3') &&
        cleanText(el).length > 0
    );
    if (metaItems.length) {
      return metaItems[metaItems.length - 1];
    }

    // 3. Multilingual text + aria-label fallback
    const walker = document.createTreeWalker(card, NodeFilter.SHOW_TEXT);
    let age = null;
    let views = null;
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const p = n.parentElement;
      if (!p || a.contains(p) || p.closest('[class^="yto-"], #video-title, h3')) continue;
      const t = n.textContent.trim();
      const label = p.getAttribute('aria-label') || '';
      const probe = `${t} ${label}`;
      if (!t || t.length > 44) continue;
      if (AGE_RE.test(probe)) age = p;
      else if (VIEWS_RE.test(probe)) views = p;
    }
    return age || views;
  }

  function findFeedTitleTarget(card, a) {
    if (a.matches(TITLE_LINK)) return a;
    if (!card) return null;
    return (
      card.querySelector('#video-title') ||
      card.querySelector('#video-title-link') ||
      card.querySelector('.ytLockupMetadataViewModelTitle') ||
      card.querySelector('h3 a') ||
      card.querySelector('h3')
    );
  }

  function applyFeedBadge(a, id, card) {
    if (a.closest(PREVIEW_EXCLUDE_SEL)) return;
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
      return;
    }
    // Never mutate a thumbnail anchor's CSS position or inject children into it —
    // doing so breaks YouTube's inline hover video preview and thumbnail click navigation.
    const titleTarget = findFeedTitleTarget(card, a);
    if (titleTarget) {
      titleTarget.insertAdjacentElement('afterend', makeFeedBadge(r, 'yto-inline', id));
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
      if (!a.isConnected || a.closest(PREVIEW_EXCLUDE_SEL)) continue;
      const id = videoIdFromHref(a.getAttribute('href'));
      if (!id) continue;
      const card = findFeedCard(a);
      if (!card) continue;
      if (!cards.has(card)) cards.set(card, { card });
      const item = cards.get(card);
      if (a.matches(TITLE_LINK)) item.title = { a, id };
      else item.thumbnail = { a, id };
      if (visible.has(a)) item.visible = true;
    }

    for (const { card, title, thumbnail, visible: onScreen } of cards.values()) {
      const video = title || thumbnail;
      const anchor = title?.id === video.id ? title.a : video.a;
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
    if (captureActive) scheduleCapturePreviewSync();
    if (!settings.showFeedBadges || feedDisabled) return;
    const anchors = new Set(
      [...document.querySelectorAll(VIDEO_LINK)].filter(
        (a) =>
          !a.closest(PREVIEW_EXCLUDE_SEL) &&
          (a.querySelector('img, yt-image, yt-thumbnail-view-model') ||
            (a.matches(TITLE_LINK) && a.closest(CARD_SEL)))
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

  // ---------- Outlier Hover / Focus Performance Card (Before Capturing) ----------

  let hoverHost = null;
  let hoverRoot = null;
  let hoverCardEl = null;
  let hoverCurrent = null; // { element, id, data }
  let hoverOpenTimer = null;
  let hoverCloseTimer = null;
  let hoverGen = 0;
  const hoverHistoryCache = new Map();

  function findHoverBadgeTarget(node) {
    if (!(node instanceof Element)) return null;
    const badge = node.closest('.yto-badge, .yto-chip, .yto-inline');
    const id = badge?.dataset.loading ? null : badge?.dataset.videoId;
    return ID_RE.test(id || '') ? { element: badge, id } : null;
  }

  function hideHoverCard() {
    clearTimeout(hoverOpenTimer);
    clearTimeout(hoverCloseTimer);
    hoverGen++;
    hoverCurrent = null;
    if (hoverHost) hoverHost.style.display = 'none';
  }

  function deferHideHoverCard() {
    clearTimeout(hoverCloseTimer);
    hoverCloseTimer = setTimeout(hideHoverCard, 220);
  }

  function positionHoverCard() {
    if (!hoverHost || !hoverCardEl || !hoverCurrent?.element?.isConnected) return hideHoverCard();
    const r = hoverCurrent.element.getBoundingClientRect();
    const box = hoverCardEl.getBoundingClientRect();
    if (r.bottom < 0 || r.top > window.innerHeight) return hideHoverCard();
    hoverHost.style.left = `${Math.max(12, Math.min(r.left, window.innerWidth - box.width - 12))}px`;
    const below = r.bottom + 8;
    const above = r.top - box.height - 8;
    const top = below + box.height <= window.innerHeight ? below : above;
    hoverHost.style.top = `${Math.max(12, Math.min(top, window.innerHeight - box.height - 12))}px`;
  }

  function renderHoverChartSvg(container, points) {
    const geom = OutlierMath.historyGeometry(points, 316, 92);
    if (geom.points.length < 2) {
      container.hidden = true;
      return;
    }
    const first = geom.points[0];
    const last = geom.points[geom.points.length - 1];
    const delta = last.views - first.views;
    const fmtTime = (t) =>
      new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const dots =
      geom.points.length <= 24
        ? geom.points
            .map(
              (p) =>
                `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="2.6" fill="#5b9bff" stroke="#151b26" stroke-width="1.2"/>`
            )
            .join('')
        : '';

    container.hidden = false;
    container.innerHTML = `
      <div class="chart-wrap">
        <svg viewBox="0 0 316 92" preserveAspectRatio="none" role="img" aria-label="Observed views over time">
          <defs>
            <linearGradient id="oc-area-grad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#5b9bff" stop-opacity="0.35"/>
              <stop offset="100%" stop-color="#5b9bff" stop-opacity="0"/>
            </linearGradient>
          </defs>
          <path d="${geom.areaPath}" fill="url(#oc-area-grad)"/>
          <path d="${geom.path}" fill="none" stroke="#5b9bff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
          ${dots}
        </svg>
        <div class="chart-caption">
          ${geom.points.length} samples · ${fmtTime(first.t)} – ${fmtTime(last.t)} · ${delta >= 0 ? '+' : ''}${OutlierMath.formatCompact(delta)} views
        </div>
      </div>
    `;
  }

  function ensureHoverCard() {
    if (hoverHost) return;
    hoverHost = document.createElement('div');
    hoverHost.id = 'oc-hover-host';
    hoverHost.style.cssText = 'position:fixed;z-index:2147483645;display:none;';
    hoverRoot = hoverHost.attachShadow({ mode: 'open' });
    hoverRoot.innerHTML = `
      <style>
        :host { all: initial; color-scheme: dark; }
        * { box-sizing: border-box; }
        article {
          width: min(368px, calc(100vw - 24px));
          font: 13px/1.45 Roboto, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
          color: #e9edf5;
          background: #14171f;
          border: 1px solid rgba(255, 255, 255, 0.14);
          border-radius: 14px;
          padding: 15px;
          box-shadow: 0 16px 48px rgba(0, 0, 0, 0.65);
        }
        [hidden] { display: none !important; }
        .eyebrow {
          font-size: 10px;
          font-weight: 700;
          letter-spacing: 0.9px;
          color: #9ca3af;
          text-transform: uppercase;
          margin-bottom: 6px;
        }
        h2 {
          font-size: 14px;
          font-weight: 600;
          line-height: 1.35;
          margin: 0 22px 6px 0;
          color: #ffffff;
        }
        #close {
          float: right;
          border: 0;
          background: none;
          color: #9ca3af;
          cursor: pointer;
          font-size: 18px;
          line-height: 1;
          padding: 0 2px;
        }
        #close:hover { color: #ffffff; }
        .summary {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 8px;
          margin: 10px 0;
        }
        .metric {
          padding: 9px 10px;
          background: rgba(255, 255, 255, 0.05);
          border: 1px solid rgba(255, 255, 255, 0.06);
          border-radius: 9px;
        }
        .metric strong {
          display: block;
          font-size: 17px;
          font-weight: 700;
          line-height: 1.2;
        }
        .metric span {
          font-size: 10.5px;
          color: #9ca3af;
        }
        p {
          margin: 7px 0;
          color: #aeb8c9;
          font-size: 11.5px;
          line-height: 1.45;
        }
        #collection {
          padding: 8px 10px;
          background: rgba(255, 255, 255, 0.04);
          border-radius: 8px;
          color: #cbd5e1;
        }
        .chart-wrap {
          margin: 10px 0 4px;
          padding: 8px 8px 6px;
          background: rgba(0, 0, 0, 0.25);
          border-radius: 9px;
          border: 1px solid rgba(255, 255, 255, 0.06);
        }
        .chart-wrap svg {
          width: 100%;
          height: 92px;
          display: block;
        }
        .chart-caption {
          margin-top: 4px;
          font-size: 10px;
          color: #94a3b8;
        }
        #freshness { font-size: 10.5px; color: #7e8a9c; }
        .actions {
          display: flex;
          gap: 8px;
          margin-top: 12px;
        }
        .btn {
          flex: 1;
          cursor: pointer;
          border: 1px solid rgba(255, 255, 255, 0.14);
          border-radius: 9px;
          padding: 8px 11px;
          font: 600 12px/1 inherit;
          background: rgba(255, 255, 255, 0.07);
          color: #f4f4f5;
          transition: background 0.14s ease;
        }
        .btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.15); }
        .btn-primary {
          background: #ffffff;
          color: #141414;
          border-color: #ffffff;
        }
        .btn-primary:hover:not(:disabled) { background: #e4e4e7; }
        .btn:disabled { opacity: 0.55; cursor: default; }
        #status { font-size: 11px; color: #9ca3af; min-height: 0; }
      </style>
      <article role="dialog" aria-label="Video outlier performance">
        <button id="close" aria-label="Close performance card">×</button>
        <div class="eyebrow">Outlier Collector · Video Performance</div>
        <h2 id="title"></h2>
        <div id="summary" class="summary" hidden>
          <div class="metric"><strong id="views"></strong><span>Current views</span></div>
          <div class="metric"><strong id="age"></strong><span>Video age</span></div>
          <div class="metric"><strong id="score"></strong><span>Own-format outlier</span></div>
          <div class="metric"><strong id="engagement"></strong><span>Public engagement</span></div>
        </div>
        <p id="comparison"></p>
        <p id="collection"></p>
        <div id="chart" hidden></div>
        <p id="freshness"></p>
        <div class="actions">
          <button id="capture" class="btn btn-primary" type="button">Capture Card</button>
          <button id="track" class="btn" type="button">Track hourly</button>
        </div>
        <p id="status" role="status"></p>
      </article>
    `;
    hoverCardEl = hoverRoot.querySelector('article');
    hoverRoot.getElementById('close').addEventListener('click', hideHoverCard);

    hoverRoot.getElementById('capture').addEventListener('click', () => {
      const target = hoverCurrent;
      if (!target) return;
      const domCard = target.element.closest(CARD_SEL);
      const isWatchChip = target.element.classList.contains('yto-chip');
      let extracted;
      if (isWatchChip) {
        extracted = extractWatchPageVideo();
      } else if (domCard) {
        extracted = extractVideoCard(domCard);
      } else {
        const v = target.data?.video;
        extracted = {
          videoId: target.id,
          title: v?.title || 'Untitled Video',
          channelName: v?.channelTitle || '',
          verified: false,
          thumbnailUrl: v?.thumb || `https://i.ytimg.com/vi/${target.id}/maxresdefault.jpg`,
          durationText: v?.durationText || '',
          viewsText: v?.views != null ? `${OutlierMath.formatCompact(v.views)} views` : '',
          ageText: v?.publishedAt ? OutlierMath.formatRelativeAge(v.publishedAt) : '',
        };
      }
      hideHoverCard();
      openTileEditor(extracted);
    });

    hoverRoot.getElementById('track').addEventListener('click', async () => {
      const id = hoverCurrent?.id;
      const ticket = hoverGen;
      const btn = hoverRoot.getElementById('track');
      if (!id) return;
      btn.disabled = true;
      const res = await bg({ type: 'track', id });
      if (ticket !== hoverGen) return;
      if (!res?.ok) {
        btn.disabled = false;
        hoverRoot.getElementById('status').textContent = res?.error || 'Could not enable tracking.';
        return;
      }
      hoverHistoryCache.delete(id);
      btn.textContent = 'Tracking hourly';
      hoverRoot.getElementById('collection').textContent =
        'Tracking hourly · new observations are recorded while Chrome is running.';
      hoverRoot.getElementById('status').textContent = 'Hourly view tracking enabled.';
    });

    hoverHost.addEventListener('pointerenter', () => clearTimeout(hoverCloseTimer));
    hoverHost.addEventListener('pointerleave', deferHideHoverCard);
    hoverRoot.addEventListener('focusin', () => clearTimeout(hoverCloseTimer));
    hoverRoot.addEventListener('focusout', () =>
      setTimeout(() => {
        if (!hoverRoot.activeElement) deferHideHoverCard();
      }, 0)
    );
    document.body.append(hoverHost);
  }

  function renderHoverPerformance(d) {
    const video = d.video;
    const now = Date.now();
    const ageMs = now - Date.parse(video.publishedAt);
    const age = Number.isFinite(ageMs)
      ? ageMs < 0
        ? 'Scheduled'
        : ageMs < 3600000
        ? `${Math.floor(ageMs / 60000)} min`
        : ageMs < 86400000
        ? `${Math.floor(ageMs / 3600000)} hr`
        : `${Math.floor(ageMs / 86400000)} days`
      : '—';
    const engagement =
      video.views > 0 && Number.isFinite(video.likes) && Number.isFinite(video.comments)
        ? ((video.likes + video.comments) / video.views) * 100
        : null;

    hoverRoot.getElementById('title').textContent = video.title || 'Untitled Video';
    hoverRoot.getElementById('views').textContent = OutlierMath.formatCompact(video.views) || '—';
    hoverRoot.getElementById('age').textContent = age;

    const scoreEl = hoverRoot.getElementById('score');
    scoreEl.textContent = d.score == null ? '—' : `${d.score >= 10 ? Math.round(d.score) : d.score.toFixed(1)}×`;
    scoreEl.style.color = d.score != null ? OutlierMath.tierStyle(d.score).bg : '#e9edf5';

    hoverRoot.getElementById('engagement').textContent =
      engagement == null ? '—' : `${engagement.toFixed(2)}%`;
    hoverRoot.getElementById('summary').hidden = false;

    const format = d.format === 'short' ? 'Shorts' : 'long-form videos';
    hoverRoot.getElementById('comparison').textContent = d.baselineUnavailable
      ? 'Channel comparison is temporarily unavailable.'
      : d.median == null
      ? `No baseline: fewer than 3 mature ${format} in this channel’s sample.`
      : `Compared with ${OutlierMath.formatCompact(d.median)} median views from this channel’s latest ${d.sample} ${format} at least 2 days old.`;

    const points = OutlierMath.normalizeHistory(d.snapshots);
    const hasHistory = points.length > 1 && points[points.length - 1].t - points[0].t >= 60000;
    const chartEl = hoverRoot.getElementById('chart');
    if (hasHistory) renderHoverChartSvg(chartEl, points);
    else chartEl.hidden = true;

    const next =
      Number.isFinite(d.nextCheckAt) && d.nextCheckAt > now
        ? `next check in ~${Math.ceil((d.nextCheckAt - now) / 60000)} min`
        : 'hourly checks';
    hoverRoot.getElementById('collection').textContent = d.tracked
      ? `${hasHistory ? 'Tracking hourly' : 'Collecting history'} · ${next} while Chrome is running.`
      : 'Not tracking yet. Click Track hourly to collect view growth over time.';
    hoverRoot.getElementById('freshness').textContent = Number.isFinite(video.fetchedAt)
      ? `Observed ${new Date(video.fetchedAt).toLocaleString()}`
      : '';

    const trackBtn = hoverRoot.getElementById('track');
    trackBtn.disabled = !!d.tracked;
    trackBtn.textContent = d.tracked ? 'Tracking hourly' : 'Track hourly';
  }

  async function showHoverCard(target) {
    if (captureActive || modalOpen) return;
    clearTimeout(hoverCloseTimer);
    ensureHoverCard();
    hoverCurrent = { ...target, data: null };
    const ticket = ++hoverGen;
    hoverHost.style.display = 'block';
    hoverRoot.getElementById('title').textContent = 'Loading video performance…';
    hoverRoot.getElementById('summary').hidden = true;
    hoverRoot.getElementById('chart').hidden = true;
    for (const id of ['comparison', 'collection', 'freshness', 'status']) {
      hoverRoot.getElementById(id).textContent = '';
    }
    hoverRoot.getElementById('track').disabled = true;
    positionHoverCard();

    try {
      let d = hoverHistoryCache.get(target.id);
      if (!d || Date.now() - d.cachedAt > 60000) {
        const res = await bg({ type: 'history', id: target.id });
        if (!res?.ok) throw new Error(res?.error || 'Unable to load video performance');
        d = { ...res.data, cachedAt: Date.now() };
        hoverHistoryCache.set(target.id, d);
        if (hoverHistoryCache.size > 100) {
          hoverHistoryCache.delete(hoverHistoryCache.keys().next().value);
        }
      }
      if (ticket !== hoverGen || !target.element.isConnected || captureActive || modalOpen) return;
      const live = findHoverBadgeTarget(target.element);
      if (live?.id !== target.id) return hideHoverCard();
      hoverCurrent.data = d;
      renderHoverPerformance(d);
      positionHoverCard();
    } catch (e) {
      if (ticket === hoverGen) {
        hoverRoot.getElementById('title').textContent = 'Video performance unavailable';
        hoverRoot.getElementById('status').textContent =
          e.message === 'NO_KEY' ? 'Add your YouTube API key in extension settings.' : e.message;
        positionHoverCard();
      }
    }
  }

  function requestHoverCard(target) {
    if (captureActive || modalOpen || !settings.showFeedBadges) return;
    clearTimeout(hoverCloseTimer);
    clearTimeout(hoverOpenTimer);
    if (hoverCurrent?.id === target.id) return;
    if (hoverCurrent) hideHoverCard();
    hoverOpenTimer = setTimeout(() => showHoverCard(target), 320);
  }

  document.addEventListener('pointerover', (e) => {
    const t = findHoverBadgeTarget(e.target);
    if (t) requestHoverCard(t);
  });
  document.addEventListener('pointerout', (e) => {
    const from = findHoverBadgeTarget(e.target);
    const to = findHoverBadgeTarget(e.relatedTarget);
    if (from && from.id !== to?.id) {
      clearTimeout(hoverOpenTimer);
      deferHideHoverCard();
    }
  });
  document.addEventListener('focusin', (e) => {
    const t = findHoverBadgeTarget(e.target);
    if (t) requestHoverCard(t);
  });
  document.addEventListener('focusout', (e) => {
    if (findHoverBadgeTarget(e.target)) deferHideHoverCard();
  });
  window.addEventListener(
    'scroll',
    () => {
      if (hoverCurrent) positionHoverCard();
    },
    true
  );
  window.addEventListener('resize', () => {
    if (hoverCurrent) positionHoverCard();
  });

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
        } else if (hoverCurrent) {
          hideHoverCard();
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
      refreshCaptureOutlierBadges();
      return;
    }
    if (message?.type === 'toggleCaptureMode') {
      toggleCaptureMode();
      sendResponse({ ok: true, active: captureActive });
      return;
    }
    if (message?.type === 'captureWatchTile') {
      hideHoverCard();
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
      hideHoverCard();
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

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.tracked || Object.keys(changes).some((k) => k.startsWith('h:')))) {
      hoverHistoryCache.clear();
    }
    if (changes.settings?.newValue) {
      settings = normalizeSettings(changes.settings.newValue);
      updateMastheadTooltip();
      syncFeedBadgesState();
      if (!settings.showFeedBadges) hideHoverCard();
      if (captureActive) {
        applyPreviewThemeVars();
        refreshCaptureOutlierBadges();
      }
    }
    if (changes.apiKey) {
      scoreCache.clear();
      hoverHistoryCache.clear();
      feedDisabled = false;
      captureNoKey = false;
      if (settings.showFeedBadges) {
        clearFeedBadges();
        scheduleScan();
      }
      if (captureActive) scheduleCapturePreviewSync();
    }
  });

  new MutationObserver((mutations) => {
    const relevant = mutations.some((m) => {
      const t = m.target instanceof Element ? m.target : m.target?.parentElement;
      if (!t) return false;
      if (t.closest(PREVIEW_EXCLUDE_SEL)) return false;
      if (
        t.closest(
          '[class^="yto-"], #oc-hover-host, #oc-modal-host, #oc-preview-layer-host, #oc-capture-bar-host'
        )
      ) {
        return false;
      }
      return true;
    });
    if (relevant) scheduleScan();
  }).observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
  window.addEventListener('yt-navigate-finish', () => {
    hideHoverCard();
    if (captureActive) exitCaptureMode();
    scheduleScan();
  });

  loadSettings();
  ensureMastheadButton();
  scheduleScan();
})();
