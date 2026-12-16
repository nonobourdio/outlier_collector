// Outlier scoring math and formatting, faithfully modeled on Forward-Future/outlier-tracker.
// Pure helpers with no DOM or network access; works in service workers, content scripts, and Node tests.
(() => {
  const HOUR = 60 * 60 * 1000;
  const DAY = 24 * HOUR;

  // Shorts (<= 3 min) and long-form (> 3 min) are always evaluated against separate medians.
  const SHORT_MAX_SECONDS = 180;
  const PER_FORMAT = 30;
  const MIN_AGE_DAYS = 2;
  const MIN_PEERS = 3;
  const FORMATS = ['long', 'short'];

  function parseDuration(iso) {
    const m = /P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/.exec(iso || '');
    if (!m) return 0;
    const [, d, h, min, s] = m.map((x) => Number(x) || 0);
    return d * 86400 + h * 3600 + min * 60 + s;
  }

  function formatDuration(totalSeconds) {
    const secs = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    if (!secs) return '';
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    if (h > 0) {
      return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    }
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function formatOf(video) {
    return (Number(video?.duration) || 0) <= SHORT_MAX_SECONDS ? 'short' : 'long';
  }

  function ageDaysOf(video, now = Date.now()) {
    const published = Date.parse(video?.publishedAt);
    if (!Number.isFinite(published)) return NaN;
    return (now - published) / DAY;
  }

  function median(numbers) {
    const sorted = numbers.filter(Number.isFinite).sort((a, b) => a - b);
    const n = sorted.length;
    if (!n) return null;
    return n % 2 ? sorted[n >> 1] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  }

  // Newest-first uploads -> per format, keep every upload younger than MIN_AGE_DAYS
  // plus the newest PER_FORMAT mature uploads.
  function selectByFormat(videos, now = Date.now()) {
    const sorted = [...videos].sort(
      (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)
    );
    const mature = { long: 0, short: 0 };
    return sorted.filter(
      (v) => ageDaysOf(v, now) < MIN_AGE_DAYS || mature[formatOf(v)]++ < PER_FORMAT
    );
  }

  function hasFullSamples(videos, now = Date.now()) {
    const mature = { long: 0, short: 0 };
    for (const v of videos) {
      if (ageDaysOf(v, now) >= MIN_AGE_DAYS) mature[formatOf(v)]++;
    }
    return FORMATS.every((f) => mature[f] >= PER_FORMAT);
  }

  function baselines(videos, now = Date.now()) {
    const selected = selectByFormat(videos, now);
    const out = {};
    for (const f of FORMATS) {
      const peers = selected.filter(
        (v) => formatOf(v) === f && ageDaysOf(v, now) >= MIN_AGE_DAYS
      );
      out[f] = {
        median: peers.length >= MIN_PEERS ? median(peers.map((v) => v.views)) : null,
        sample: peers.length,
      };
    }
    return out;
  }

  // A video is only ever compared against its own format; too few mature peers means no score.
  function scoreFor(video, baseline) {
    const format = formatOf(video);
    const isShort = format === 'short';
    const med = isShort ? baseline?.medianShort : baseline?.medianLong;
    const sample = (isShort ? baseline?.sampleShort : baseline?.sampleLong) || 0;
    return {
      score: med ? video.views / med : null,
      median: med ?? null,
      format,
      sample,
    };
  }

  function tier(score) {
    if (score == null || !Number.isFinite(score)) return 'unavailable';
    if (score >= 10) return 'x10';
    if (score >= 5) return 'x5';
    if (score >= 2) return 'x2';
    if (score >= 1) return 'x1';
    return 'low';
  }

  const TIER_STYLES = {
    x10: {
      tier: 'x10',
      bg: '#d62d4a',
      bgGradientEnd: '#b51f3a',
      border: 'rgba(255, 160, 178, 0.55)',
      fg: '#ffffff',
      label: '10x+ Outlier',
    },
    x5: {
      tier: 'x5',
      bg: '#e08a00',
      bgGradientEnd: '#c27100',
      border: 'rgba(255, 212, 130, 0.55)',
      fg: '#ffffff',
      label: '5x+ Outlier',
    },
    x2: {
      tier: 'x2',
      bg: '#1e9e5a',
      bgGradientEnd: '#158046',
      border: 'rgba(130, 238, 178, 0.5)',
      fg: '#ffffff',
      label: 'Outlier',
    },
    x1: {
      tier: 'x1',
      bg: '#5a6e8c',
      bgGradientEnd: '#475975',
      border: 'rgba(168, 188, 216, 0.45)',
      fg: '#ffffff',
      label: 'Above Median',
    },
    low: {
      tier: 'low',
      bg: '#3c3c3c',
      bgGradientEnd: '#2c2c2c',
      border: 'rgba(160, 160, 160, 0.35)',
      fg: '#f1f5f9',
      label: 'Below Median',
    },
    unavailable: {
      tier: 'unavailable',
      bg: '#3c3c3c',
      bgGradientEnd: '#2e2e2e',
      border: 'rgba(150, 150, 150, 0.3)',
      fg: '#d1d5db',
      label: 'No baseline',
    },
  };

  function tierStyle(score) {
    return TIER_STYLES[tier(score)];
  }

  function formatScore(score, cachedAt) {
    if (score == null || !Number.isFinite(score)) return null;
    const text = `${score >= 10 ? Math.round(score) : score.toFixed(1)}x`;
    return cachedAt ? `≈${text}` : text;
  }

  function formatCompact(n) {
    if (n == null || !Number.isFinite(Number(n))) return '';
    return new Intl.NumberFormat('en', {
      notation: 'compact',
      maximumFractionDigits: 1,
    }).format(Number(n));
  }

  function formatRelativeAge(publishedAt, now = Date.now()) {
    const ts = typeof publishedAt === 'number' ? publishedAt : Date.parse(publishedAt);
    if (!Number.isFinite(ts)) return '';
    const diffSec = Math.max(0, Math.floor((now - ts) / 1000));
    if (diffSec < 60) return 'just now';
    const units = [
      [31536000, 'year'],
      [2592000, 'month'],
      [604800, 'week'],
      [86400, 'day'],
      [3600, 'hour'],
      [60, 'minute'],
    ];
    for (const [secs, label] of units) {
      const count = Math.floor(diffSec / secs);
      if (count >= 1) return `${count} ${label}${count === 1 ? '' : 's'} ago`;
    }
    return 'just now';
  }

  function channelQuery(input) {
    const raw = String(input || '').trim();
    if (/^UC[\w-]{22}$/.test(raw)) return { id: raw };
    if (raw.startsWith('@') && raw.length > 1 && !/[/?#\s]/.test(raw)) {
      return { forHandle: raw };
    }
    let url;
    try {
      url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    } catch {}
    if (url && ['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(url.hostname)) {
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts[0]?.startsWith('@') && parts[0].length > 1) return { forHandle: parts[0] };
      if (parts[0] === 'channel' && /^UC[\w-]{22}$/.test(parts[1])) return { id: parts[1] };
      if (parts[0] === 'user' && parts[1]) return { forUsername: parts[1] };
    }
    throw new Error('Enter a YouTube @handle, /@handle URL, or /channel/UC… URL.');
  }

  function normalizeHistory(points = []) {
    const byTime = new Map();
    for (const p of points) {
      if (Number.isFinite(p?.t) && p.t > 0 && Number.isFinite(p?.views) && p.views >= 0) {
        byTime.set(p.t, { ...p });
      }
    }
    return [...byTime.values()].sort((a, b) => a.t - b.t);
  }

  function appendHistory(points, point, limit = 500) {
    const all = normalizeHistory([...(points || []), point]);
    // Preserve the first observation and the newest (limit - 1) observations.
    return all.length <= limit ? all : [all[0], ...all.slice(-(limit - 1))];
  }

  function historyGeometry(points, width = 320, height = 110) {
    const data = normalizeHistory(points);
    if (!data.length) return { points: [], path: '', areaPath: '', minY: 0, maxY: 0 };
    const minT = data[0].t;
    const maxT = data[data.length - 1].t;
    const lo = Math.min(...data.map((p) => p.views));
    const hi = Math.max(...data.map((p) => p.views));
    const pad = Math.max((hi - lo) * 0.15, hi * 0.001, 1);
    const minY = Math.max(0, lo - pad);
    const maxY = hi + pad;
    const plotted = data.map((p) => ({
      ...p,
      x: maxT === minT ? width / 2 : ((p.t - minT) / (maxT - minT)) * width,
      y: height - ((p.views - minY) / (maxY - minY)) * height,
    }));
    const path = plotted
      .map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(2)},${p.y.toFixed(2)}`)
      .join(' ');
    const areaPath =
      plotted.length > 1
        ? `${path} L${plotted[plotted.length - 1].x.toFixed(2)},${height} L${plotted[0].x.toFixed(2)},${height} Z`
        : '';
    return { points: plotted, minY, maxY, path, areaPath };
  }

  const api = {
    HOUR,
    DAY,
    SHORT_MAX_SECONDS,
    PER_FORMAT,
    MIN_AGE_DAYS,
    MIN_PEERS,
    FORMATS,
    TIER_STYLES,
    parseDuration,
    formatDuration,
    formatOf,
    ageDaysOf,
    median,
    selectByFormat,
    hasFullSamples,
    baselines,
    scoreFor,
    tier,
    tierStyle,
    formatScore,
    formatCompact,
    formatRelativeAge,
    channelQuery,
    normalizeHistory,
    appendHistory,
    historyGeometry,
  };

  globalThis.OutlierMath = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
