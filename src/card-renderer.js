// Exact Ostendo-style HTML5 Canvas card renderer:
// - Full Tile (vertical, ~1.18:1, transparent rounded corners, ambient thumbnail glow,
//   16:9 rounded thumbnail, frosted duration pill, Roboto Medium 2-line title,
//   rounded bottom metadata pill with Channel Name + Verified checkmark + Highlight metric + Outlier Indicator)
// - Slim Tile (horizontal, ~4.2:1, left 35.5% 16:9 thumbnail, right 2-line title + rounded metadata pill + Outlier Indicator)
// - Raw Thumbnail (pure highest-res thumbnail)
// - Comment Card (embedded Slim Tile video header + hairline divider + circular avatar + @handle + comment + indented 1st reply)
// - Video Frame Screenshot (rounded dark frame + smooth freehand annotations)
(() => {
  const FONT_FAMILY = 'Roboto, Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif';

  function loadImage(src) {
    return new Promise((resolve) => {
      if (!src) return resolve(null);
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
  }

  function roundedRectPath(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function drawCoverImage(ctx, img, x, y, w, h, radius = 0) {
    ctx.save();
    if (radius > 0) {
      roundedRectPath(ctx, x, y, w, h, radius);
      ctx.clip();
    } else {
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
    }
    if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
      const srcRatio = img.naturalWidth / img.naturalHeight;
      const dstRatio = w / h;
      let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
      if (srcRatio > dstRatio) {
        sw = img.naturalHeight * dstRatio;
        sx = (img.naturalWidth - sw) / 2;
      } else {
        sh = img.naturalWidth / dstRatio;
        sy = (img.naturalHeight - sh) / 2;
      }
      ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
    } else {
      ctx.fillStyle = '#242424';
      ctx.fillRect(x, y, w, h);
    }
    ctx.restore();
  }

  // Replicates Ostendo's ambient thumbnail glow overlay:
  // blurred + oversaturated thumbnail faded vertically from 0.28 alpha at top to 0 at bottom.
  function drawAmbientGlow(ctx, thumbImg, cardW, cardH, cardRadius) {
    if (!thumbImg || !thumbImg.naturalWidth) return;
    const off = document.createElement('canvas');
    off.width = Math.max(1, Math.round(cardW));
    off.height = Math.max(1, Math.round(cardH));
    const octx = off.getContext('2d');

    octx.save();
    octx.filter = 'blur(36px) brightness(0.85) saturate(3.6)';
    const scale = 1.45;
    const dw = cardW * scale;
    const dh = cardH * scale;
    octx.drawImage(thumbImg, (cardW - dw) / 2, (cardH - dh) / 2 - cardH * 0.1, dw, dh);
    octx.restore();

    // Vertical fade mask matching Ostendo's linear-gradient(rgba(0,0,0,0.3), rgba(0,0,0,0))
    octx.globalCompositeOperation = 'destination-in';
    const maskGrad = octx.createLinearGradient(0, 0, 0, cardH);
    maskGrad.addColorStop(0, 'rgba(0, 0, 0, 0.30)');
    maskGrad.addColorStop(0.75, 'rgba(0, 0, 0, 0.08)');
    maskGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    octx.fillStyle = maskGrad;
    octx.fillRect(0, 0, cardW, cardH);

    ctx.save();
    roundedRectPath(ctx, 0, 0, cardW, cardH, cardRadius);
    ctx.clip();
    ctx.drawImage(off, 0, 0, cardW, cardH);
    ctx.restore();
  }

  function drawAvatar(ctx, img, cx, cy, radius, fallbackName = '?') {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    if (img && img.naturalWidth > 0) {
      ctx.drawImage(img, cx - radius, cy - radius, radius * 2, radius * 2);
    } else {
      ctx.fillStyle = '#3f3f46';
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
      ctx.fillStyle = '#ffffff';
      ctx.font = `600 ${Math.round(radius * 0.95)}px ${FONT_FAMILY}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const letter = String(fallbackName || '?').replace(/^@/, '').trim().charAt(0).toUpperCase() || '?';
      ctx.fillText(letter, cx, cy + 0.5);
    }
    ctx.restore();
  }

  function drawVerifiedCheck(ctx, cx, cy, r, color) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();

    // Checkmark cutout
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = Math.max(1.4, r * 0.28);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.42, cy + r * 0.04);
    ctx.lineTo(cx - r * 0.1, cy + r * 0.36);
    ctx.lineTo(cx + r * 0.46, cy - r * 0.3);
    ctx.stroke();
    ctx.restore();
  }

  function wrapLines(ctx, text, maxWidth, maxLines = Infinity) {
    const rawParagraphs = String(text || '').replace(/\r\n/g, '\n').split('\n');
    const lines = [];
    for (const para of rawParagraphs) {
      if (!para.trim()) {
        if (lines.length && lines.length < maxLines) lines.push('');
        continue;
      }
      const words = para.split(/\s+/);
      let current = '';
      for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (ctx.measureText(candidate).width <= maxWidth) {
          current = candidate;
        } else {
          if (current) {
            lines.push(current);
            if (lines.length >= maxLines) return truncateLastLine(ctx, lines, maxWidth);
          }
          if (ctx.measureText(word).width > maxWidth) {
            let chunk = '';
            for (const ch of word) {
              if (ctx.measureText(chunk + ch).width > maxWidth && chunk) {
                lines.push(chunk);
                if (lines.length >= maxLines) return truncateLastLine(ctx, lines, maxWidth);
                chunk = ch;
              } else {
                chunk += ch;
              }
            }
            current = chunk;
          } else {
            current = word;
          }
        }
      }
      if (current) {
        lines.push(current);
        if (lines.length >= maxLines) return truncateLastLine(ctx, lines, maxWidth);
      }
    }
    return lines;
  }

  function truncateLastLine(ctx, lines, maxWidth) {
    const out = [...lines];
    let last = out[out.length - 1] || '';
    if (ctx.measureText(last + '…').width <= maxWidth) {
      out[out.length - 1] = last.replace(/[.,;:\s]+$/, '') + '…';
      return out;
    }
    while (last.length > 1 && ctx.measureText(last + '…').width > maxWidth) {
      last = last.slice(0, -1);
    }
    out[out.length - 1] = last.replace(/[.,;:\s]+$/, '') + '…';
    return out;
  }

  function truncateSingleLine(ctx, text, maxWidth) {
    const str = String(text || '');
    if (maxWidth <= 0) return '';
    if (ctx.measureText(str).width <= maxWidth) return str;
    let out = str;
    while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) {
      out = out.slice(0, -1);
    }
    return out.trimEnd() + '…';
  }

  // Ostendo's bottom-right frosted duration pill inside thumbnail
  function drawDurationPill(ctx, durationText, thumbX, thumbY, thumbW, thumbH, theme, scaleFactor = 1) {
    if (!durationText) return;
    ctx.save();
    const fontSize = Math.round(16 * scaleFactor);
    const padX = Math.round(9 * scaleFactor);
    const padY = Math.round(6 * scaleFactor);
    const margin = Math.round(6 * scaleFactor);
    const radius = Math.round(9 * scaleFactor);

    ctx.font = `600 ${fontSize}px ${FONT_FAMILY}`;
    const textW = ctx.measureText(durationText).width;
    const pillW = textW + padX * 2;
    const pillH = fontSize + padY * 2;
    const px = thumbX + thumbW - pillW - margin;
    const py = thumbY + thumbH - pillH - margin;

    roundedRectPath(ctx, px, py, pillW, pillH, radius);
    ctx.fillStyle = theme.durationBg;
    ctx.fill();

    ctx.fillStyle = theme.durationColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(durationText, px + pillW / 2, py + pillH / 2 + 0.5);
    ctx.restore();
  }

  // Outlier Tracker badge styled cleanly to sit inside Ostendo's bottom metadata pill bar.
  function measureOutlierBadge(ctx, outlier, options = {}) {
    if (!outlier || outlier.status === 'no_key' || outlier.status === 'hidden') return null;
    const compact = options.style !== 'detailed';
    const fontSize = options.fontSize || 15;
    const height = options.height || 26;
    const padX = options.padX || 9;

    if (outlier.status === 'loading') {
      const label = '…';
      ctx.save();
      ctx.font = `700 ${fontSize}px ${FONT_FAMILY}`;
      const w = ctx.measureText(label).width + padX * 2;
      ctx.restore();
      return {
        kind: 'loading',
        primary: label,
        secondary: '',
        width: w,
        height,
        fontSize,
        padX,
        style: { bg: '#3f3f46', fg: '#e4e4e7' },
      };
    }

    if (outlier.score == null) {
      const label = outlier.format ? 'No baseline' : 'No score';
      ctx.save();
      ctx.font = `600 ${Math.max(11, fontSize - 2)}px ${FONT_FAMILY}`;
      const w = ctx.measureText(label).width + padX * 2;
      ctx.restore();
      return {
        kind: 'unavailable',
        primary: label,
        secondary: '',
        width: w,
        height,
        fontSize: Math.max(11, fontSize - 2),
        padX,
        style: OutlierMath.tierStyle(null),
      };
    }

    const scoreText = OutlierMath.formatScore(outlier.score, outlier.cachedAt);
    const secondary = !compact && outlier.median != null ? `• ${OutlierMath.formatCompact(outlier.median)}` : '';

    ctx.save();
    ctx.font = `700 ${fontSize}px ${FONT_FAMILY}`;
    const primaryW = ctx.measureText(scoreText).width;
    let secondaryW = 0;
    if (secondary) {
      ctx.font = `500 ${Math.max(10, fontSize - 2)}px ${FONT_FAMILY}`;
      secondaryW = 5 + ctx.measureText(secondary).width;
    }
    ctx.restore();

    return {
      kind: 'score',
      score: outlier.score,
      primary: scoreText,
      secondary,
      primaryW,
      width: padX + primaryW + secondaryW + padX,
      height,
      fontSize,
      padX,
      style: OutlierMath.tierStyle(outlier.score),
    };
  }

  function drawOutlierBadge(ctx, spec, x, y) {
    if (!spec) return;
    ctx.save();
    const { width: w, height: h, style, fontSize, padX } = spec;
    const radius = Math.min(7, h / 2);

    roundedRectPath(ctx, x, y, w, h, radius);
    ctx.fillStyle = style.bg;
    ctx.fill();

    const midY = y + h / 2;
    if (spec.kind === 'score') {
      ctx.fillStyle = style.fg;
      ctx.font = `700 ${fontSize}px ${FONT_FAMILY}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(spec.primary, x + padX, midY + 0.5);

      if (spec.secondary) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
        ctx.font = `500 ${Math.max(10, fontSize - 2)}px ${FONT_FAMILY}`;
        ctx.fillText(spec.secondary, x + padX + spec.primaryW + 5, midY + 0.5);
      }
    } else {
      ctx.fillStyle = style.fg;
      ctx.font = `600 ${fontSize}px ${FONT_FAMILY}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(spec.primary, x + w / 2, midY + 0.5);
    }
    ctx.restore();
  }

  function highlightMetricText(video, metaMode) {
    if (metaMode === 'none') return '';
    const views = video.viewsText || (video.views != null ? `${OutlierMath.formatCompact(video.views)} views` : '');
    const age = video.ageText || (video.publishedAt ? OutlierMath.formatRelativeAge(video.publishedAt) : '');
    if (metaMode === 'age') return age || views;
    if (metaMode === 'both') return [views, age].filter(Boolean).join(' • ');
    return views || age;
  }

  // Draws Ostendo's signature bottom rounded pill bar:
  // [ Channel Name (✓)             Highlight Metric   [Outlier Badge] ]
  function drawMetadataPill(ctx, rect, data, theme, opts) {
    const { x, y, w, h, radius, padX, fontSize, badgeH, badgeFont, showOutlier, outlierStyle, metaMode } = opts;

    roundedRectPath(ctx, rect.x, rect.y, rect.w, rect.h, radius);
    ctx.fillStyle = theme.pillBg;
    ctx.fill();

    const midY = rect.y + rect.h / 2;
    let rightEdge = rect.x + rect.w - padX;

    // 1. Integrated Outlier Indicator badge on the far right of the metadata pill
    const outlierData = showOutlier ? data.outlier : null;
    let badgeSpec = outlierData
      ? measureOutlierBadge(ctx, outlierData, {
          style: outlierStyle,
          fontSize: badgeFont,
          height: badgeH,
          padX: Math.max(6, Math.round(badgeFont * 0.55)),
        })
      : null;

    // Auto-compact if detailed badge would crowd a Slim pill
    if (badgeSpec && badgeSpec.width > rect.w * 0.42 && outlierStyle === 'detailed') {
      badgeSpec = measureOutlierBadge(ctx, outlierData, {
        style: 'compact',
        fontSize: badgeFont,
        height: badgeH,
        padX: Math.max(6, Math.round(badgeFont * 0.55)),
      });
    }

    if (badgeSpec) {
      const bx = rightEdge - badgeSpec.width;
      const by = midY - badgeSpec.height / 2;
      drawOutlierBadge(ctx, badgeSpec, bx, by);
      rightEdge = bx - Math.round(padX * 0.9);
    }

    // 2. Highlight Metric (Views / Age) next to the Outlier badge
    const metricText = highlightMetricText(data, metaMode);
    if (metricText) {
      ctx.save();
      ctx.font = `500 ${fontSize}px ${FONT_FAMILY}`;
      ctx.fillStyle = theme.metaColor;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const maxMetricW = Math.max(0, (rightEdge - (rect.x + padX)) * 0.55);
      const renderedMetric = truncateSingleLine(ctx, metricText, maxMetricW);
      if (renderedMetric) {
        ctx.fillText(renderedMetric, rightEdge, midY + 0.5);
        rightEdge -= ctx.measureText(renderedMetric).width + Math.round(padX * 1.1);
      }
      ctx.restore();
    }

    // 3. Channel Name + optional YouTube verified checkmark on the left
    const leftX = rect.x + padX;
    const checkSpace = data.verified ? fontSize * 1.15 : 0;
    const maxChannelW = Math.max(24, rightEdge - leftX - checkSpace);

    ctx.save();
    ctx.font = `500 ${fontSize}px ${FONT_FAMILY}`;
    ctx.fillStyle = theme.metaColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const chLabel = truncateSingleLine(ctx, data.channelName || '', maxChannelW);
    if (chLabel) {
      ctx.fillText(chLabel, leftX, midY + 0.5);
      if (data.verified) {
        const chW = ctx.measureText(chLabel).width;
        drawVerifiedCheck(ctx, leftX + chW + fontSize * 0.55, midY, fontSize * 0.38, theme.metaColor);
      }
    }
    ctx.restore();
  }

  // ---------- 1. THUMBNAIL TILE CARD (Exact Ostendo Proportions) ----------
  async function renderTileCard(canvas, data, options = {}) {
    const scale = options.scale || OstendoThemes.getExportScale(options.exportResolution || 'M');
    const variant = options.variant || 'full'; // 'full' | 'slim' | 'raw'
    const theme = OstendoThemes.getTileTheme(
      options.themeId || OstendoThemes.resolveThemeId(options.themeBase, options.themeAccent)
    );
    const showDuration = options.showDuration !== false;
    const metaMode = options.metaMode || 'views';
    const showOutlier = options.showOutlier !== false;
    const outlierStyle = options.outlierStyle || 'compact';

    const thumbImg = await loadImage(data.thumbnailDataUrl || data.thumbnailUrl);

    // RAW variant: pure highest-resolution thumbnail
    if (variant === 'raw') {
      const w = thumbImg?.naturalWidth || 1280;
      const h = thumbImg?.naturalHeight || 720;
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      drawCoverImage(ctx, thumbImg, 0, 0, w, h, 0);
      return { width: w, height: h };
    }

    if (variant === 'slim') {
      return renderSlimTile(canvas, {
        scale,
        theme,
        data,
        thumbImg,
        showDuration,
        metaMode,
        showOutlier,
        outlierStyle,
      });
    }

    return renderFullTile(canvas, {
      scale,
      theme,
      data,
      thumbImg,
      showDuration,
      metaMode,
      showOutlier,
      outlierStyle,
    });
  }

  // Exact Ostendo Full Tile proportions (scaled cleanly from 300x255 base -> 500x425 logical):
  // Outer radius: 24px, Padding: 12px, Inner thumb radius: 12px, Title: 23.5px Roboto Medium (2 lines),
  // Bottom rounded pill bar: height 42px, radius 12px.
  function renderFullTile(canvas, p) {
    const { scale, theme, data, thumbImg, showDuration, metaMode, showOutlier, outlierStyle } = p;
    const cardW = 500;
    const pad = 12;
    const outerR = 24;
    const innerR = 12;
    const thumbW = cardW - pad * 2; // 476
    const thumbH = Math.round((thumbW * 9) / 16); // 268
    const gapAfterThumb = 14;
    const titleFont = 23.5;
    const titleLineH = 30;
    const titleBlockH = titleLineH * 2; // exact 2lh matching Ostendo
    const gapBeforePill = 16;
    const pillH = 44;
    const cardH = pad + thumbH + gapAfterThumb + titleBlockH + gapBeforePill + pillH + pad; // 434

    canvas.width = Math.round(cardW * scale);
    canvas.height = Math.round(cardH * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);

    // 1. Rounded card surface (transparent outside corners, matching Ostendo PNG export!)
    roundedRectPath(ctx, 0, 0, cardW, cardH, outerR);
    ctx.fillStyle = theme.cardBg;
    ctx.fill();

    // 2. Subtle ambient thumbnail glow overlay inside the card
    drawAmbientGlow(ctx, thumbImg, cardW, cardH, outerR);

    // 3. Crisp 1px inner border
    ctx.save();
    roundedRectPath(ctx, 0.5, 0.5, cardW - 1, cardH - 1, outerR);
    ctx.strokeStyle = theme.cardBorder;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // 4. Rounded 16:9 thumbnail
    drawCoverImage(ctx, thumbImg, pad, pad, thumbW, thumbH, innerR);

    if (showDuration && data.durationText) {
      drawDurationPill(ctx, data.durationText, pad, pad, thumbW, thumbH, theme, 1);
    }

    // 5. Video Title (Roboto Medium, 2 lines, left aligned)
    const titleX = pad + 4;
    const titleY = pad + thumbH + gapAfterThumb;
    const titleMaxW = thumbW - 8;
    ctx.save();
    ctx.font = `500 ${titleFont}px ${FONT_FAMILY}`;
    ctx.fillStyle = theme.titleColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const titleLines = wrapLines(ctx, data.title || 'Untitled Video', titleMaxW, 2);
    titleLines.forEach((line, i) => {
      ctx.fillText(line, titleX, titleY + i * titleLineH);
    });
    ctx.restore();

    // 6. Ostendo Bottom Metadata Pill + Integrated Outlier Indicator
    const pillY = titleY + titleBlockH + gapBeforePill;
    drawMetadataPill(
      ctx,
      { x: pad, y: pillY, w: thumbW, h: pillH },
      data,
      theme,
      {
        radius: innerR,
        padX: 12,
        fontSize: 19.5,
        badgeH: 28,
        badgeFont: 15,
        showOutlier,
        outlierStyle,
        metaMode,
      }
    );

    return { width: cardW, height: cardH };
  }

  // Exact Ostendo Slim Tile proportions (scaled cleanly from 300x71.3 base -> 540x128 logical):
  // Horizontal row: left 16:9 thumbnail (~35.5% width = 192x108), right 2-line title + bottom rounded pill bar.
  function renderSlimTile(canvas, p) {
    const { scale, theme, data, thumbImg, showDuration, metaMode, showOutlier, outlierStyle } = p;
    const cardW = 540;
    const pad = 10;
    const gap = 13;
    const outerR = 19;
    const innerR = 10;
    const thumbW = 192;
    const thumbH = 108; // exact 16:9
    const cardH = thumbH + pad * 2; // 128

    canvas.width = Math.round(cardW * scale);
    canvas.height = Math.round(cardH * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);

    // 1. Rounded card surface
    roundedRectPath(ctx, 0, 0, cardW, cardH, outerR);
    ctx.fillStyle = theme.cardBg;
    ctx.fill();

    // 2. Ambient thumbnail glow
    drawAmbientGlow(ctx, thumbImg, cardW, cardH, outerR);

    // 3. Inner 1px border
    ctx.save();
    roundedRectPath(ctx, 0.5, 0.5, cardW - 1, cardH - 1, outerR);
    ctx.strokeStyle = theme.cardBorder;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // 4. Left 16:9 Thumbnail
    drawCoverImage(ctx, thumbImg, pad, pad, thumbW, thumbH, innerR);
    if (showDuration && data.durationText) {
      drawDurationPill(ctx, data.durationText, pad, pad, thumbW, thumbH, theme, 0.72);
    }

    // 5. Right column: 2-line title + bottom metadata pill
    const colX = pad + thumbW + gap;
    const colW = cardW - pad - colX;

    ctx.save();
    ctx.font = `500 17.5px ${FONT_FAMILY}`;
    ctx.fillStyle = theme.titleColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const titleLines = wrapLines(ctx, data.title || 'Untitled Video', colW - 2, 2);
    titleLines.forEach((line, i) => {
      ctx.fillText(line, colX + 2, pad + 3 + i * 22);
    });
    ctx.restore();

    const pillH = 34;
    const pillY = pad + thumbH - pillH;
    drawMetadataPill(
      ctx,
      { x: colX, y: pillY, w: colW, h: pillH },
      data,
      theme,
      {
        radius: 9,
        padX: 10,
        fontSize: 15,
        badgeH: 23,
        badgeFont: 12.5,
        showOutlier,
        outlierStyle,
        metaMode,
      }
    );

    return { width: cardW, height: cardH };
  }

  // ---------- 2. COMMENT CARD (Exact Ostendo Comment Tile Layout) ----------
  async function renderCommentCard(canvas, data, options = {}) {
    const scale = options.scale || OstendoThemes.getExportScale(options.exportResolution || 'M');
    const theme = OstendoThemes.getCommentTheme(options.commentTheme || 'dark');
    const showReply = options.showReply !== false && !!data.reply;
    const showOutlier = options.showOutlier !== false;
    const metaMode = options.metaMode || 'age';

    const [authorImg, replyImg, videoThumbImg] = await Promise.all([
      loadImage(data.authorAvatarDataUrl || data.authorAvatarUrl),
      loadImage(showReply ? (data.reply.authorAvatarDataUrl || data.reply.authorAvatarUrl) : null),
      loadImage(data.video?.thumbnailDataUrl || data.video?.thumbnailUrl),
    ]);

    const cardW = 560;
    const pad = 16;
    const outerR = 20;

    // Embedded Slim Tile header dimensions
    const miniW = 152;
    const miniH = 86;
    const headerH = miniH + pad * 2;

    const probe = document.createElement('canvas').getContext('2d');
    const avatarR = 20;
    const cBodyX = pad + avatarR * 2 + 13;
    const cBodyMaxW = cardW - cBodyX - pad;

    probe.font = `400 17px ${FONT_FAMILY}`;
    const commentLines = wrapLines(probe, data.text || '', cBodyMaxW, 12);
    const commentLineH = 24;
    const mainCommentH = Math.max(avatarR * 2, 24 + Math.max(1, commentLines.length) * commentLineH);

    // Optional indented 1st reply directly beneath comment text column (exact Ostendo layout)
    let replyLines = [];
    let replyH = 0;
    const replyAvatarR = 17;
    const replyBodyX = cBodyX + replyAvatarR * 2 + 12;
    const replyBodyMaxW = cardW - replyBodyX - pad;
    if (showReply) {
      probe.font = `400 16px ${FONT_FAMILY}`;
      replyLines = wrapLines(probe, data.reply.text || '', replyBodyMaxW, 7);
      replyH = Math.max(replyAvatarR * 2, 22 + Math.max(1, replyLines.length) * 22);
    }

    const cardH = headerH + 1 + pad + mainCommentH + (showReply ? 18 + replyH : 0) + pad + 4;

    canvas.width = Math.round(cardW * scale);
    canvas.height = Math.round(cardH * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);

    // 1. Card background + subtle ambient glow from video thumbnail
    roundedRectPath(ctx, 0, 0, cardW, cardH, outerR);
    ctx.fillStyle = theme.cardBg;
    ctx.fill();
    drawAmbientGlow(ctx, videoThumbImg, cardW, headerH + 40, outerR);

    ctx.save();
    roundedRectPath(ctx, 0.5, 0.5, cardW - 1, cardH - 1, outerR);
    ctx.strokeStyle = theme.cardBorder;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // 2. Top Embedded Slim Tile Video Header
    drawCoverImage(ctx, videoThumbImg, pad, pad, miniW, miniH, 10);

    const hColX = pad + miniW + 14;
    const hColW = cardW - pad - hColX;
    ctx.save();
    ctx.font = `500 16.5px ${FONT_FAMILY}`;
    ctx.fillStyle = theme.titleColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const vTitleLines = wrapLines(ctx, data.video?.title || 'YouTube Video', hColW, 2);
    vTitleLines.forEach((line, i) => {
      ctx.fillText(line, hColX, pad + 2 + i * 21);
    });
    ctx.restore();

    const hPillH = 30;
    drawMetadataPill(
      ctx,
      { x: hColX, y: pad + miniH - hPillH, w: hColW, h: hPillH },
      data.video || {},
      theme,
      {
        radius: 8,
        padX: 9,
        fontSize: 13.5,
        badgeH: 21,
        badgeFont: 11.5,
        showOutlier,
        outlierStyle: 'compact',
        metaMode,
      }
    );

    // 3. Full-width hairline divider (matching Ostendo Comment Tile)
    ctx.save();
    ctx.strokeStyle = theme.dividerColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, headerH + 0.5);
    ctx.lineTo(cardW, headerH + 0.5);
    ctx.stroke();
    ctx.restore();

    // 4. Main Comment
    const cY = headerH + 1 + pad;
    drawAvatar(ctx, authorImg, pad + avatarR, cY + avatarR, avatarR, data.author);

    ctx.save();
    ctx.font = `500 14.5px ${FONT_FAMILY}`;
    ctx.fillStyle = theme.authorColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const authorLabel = data.author || '@user';
    ctx.fillText(authorLabel, cBodyX, cY);
    if (data.isOwner || data.verified) {
      const aw = ctx.measureText(authorLabel).width;
      drawVerifiedCheck(ctx, cBodyX + aw + 9, cY + 7.5, 5.5, theme.authorColor);
    }

    ctx.font = `400 17px ${FONT_FAMILY}`;
    ctx.fillStyle = theme.textColor;
    commentLines.forEach((line, i) => {
      ctx.fillText(line, cBodyX, cY + 24 + i * commentLineH);
    });
    ctx.restore();

    // 5. Optional Indented 1st Reply
    if (showReply) {
      const rY = cY + mainCommentH + 18;
      drawAvatar(ctx, replyImg, cBodyX + replyAvatarR, rY + replyAvatarR, replyAvatarR, data.reply.author);

      ctx.save();
      ctx.font = `500 13.5px ${FONT_FAMILY}`;
      ctx.fillStyle = theme.authorColor;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const rAuthor = data.reply.author || '@reply';
      ctx.fillText(rAuthor, replyBodyX, rY);
      if (data.reply.isOwner || data.reply.verified) {
        const raw = ctx.measureText(rAuthor).width;
        drawVerifiedCheck(ctx, replyBodyX + raw + 8, rY + 7, 5, theme.authorColor);
      }

      ctx.font = `400 16px ${FONT_FAMILY}`;
      ctx.fillStyle = theme.textColor;
      replyLines.forEach((line, i) => {
        ctx.fillText(line, replyBodyX, rY + 22 + i * 22);
      });
      ctx.restore();
    }

    return { width: cardW, height: cardH };
  }

  // ---------- 3. VIDEO SCREENSHOT + ANNOTATIONS (Ostendo Rounded Frame) ----------
  async function renderVideoScreenshot(canvas, data, strokes = []) {
    const img = await loadImage(data.frameDataUrl);
    const frameW = img?.naturalWidth || data.width || 1280;
    const frameH = img?.naturalHeight || data.height || 720;
    const pad = Math.round(frameW * 0.012);
    const outerR = Math.round(frameW * 0.022);
    const innerR = Math.round(frameW * 0.013);
    const w = frameW + pad * 2;
    const h = frameH + pad * 2;

    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');

    // Ostendo sleek dark rounded frame around the video screenshot
    roundedRectPath(ctx, 0, 0, w, h, outerR);
    ctx.fillStyle = 'rgb(20, 20, 20)';
    ctx.fill();

    ctx.save();
    roundedRectPath(ctx, 0.5, 0.5, w - 1, h - 1, outerR);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = Math.max(1, Math.round(frameW / 640));
    ctx.stroke();
    ctx.restore();

    drawCoverImage(ctx, img, pad, pad, frameW, frameH, innerR);

    // Draw smooth freehand annotation strokes clipped to the video frame
    ctx.save();
    roundedRectPath(ctx, pad, pad, frameW, frameH, innerR);
    ctx.clip();
    for (const stroke of strokes) {
      if (!stroke.points?.length) continue;
      ctx.save();
      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      ctx.lineWidth = (stroke.size || 8) * (frameW / 960);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (stroke.points.length === 1) {
        const p = stroke.points[0];
        ctx.beginPath();
        ctx.arc(pad + p.x * frameW, pad + p.y * frameH, ctx.lineWidth / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(pad + stroke.points[0].x * frameW, pad + stroke.points[0].y * frameH);
        for (let i = 1; i < stroke.points.length - 1; i++) {
          const p0 = stroke.points[i];
          const p1 = stroke.points[i + 1];
          const midX = pad + ((p0.x + p1.x) / 2) * frameW;
          const midY = pad + ((p0.y + p1.y) / 2) * frameH;
          ctx.quadraticCurveTo(pad + p0.x * frameW, pad + p0.y * frameH, midX, midY);
        }
        const last = stroke.points[stroke.points.length - 1];
        ctx.lineTo(pad + last.x * frameW, pad + last.y * frameH);
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();

    return { width: w, height: h };
  }

  function canvasToBlob(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not export image blob.'));
      }, 'image/png');
    });
  }

  const api = {
    renderTileCard,
    renderCommentCard,
    renderVideoScreenshot,
    canvasToBlob,
  };

  globalThis.OstendoRenderer = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
