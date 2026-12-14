// High-DPI HTML5 Canvas renderer for Ostendo-style YouTube Thumbnail Tiles (Full, Slim, Raw),
// Comment Cards (Light/Dark + optional 1 reply), and Annotated Video Screenshots,
// with integrated Outlier Tracker performance indicators.
(() => {
  const FONT_FAMILY = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';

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
      ctx.fillStyle = '#1f2430';
      ctx.fillRect(x, y, w, h);
    }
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
      const grad = ctx.createLinearGradient(cx - radius, cy - radius, cx + radius, cy + radius);
      grad.addColorStop(0, '#4f46e5');
      grad.addColorStop(1, '#7c3aed');
      ctx.fillStyle = grad;
      ctx.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 ${Math.round(radius * 0.95)}px ${FONT_FAMILY}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const letter = String(fallbackName || '?').replace(/^@/, '').trim().charAt(0).toUpperCase() || '?';
      ctx.fillText(letter, cx, cy + 1);
    }
    ctx.restore();
  }

  function drawGradientBackdrop(ctx, width, height, colors) {
    const grad = ctx.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, colors[0]);
    grad.addColorStop(1, colors[1]);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Subtle top-left studio glow for depth
    const glow = ctx.createRadialGradient(
      width * 0.18,
      height * 0.12,
      10,
      width * 0.18,
      height * 0.12,
      Math.max(width, height) * 0.8
    );
    glow.addColorStop(0, 'rgba(255, 255, 255, 0.10)');
    glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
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
            if (lines.length >= maxLines) {
              return truncateLastLine(ctx, lines, maxWidth);
            }
          }
          // Break single very long tokens if needed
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
        if (lines.length >= maxLines) {
          return truncateLastLine(ctx, lines, maxWidth);
        }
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
    if (ctx.measureText(str).width <= maxWidth) return str;
    let out = str;
    while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) {
      out = out.slice(0, -1);
    }
    return out.trimEnd() + '…';
  }

  function drawDurationPill(ctx, durationText, thumbX, thumbY, thumbW, thumbH, theme) {
    if (!durationText) return;
    ctx.save();
    ctx.font = `700 12px ${FONT_FAMILY}`;
    const textW = ctx.measureText(durationText).width;
    const padX = 7;
    const pillH = 22;
    const pillW = textW + padX * 2;
    const px = thumbX + thumbW - pillW - 10;
    const py = thumbY + thumbH - pillH - 10;

    roundedRectPath(ctx, px, py, pillW, pillH, 6);
    ctx.fillStyle = theme.durationBg;
    ctx.fill();

    ctx.fillStyle = theme.durationColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(durationText, px + pillW / 2, py + pillH / 2 + 0.5);
    ctx.restore();
  }

  // Draws the Outlier Tracker indicator pill on the final card and returns its rendered width.
  function measureOutlierPill(ctx, outlier, options = {}) {
    if (!outlier || outlier.status === 'no_key' || outlier.status === 'hidden') {
      return null;
    }
    const compact = options.style === 'compact';
    const fontSize = options.fontSize || 12;
    const pillH = options.height || 26;
    const padX = options.padX || 10;

    if (outlier.status === 'loading') {
      const label = 'Outlier…';
      ctx.save();
      ctx.font = `700 ${fontSize}px ${FONT_FAMILY}`;
      const w = ctx.measureText(label).width + padX * 2;
      ctx.restore();
      return {
        kind: 'loading',
        primary: label,
        secondary: '',
        width: w,
        height: pillH,
        style: { bg: '#2d313a', bgGradientEnd: '#242830', border: 'rgba(255,255,255,0.16)', fg: '#e2e8f0' },
        fontSize,
        padX,
      };
    }

    if (outlier.score == null) {
      const label = outlier.format ? 'No baseline' : 'No score';
      ctx.save();
      ctx.font = `700 ${fontSize}px ${FONT_FAMILY}`;
      const w = ctx.measureText(label).width + padX * 2;
      ctx.restore();
      return {
        kind: 'unavailable',
        primary: label,
        secondary: '',
        width: w,
        height: pillH,
        style: OutlierMath.tierStyle(null),
        fontSize,
        padX,
      };
    }

    const scoreText = OutlierMath.formatScore(outlier.score, outlier.cachedAt);
    const hasMedian = !compact && outlier.median != null;
    const secondary = hasMedian ? `vs ${OutlierMath.formatCompact(outlier.median)} med` : '';
    const iconW = 13;

    ctx.save();
    ctx.font = `800 ${fontSize}px ${FONT_FAMILY}`;
    const primaryW = ctx.measureText(scoreText).width;
    let secondaryW = 0;
    if (secondary) {
      ctx.font = `600 ${Math.max(10, fontSize - 1)}px ${FONT_FAMILY}`;
      secondaryW = 7 + ctx.measureText(secondary).width;
    }
    ctx.restore();

    return {
      kind: 'score',
      score: outlier.score,
      primary: scoreText,
      secondary,
      primaryW,
      iconW,
      width: padX + iconW + primaryW + secondaryW + padX,
      height: pillH,
      style: OutlierMath.tierStyle(outlier.score),
      fontSize,
      padX,
    };
  }

  function drawOutlierPill(ctx, spec, x, y) {
    if (!spec) return;
    ctx.save();
    const { width: w, height: h, style, fontSize, padX } = spec;
    const radius = h / 2;

    // Pill background gradient
    const grad = ctx.createLinearGradient(x, y, x, y + h);
    grad.addColorStop(0, style.bg);
    grad.addColorStop(1, style.bgGradientEnd || style.bg);

    roundedRectPath(ctx, x, y, w, h, radius);
    ctx.fillStyle = grad;
    ctx.fill();

    // Subtle crisp border
    ctx.lineWidth = 1;
    ctx.strokeStyle = style.border;
    ctx.stroke();

    const midY = y + h / 2;
    let cursorX = x + padX;

    if (spec.kind === 'score') {
      // Crisp trend-up / spark icon inside pill
      ctx.save();
      ctx.strokeStyle = style.fg;
      ctx.lineWidth = 1.8;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      const ix = cursorX;
      const iy = midY;
      ctx.beginPath();
      if (spec.score >= 1) {
        // Rising trend spark arrow
        ctx.moveTo(ix, iy + 3);
        ctx.lineTo(ix + 3.5, iy - 0.5);
        ctx.lineTo(ix + 6, iy + 1.5);
        ctx.lineTo(ix + 9.5, iy - 3.2);
        ctx.moveTo(ix + 6.5, iy - 3.2);
        ctx.lineTo(ix + 9.5, iy - 3.2);
        ctx.lineTo(ix + 9.5, iy - 0.2);
      } else {
        // Downward trend indicator for below median
        ctx.moveTo(ix, iy - 3);
        ctx.lineTo(ix + 3.5, iy + 0.5);
        ctx.lineTo(ix + 6, iy - 1.2);
        ctx.lineTo(ix + 9.5, iy + 3);
        ctx.moveTo(ix + 6.5, iy + 3);
        ctx.lineTo(ix + 9.5, iy + 3);
        ctx.lineTo(ix + 9.5, iy);
      }
      ctx.stroke();
      ctx.restore();
      cursorX += spec.iconW;

      ctx.fillStyle = style.fg;
      ctx.font = `800 ${fontSize}px ${FONT_FAMILY}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(spec.primary, cursorX, midY + 0.5);
      cursorX += spec.primaryW;

      if (spec.secondary) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.86)';
        ctx.font = `600 ${Math.max(10, fontSize - 1)}px ${FONT_FAMILY}`;
        ctx.fillText(spec.secondary, cursorX + 7, midY + 0.5);
      }
    } else {
      ctx.fillStyle = style.fg;
      ctx.font = `700 ${fontSize}px ${FONT_FAMILY}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(spec.primary, x + w / 2, midY + 0.5);
    }
    ctx.restore();
  }

  function buildMetaText(video, metaMode) {
    const views = video.viewsText || (video.views != null ? `${OutlierMath.formatCompact(video.views)} views` : '');
    const age = video.ageText || (video.publishedAt ? OutlierMath.formatRelativeAge(video.publishedAt) : '');
    if (metaMode === 'views') return views || age;
    if (metaMode === 'age') return age || views;
    return [views, age].filter(Boolean).join(' • ');
  }

  // ---------- 1. THUMBNAIL TILE CARD ----------
  async function renderTileCard(canvas, data, options = {}) {
    const dpr = options.dpr || 2;
    const variant = options.variant || 'full'; // 'full' | 'slim' | 'raw'
    const theme = OstendoThemes.getTileTheme(options.themeId || 'dark');
    const showDuration = options.showDuration !== false;
    const metaMode = options.metaMode || 'both';
    const showOutlier = options.showOutlier !== false;
    const outlierStyle = options.outlierStyle || 'detailed';

    const [thumbImg, avatarImg] = await Promise.all([
      loadImage(data.thumbnailDataUrl || data.thumbnailUrl),
      loadImage(data.avatarDataUrl || data.avatarUrl),
    ]);

    // RAW variant: pure highest-quality thumbnail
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
        dpr,
        theme,
        data,
        thumbImg,
        avatarImg,
        showDuration,
        metaMode,
        showOutlier,
        outlierStyle,
      });
    }

    return renderFullTile(canvas, {
      dpr,
      theme,
      data,
      thumbImg,
      avatarImg,
      showDuration,
      metaMode,
      showOutlier,
      outlierStyle,
    });
  }

  function renderFullTile(canvas, p) {
    const { dpr, theme, data, thumbImg, avatarImg, showDuration, metaMode, showOutlier, outlierStyle } = p;
    const outerW = 680;
    const padOuter = 40;
    const cardW = outerW - padOuter * 2; // 600
    const cardPad = 18;
    const thumbW = cardW - cardPad * 2; // 564
    const thumbH = Math.round((thumbW * 9) / 16); // 317

    // Measure text height dynamically before sizing canvas
    const probe = document.createElement('canvas').getContext('2d');
    const avatarSize = 42;
    const textColX = cardPad + avatarSize + 14;
    const textMaxW = cardW - textColX - cardPad;
    probe.font = `700 19px ${FONT_FAMILY}`;
    const titleLines = wrapLines(probe, data.title || 'Untitled Video', textMaxW, 2);
    const titleLineH = 25;
    const titleBlockH = Math.max(1, titleLines.length) * titleLineH;

    const outlierData = showOutlier ? data.outlier : null;
    const pillSpec = outlierData
      ? measureOutlierPill(probe, outlierData, { style: outlierStyle, fontSize: 12, height: 26, padX: 10 })
      : null;

    const metaRowH = 22;
    const footerGap = pillSpec ? 12 : 0;
    const footerRowH = pillSpec ? 34 : 0;
    const infoBlockH = Math.max(avatarSize, titleBlockH + 8 + metaRowH);
    const cardH = cardPad + thumbH + 16 + infoBlockH + footerGap + footerRowH + 18;
    const outerH = cardH + padOuter * 2;

    canvas.width = outerW * dpr;
    canvas.height = outerH * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    // 1. Backdrop
    drawGradientBackdrop(ctx, outerW, outerH, theme.backdrop);

    // 2. Elevated Card
    const cardX = padOuter;
    const cardY = padOuter;
    ctx.save();
    ctx.shadowColor = theme.shadowColor;
    ctx.shadowBlur = 36;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 16;
    roundedRectPath(ctx, cardX, cardY, cardW, cardH, 22);
    ctx.fillStyle = theme.cardBg;
    ctx.fill();
    ctx.restore();

    // Card subtle rim border
    ctx.save();
    roundedRectPath(ctx, cardX + 0.5, cardY + 0.5, cardW - 1, cardH - 1, 22);
    ctx.strokeStyle = theme.cardBorder;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // 3. Thumbnail
    const thumbX = cardX + cardPad;
    const thumbY = cardY + cardPad;
    drawCoverImage(ctx, thumbImg, thumbX, thumbY, thumbW, thumbH, 14);

    // Subtle inner thumbnail hairline
    ctx.save();
    roundedRectPath(ctx, thumbX + 0.5, thumbY + 0.5, thumbW - 1, thumbH - 1, 14);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    if (showDuration && data.durationText) {
      drawDurationPill(ctx, data.durationText, thumbX, thumbY, thumbW, thumbH, theme);
    }

    // 4. Video info block
    const infoY = thumbY + thumbH + 16;
    drawAvatar(
      ctx,
      avatarImg,
      cardX + cardPad + avatarSize / 2,
      infoY + avatarSize / 2 + 2,
      avatarSize / 2,
      data.channelName
    );

    const tx = cardX + textColX;
    ctx.fillStyle = theme.titleColor;
    ctx.font = `700 19px ${FONT_FAMILY}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    titleLines.forEach((line, i) => {
      ctx.fillText(line, tx, infoY + i * titleLineH);
    });

    // Channel + views/age line
    const metaY = infoY + titleBlockH + 7;
    const channelText = data.channelName || '';
    const metaText = buildMetaText(data, metaMode);
    ctx.font = `600 14px ${FONT_FAMILY}`;
    const channelMaxW = metaText ? Math.min(textMaxW * 0.52, ctx.measureText(channelText).width + 4) : textMaxW;
    const truncatedChannel = truncateSingleLine(ctx, channelText, channelMaxW);

    ctx.fillStyle = theme.channelColor;
    ctx.fillText(truncatedChannel, tx, metaY);

    if (metaText) {
      const chW = truncatedChannel ? ctx.measureText(truncatedChannel).width : 0;
      const sep = truncatedChannel ? '  •  ' : '';
      ctx.font = `500 13.5px ${FONT_FAMILY}`;
      ctx.fillStyle = theme.metaColor;
      const remainW = Math.max(40, textMaxW - chW);
      ctx.fillText(truncateSingleLine(ctx, sep + metaText, remainW), tx + chW, metaY + 0.5);
    }

    // 5. Integrated Outlier Indicator bar at bottom of card
    if (pillSpec) {
      const dividerY = infoY + infoBlockH + 11;
      ctx.save();
      ctx.strokeStyle = theme.dividerColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cardX + cardPad, dividerY);
      ctx.lineTo(cardX + cardW - cardPad, dividerY);
      ctx.stroke();
      ctx.restore();

      const pillY = dividerY + 11;
      drawOutlierPill(ctx, pillSpec, cardX + cardPad, pillY);

      // Right-aligned format / tier caption for extra clarity
      let rightCaption = '';
      if (outlierData?.score != null) {
        const formatLabel = outlierData.format === 'short' ? 'Shorts baseline' : 'Channel baseline';
        const sampleLabel = outlierData.sample ? ` (${outlierData.sample} vids)` : '';
        rightCaption = `${formatLabel}${sampleLabel}`;
      } else if (outlierData?.status === 'loading') {
        rightCaption = 'Fetching channel median…';
      } else if (outlierData?.format) {
        rightCaption = 'Need ≥3 mature uploads';
      }
      if (rightCaption) {
        ctx.save();
        ctx.font = `500 12px ${FONT_FAMILY}`;
        ctx.fillStyle = theme.metaColor;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        const availRight = cardW - cardPad * 2 - pillSpec.width - 14;
        if (availRight > 60) {
          ctx.fillText(
            truncateSingleLine(ctx, rightCaption, availRight),
            cardX + cardW - cardPad,
            pillY + pillSpec.height / 2 + 0.5
          );
        }
        ctx.restore();
      }
    }

    return { width: outerW, height: outerH };
  }

  function renderSlimTile(canvas, p) {
    const { dpr, theme, data, thumbImg, avatarImg, showDuration, metaMode, showOutlier, outlierStyle } = p;
    const outerW = 680;
    const padOuter = 32;
    const cardW = outerW - padOuter * 2; // 616
    const cardPad = 14;
    const thumbW = 248;
    const thumbH = 140; // 16:9
    const cardH = thumbH + cardPad * 2; // 168
    const outerH = cardH + padOuter * 2; // 232

    canvas.width = outerW * dpr;
    canvas.height = outerH * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    // 1. Backdrop
    drawGradientBackdrop(ctx, outerW, outerH, theme.backdrop);

    // 2. Card
    const cardX = padOuter;
    const cardY = padOuter;
    ctx.save();
    ctx.shadowColor = theme.shadowColor;
    ctx.shadowBlur = 32;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 14;
    roundedRectPath(ctx, cardX, cardY, cardW, cardH, 18);
    ctx.fillStyle = theme.cardBg;
    ctx.fill();
    ctx.restore();

    ctx.save();
    roundedRectPath(ctx, cardX + 0.5, cardY + 0.5, cardW - 1, cardH - 1, 18);
    ctx.strokeStyle = theme.cardBorder;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // 3. Left Thumbnail
    const thumbX = cardX + cardPad;
    const thumbY = cardY + cardPad;
    drawCoverImage(ctx, thumbImg, thumbX, thumbY, thumbW, thumbH, 12);

    if (showDuration && data.durationText) {
      drawDurationPill(ctx, data.durationText, thumbX, thumbY, thumbW, thumbH, theme);
    }

    // 4. Right Content Column
    const colX = thumbX + thumbW + 16;
    const colW = cardX + cardW - cardPad - colX;

    ctx.fillStyle = theme.titleColor;
    ctx.font = `700 16.5px ${FONT_FAMILY}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const titleLines = wrapLines(ctx, data.title || 'Untitled Video', colW, 2);
    titleLines.forEach((line, i) => {
      ctx.fillText(line, colX, thumbY + 2 + i * 22);
    });

    // Channel avatar + channel name
    const chY = thumbY + 2 + Math.max(1, titleLines.length) * 22 + 10;
    const miniAvatarR = 11;
    drawAvatar(ctx, avatarImg, colX + miniAvatarR, chY + miniAvatarR, miniAvatarR, data.channelName);

    ctx.font = `600 13px ${FONT_FAMILY}`;
    ctx.fillStyle = theme.channelColor;
    ctx.textBaseline = 'middle';
    ctx.fillText(
      truncateSingleLine(ctx, data.channelName || '', colW - miniAvatarR * 2 - 8),
      colX + miniAvatarR * 2 + 8,
      chY + miniAvatarR + 0.5
    );

    // Bottom row: Outlier pill + views/age metadata
    const bottomY = thumbY + thumbH - 25;
    const outlierData = showOutlier ? data.outlier : null;
    const pillSpec = outlierData
      ? measureOutlierPill(ctx, outlierData, {
          style: outlierStyle === 'detailed' ? 'detailed' : 'compact',
          fontSize: 11.5,
          height: 24,
          padX: 9,
        })
      : null;

    const metaText = buildMetaText(data, metaMode);
    if (pillSpec) {
      // If pill + meta won't both fit comfortably, automatically tighten pill to compact
      let activePill = pillSpec;
      if (metaText && pillSpec.width > colW * 0.58 && outlierStyle === 'detailed') {
        activePill = measureOutlierPill(ctx, outlierData, {
          style: 'compact',
          fontSize: 11.5,
          height: 24,
          padX: 9,
        });
      }
      drawOutlierPill(ctx, activePill, colX, bottomY);

      if (metaText) {
        const metaX = colX + activePill.width + 10;
        const availW = colX + colW - metaX;
        if (availW > 36) {
          ctx.font = `500 12.5px ${FONT_FAMILY}`;
          ctx.fillStyle = theme.metaColor;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            truncateSingleLine(ctx, metaText, availW),
            metaX,
            bottomY + activePill.height / 2 + 0.5
          );
        }
      }
    } else if (metaText) {
      ctx.font = `500 13px ${FONT_FAMILY}`;
      ctx.fillStyle = theme.metaColor;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(truncateSingleLine(ctx, metaText, colW), colX, bottomY + 12);
    }

    return { width: outerW, height: outerH };
  }

  // ---------- 2. COMMENT CARD ----------
  async function renderCommentCard(canvas, data, options = {}) {
    const dpr = options.dpr || 2;
    const theme = OstendoThemes.getCommentTheme(options.commentTheme || 'dark');
    const showReply = options.showReply !== false && !!data.reply;
    const showVideoHeader = options.showCommentVideoHeader !== false && !!data.video?.title;
    const showOutlier = options.showOutlier !== false;

    const [authorImg, replyImg, videoThumbImg] = await Promise.all([
      loadImage(data.authorAvatarDataUrl || data.authorAvatarUrl),
      loadImage(showReply ? (data.reply.authorAvatarDataUrl || data.reply.authorAvatarUrl) : null),
      loadImage(showVideoHeader ? (data.video.thumbnailDataUrl || data.video.thumbnailUrl) : null),
    ]);

    const outerW = 680;
    const padOuter = 36;
    const cardW = outerW - padOuter * 2; // 608
    const padInner = 22;

    const probe = document.createElement('canvas').getContext('2d');
    const avatarSize = 40;
    const bodyX = padInner + avatarSize + 14;
    const bodyMaxW = cardW - bodyX - padInner;

    probe.font = `400 15.5px ${FONT_FAMILY}`;
    const commentLines = wrapLines(probe, data.text || '', bodyMaxW, 12);
    const commentLineH = 22;
    const commentBlockH = 24 + Math.max(1, commentLines.length) * commentLineH + (data.likes ? 24 : 6);

    let replyLines = [];
    let replyBoxH = 0;
    const replyAvatarSize = 28;
    const replyTextMaxW = bodyMaxW - 24 - replyAvatarSize - 10;
    if (showReply) {
      probe.font = `400 14px ${FONT_FAMILY}`;
      replyLines = wrapLines(probe, data.reply.text || '', replyTextMaxW, 6);
      replyBoxH = 14 + 20 + Math.max(1, replyLines.length) * 20 + (data.reply.likes ? 20 : 4) + 12;
    }

    const headerH = showVideoHeader ? 72 : 0;
    const cardH =
      headerH +
      padInner +
      Math.max(avatarSize, commentBlockH) +
      (showReply ? 14 + replyBoxH : 0) +
      padInner;
    const outerH = cardH + padOuter * 2;

    canvas.width = outerW * dpr;
    canvas.height = outerH * dpr;
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    // 1. Backdrop
    drawGradientBackdrop(ctx, outerW, outerH, theme.backdrop);

    // 2. Card container
    const cardX = padOuter;
    const cardY = padOuter;
    ctx.save();
    ctx.shadowColor = theme.shadowColor;
    ctx.shadowBlur = 32;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 14;
    roundedRectPath(ctx, cardX, cardY, cardW, cardH, 20);
    ctx.fillStyle = theme.cardBg;
    ctx.fill();
    ctx.restore();

    // Clip card for header band
    ctx.save();
    roundedRectPath(ctx, cardX, cardY, cardW, cardH, 20);
    ctx.clip();

    // 3. Video Context Header Bar (with optional Outlier Indicator!)
    if (showVideoHeader) {
      ctx.fillStyle = theme.headerBg;
      ctx.fillRect(cardX, cardY, cardW, headerH);

      ctx.strokeStyle = theme.cardBorder;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cardX, cardY + headerH - 0.5);
      ctx.lineTo(cardX + cardW, cardY + headerH - 0.5);
      ctx.stroke();

      const miniW = 82;
      const miniH = 46;
      const miniX = cardX + padInner;
      const miniY = cardY + (headerH - miniH) / 2;
      drawCoverImage(ctx, videoThumbImg, miniX, miniY, miniW, miniH, 8);

      const outlierData = showOutlier ? data.video?.outlier : null;
      const pillSpec = outlierData
        ? measureOutlierPill(ctx, outlierData, { style: 'compact', fontSize: 11, height: 22, padX: 8 })
        : null;

      const vTextX = miniX + miniW + 12;
      const vTextMaxW = cardX + cardW - padInner - vTextX - (pillSpec ? pillSpec.width + 10 : 0);

      ctx.fillStyle = theme.titleColor;
      ctx.font = `700 13.5px ${FONT_FAMILY}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(truncateSingleLine(ctx, data.video.title, vTextMaxW), vTextX, miniY + 4);

      ctx.fillStyle = theme.metaColor;
      ctx.font = `500 12px ${FONT_FAMILY}`;
      const vSub = [data.video.channelName, data.video.viewsText].filter(Boolean).join(' • ');
      ctx.fillText(truncateSingleLine(ctx, vSub, vTextMaxW), vTextX, miniY + 25);

      if (pillSpec) {
        drawOutlierPill(
          ctx,
          pillSpec,
          cardX + cardW - padInner - pillSpec.width,
          cardY + (headerH - pillSpec.height) / 2
        );
      }
    }

    ctx.restore();

    // Outer card border
    ctx.save();
    roundedRectPath(ctx, cardX + 0.5, cardY + 0.5, cardW - 1, cardH - 1, 20);
    ctx.strokeStyle = theme.cardBorder;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    // 4. Main Comment
    const cStartY = cardY + headerH + padInner;
    drawAvatar(
      ctx,
      authorImg,
      cardX + padInner + avatarSize / 2,
      cStartY + avatarSize / 2,
      avatarSize / 2,
      data.author
    );

    const tx = cardX + bodyX;
    ctx.font = `700 14px ${FONT_FAMILY}`;
    ctx.fillStyle = theme.authorColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const authorLabel = data.author || 'YouTube User';
    ctx.fillText(authorLabel, tx, cStartY);

    if (data.publishedText) {
      const aW = ctx.measureText(authorLabel).width;
      ctx.font = `500 12.5px ${FONT_FAMILY}`;
      ctx.fillStyle = theme.metaColor;
      ctx.fillText(data.publishedText, tx + aW + 10, cStartY + 1);
    }

    ctx.font = `400 15.5px ${FONT_FAMILY}`;
    ctx.fillStyle = theme.textColor;
    commentLines.forEach((line, i) => {
      ctx.fillText(line, tx, cStartY + 24 + i * commentLineH);
    });

    if (data.likes) {
      const likeY = cStartY + 24 + Math.max(1, commentLines.length) * commentLineH + 6;
      ctx.font = `600 12.5px ${FONT_FAMILY}`;
      ctx.fillStyle = theme.metaColor;
      ctx.fillText(`👍  ${data.likes}`, tx, likeY);
    }

    // 5. Optional First Reply
    if (showReply) {
      const rBoxX = tx;
      const rBoxY = cStartY + Math.max(avatarSize, commentBlockH) + 14;
      const rBoxW = bodyMaxW;

      roundedRectPath(ctx, rBoxX, rBoxY, rBoxW, replyBoxH, 12);
      ctx.fillStyle = theme.replyBg;
      ctx.fill();
      ctx.strokeStyle = theme.replyBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      const rInnerX = rBoxX + 12;
      const rInnerY = rBoxY + 12;
      drawAvatar(
        ctx,
        replyImg,
        rInnerX + replyAvatarSize / 2,
        rInnerY + replyAvatarSize / 2,
        replyAvatarSize / 2,
        data.reply.author
      );

      const rtx = rInnerX + replyAvatarSize + 10;
      ctx.font = `700 13px ${FONT_FAMILY}`;
      ctx.fillStyle = theme.authorColor;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      const rAuthor = data.reply.author || 'Reply';
      ctx.fillText(rAuthor, rtx, rInnerY);

      if (data.reply.publishedText) {
        const raW = ctx.measureText(rAuthor).width;
        ctx.font = `500 11.5px ${FONT_FAMILY}`;
        ctx.fillStyle = theme.metaColor;
        ctx.fillText(data.reply.publishedText, rtx + raW + 8, rInnerY + 1);
      }

      ctx.font = `400 14px ${FONT_FAMILY}`;
      ctx.fillStyle = theme.textColor;
      replyLines.forEach((line, i) => {
        ctx.fillText(line, rtx, rInnerY + 20 + i * 20);
      });

      if (data.reply.likes) {
        const rlY = rInnerY + 20 + Math.max(1, replyLines.length) * 20 + 4;
        ctx.font = `600 11.5px ${FONT_FAMILY}`;
        ctx.fillStyle = theme.metaColor;
        ctx.fillText(`👍  ${data.reply.likes}`, rtx, rlY);
      }
    }

    return { width: outerW, height: outerH };
  }

  // ---------- 3. VIDEO SCREENSHOT + ANNOTATIONS ----------
  async function renderVideoScreenshot(canvas, data, strokes = []) {
    const img = await loadImage(data.frameDataUrl);
    const w = img?.naturalWidth || data.width || 1280;
    const h = img?.naturalHeight || data.height || 720;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');

    if (img) {
      ctx.drawImage(img, 0, 0, w, h);
    } else {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, w, h);
    }

    // Draw smooth freehand annotation strokes (normalized coordinates 0..1)
    for (const stroke of strokes) {
      if (!stroke.points?.length) continue;
      ctx.save();
      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      ctx.lineWidth = (stroke.size || 6) * (w / 960);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if (stroke.points.length === 1) {
        const p = stroke.points[0];
        ctx.beginPath();
        ctx.arc(p.x * w, p.y * h, ctx.lineWidth / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(stroke.points[0].x * w, stroke.points[0].y * h);
        for (let i = 1; i < stroke.points.length - 1; i++) {
          const p0 = stroke.points[i];
          const p1 = stroke.points[i + 1];
          const midX = ((p0.x + p1.x) / 2) * w;
          const midY = ((p0.y + p1.y) / 2) * h;
          ctx.quadraticCurveTo(p0.x * w, p0.y * h, midX, midY);
        }
        const last = stroke.points[stroke.points.length - 1];
        ctx.lineTo(last.x * w, last.y * h);
        ctx.stroke();
      }
      ctx.restore();
    }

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
