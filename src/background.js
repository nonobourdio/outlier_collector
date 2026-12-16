// MV3 Service Worker:
// 1. YouTube Data API v3 client, cache, and Outlier Tracker score engine (Forward-Future/outlier-tracker).
// 2. CORS-free high-res thumbnail & channel avatar proxy for untainted HTML5 Canvas export.
// 3. Extension settings and lifecycle alarms.

importScripts('outlier-math.js', 'themes.js');

const API = 'https://www.googleapis.com/youtube/v3';
const HOUR = 60 * 60 * 1000;
const VIDEO_TTL = 6 * HOUR;
const CHANNEL_TTL = 24 * HOUR;
const CACHE_RETENTION = 2 * CHANNEL_TTL;
const MAX_UPLOAD_PAGES = 4;

const ALLOWED_IMAGE_HOSTS = new Set([
  'i.ytimg.com',
  'img.youtube.com',
  'yt3.ggpht.com',
  'yt3.googleusercontent.com',
]);

function safeError(e) {
  return String(e?.message || e).replace(/AIza[\w-]+/g, '[redacted]');
}

function validId(id) {
  if (typeof id !== 'string' || !/^[\w-]{11}$/.test(id)) {
    throw new Error('Invalid video ID');
  }
  return id;
}

// ---------- YouTube Data API v3 ----------

async function getKey() {
  const { apiKey } = await chrome.storage.sync.get('apiKey');
  if (!apiKey) throw new Error('NO_KEY');
  return apiKey;
}

async function yt(endpoint, params, keyOverride) {
  const key = keyOverride || (await getKey());
  const url = new URL(`${API}/${endpoint}`);
  for (const [k, v] of Object.entries({ ...params, key })) {
    url.searchParams.set(k, v);
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
  if (res.ok) return res.json();
  const body = await res.json().catch(() => ({}));
  const error = new Error(safeError(body?.error?.message || `HTTP ${res.status}`));
  error.reason = body?.error?.errors?.[0]?.reason;
  throw error;
}

function slimVideo(item) {
  const s = item.statistics || {};
  const thumbs = item.snippet?.thumbnails || {};
  const duration = OutlierMath.parseDuration(item.contentDetails?.duration);
  return {
    id: item.id,
    title: item.snippet?.title,
    channelId: item.snippet?.channelId,
    channelTitle: item.snippet?.channelTitle,
    publishedAt: item.snippet?.publishedAt,
    thumb: (thumbs.maxres || thumbs.standard || thumbs.high || thumbs.medium || thumbs.default || {}).url,
    duration,
    durationText: OutlierMath.formatDuration(duration),
    views: Number(s.viewCount) || 0,
    likes: s.likeCount != null ? Number(s.likeCount) : null,
    comments: s.commentCount != null ? Number(s.commentCount) : null,
    fetchedAt: Date.now(),
  };
}

// ---------- Cache & Outlier Baselines ----------

async function cacheGet(keys) {
  return keys.length ? chrome.storage.local.get(keys) : {};
}

const MAX_SNAPSHOTS = 500;
let writeTail = Promise.resolve();
function mutate(fn) {
  const work = writeTail.then(fn);
  writeTail = work.catch(() => {});
  return work;
}

async function splitVideoCache(ids, maxAge = VIDEO_TTL) {
  const stored = await cacheGet(ids.map((id) => `v:${id}`));
  const cached = {};
  const missing = [];
  const expired = [];
  for (const id of ids) {
    const v = stored[`v:${id}`];
    if (v && Date.now() - v.fetchedAt < maxAge) {
      cached[id] = v;
    } else {
      missing.push(id);
      if (v && Date.now() - v.fetchedAt <= CACHE_RETENTION) expired.push(v);
    }
  }
  return { cached, missing, expired };
}

async function fetchFreshVideos(missing, historyWrites) {
  const out = {};
  for (let i = 0; i < missing.length; i += 50) {
    const chunk = missing.slice(i, i + 50);
    const data = await yt('videos', {
      part: 'snippet,statistics,contentDetails',
      id: chunk.join(','),
      maxResults: 50,
      fields:
        'items(id,snippet(title,channelId,channelTitle,publishedAt,thumbnails(default/url,medium/url,high/url,standard/url,maxres/url)),statistics(viewCount,likeCount,commentCount),contentDetails/duration)',
    });
    const toStore = {};
    for (const item of data.items || []) {
      const v = slimVideo(item);
      out[v.id] = v;
      toStore[`v:${v.id}`] = v;
    }
    if (Object.keys(toStore).length) {
      await chrome.storage.local.set(toStore);
      const write = mutate(async () => {
        const keys = Object.keys(toStore).map((k) => `h:${k.slice(2)}`);
        const stored = await chrome.storage.local.get(keys);
        const updates = {};
        for (const v of Object.values(toStore)) {
          const key = `h:${v.id}`;
          updates[key] = OutlierMath.appendHistory(
            stored[key],
            { t: v.fetchedAt, views: v.views, likes: v.likes, comments: v.comments },
            MAX_SNAPSHOTS
          );
        }
        if (keys.length) await chrome.storage.local.set(updates);
      });
      if (historyWrites) historyWrites.push(write);
      else await write;
    }
  }
  return out;
}

async function fetchVideos(ids, { force = false, maxAge = VIDEO_TTL, historyWrites } = {}) {
  ids = [...new Set(ids.map(validId))];
  if (force) return fetchFreshVideos(ids, historyWrites);
  const { cached, missing } = await splitVideoCache(ids, maxAge);
  return Object.assign(cached, await fetchFreshVideos(missing, historyWrites));
}

const inflight = new Map();

function baselineKey(video) {
  return `${video.channelId}:${OutlierMath.formatOf(video)}`;
}

function readBaselines(ids) {
  return cacheGet(
    ids.length ? ids.flatMap((id) => [`c:${id}`, `c:${id}:long`, `c:${id}:short`]) : []
  );
}

function cachedBaseline(stored, id, format) {
  const full = stored[`c:${id}`];
  const part = format && stored[`c:${id}:${format}`];
  return [full, part]
    .filter((b) => b?.version === 2)
    .sort((a, b) => b.fetchedAt - a.fetchedAt)[0];
}

async function fetchUploadPage(playlistId, pageToken, force) {
  const list = await yt('playlistItems', {
    part: 'contentDetails',
    fields: 'nextPageToken,items/contentDetails/videoId',
    playlistId,
    maxResults: 50,
    ...(pageToken && { pageToken }),
  });
  const ids = (list.items || [])
    .map((p) => p.contentDetails?.videoId)
    .filter((id) => /^[A-Za-z0-9_-]{11}$/.test(id));
  return {
    videos: Object.values(await fetchVideos(ids, { force })),
    next: list.nextPageToken,
  };
}

async function fetchUploads(playlistId, { force = false, format, pages = new Map() } = {}) {
  let videos = [];
  let pageToken;
  for (let page = 0; page < MAX_UPLOAD_PAGES; page++) {
    if (!pages.has(pageToken)) {
      pages.set(pageToken, fetchUploadPage(playlistId, pageToken, force));
    }
    const result = await pages.get(pageToken);
    videos = videos.concat(result.videos);
    pageToken = result.next;
    if (!pageToken) break;
    if (
      format
        ? OutlierMath.baselines(videos)[format].sample >= OutlierMath.PER_FORMAT
        : OutlierMath.hasFullSamples(videos)
    ) {
      break;
    }
  }
  return OutlierMath.selectByFormat(videos);
}

async function computeBaseline(channel, format, pages) {
  if (!channel) throw new Error('Channel not found');
  const videos = await fetchUploads(channel.contentDetails.relatedPlaylists.uploads, {
    format,
    pages,
  });
  const b = OutlierMath.baselines(videos);
  const baseline = {
    version: 2,
    channelId: channel.id,
    title: channel.snippet.title,
    subscribers: channel.statistics.hiddenSubscriberCount
      ? null
      : Number(channel.statistics.subscriberCount),
    medianLong: b.long.median,
    medianShort: b.short.median,
    sampleLong: b.long.sample,
    sampleShort: b.short.sample,
    fetchedAt: Date.now(),
  };
  await chrome.storage.local.set({ [`c:${channel.id}:${format}`]: baseline });
  return baseline;
}

async function getBaselines(representatives, stored) {
  stored ??= await readBaselines(representatives.map((v) => v.channelId));
  const baselines = new Map();
  const formatsNeeded = new Map();

  for (const video of representatives) {
    const id = video.channelId;
    const format = OutlierMath.formatOf(video);
    const key = baselineKey(video);
    const hit = cachedBaseline(stored, id, format);
    if (hit && Date.now() - hit.fetchedAt < CHANNEL_TTL) {
      baselines.set(key, hit);
    } else if (inflight.has(key)) {
      baselines.set(key, inflight.get(key));
    } else {
      if (!formatsNeeded.has(id)) formatsNeeded.set(id, []);
      if (!formatsNeeded.get(id).includes(format)) formatsNeeded.get(id).push(format);
    }
  }

  const missing = [...formatsNeeded.keys()];
  for (let i = 0; i < missing.length; i += 50) {
    const chunk = missing.slice(i, i + 50);
    const channelsPromise = yt('channels', {
      part: 'contentDetails,snippet,statistics',
      id: chunk.join(','),
      maxResults: 50,
      fields:
        'items(id,contentDetails/relatedPlaylists/uploads,snippet/title,statistics(subscriberCount,hiddenSubscriberCount))',
    }).then((data) => new Map((data.items || []).map((c) => [c.id, c])));

    for (const id of chunk) {
      const pages = new Map();
      for (const format of formatsNeeded.get(id)) {
        const key = `${id}:${format}`;
        const promise = channelsPromise
          .then((items) => computeBaseline(items.get(id), format, pages))
          .finally(() => inflight.delete(key));
        inflight.set(key, promise);
        baselines.set(key, promise);
      }
    }
  }
  return baselines;
}

async function scoreVideos(videos, progress, expired = []) {
  const groups = new Map();
  for (const video of Object.values(videos)) {
    const key = baselineKey(video);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(video);
  }
  const out = {};
  const representatives = [...groups.values()].map((g) => g[0]);
  const knownChannels = new Set([...representatives, ...expired].map((v) => v.channelId));
  const stored = await readBaselines([...knownChannels]);

  if (progress) {
    const previews = {};
    const now = Date.now();
    for (const v of [...Object.values(videos), ...expired]) {
      const baseline = cachedBaseline(stored, v.channelId, OutlierMath.formatOf(v));
      if (!baseline || (now - v.fetchedAt < VIDEO_TTL && now - baseline.fetchedAt < CHANNEL_TTL)) {
        continue;
      }
      const cachedAt = Math.min(v.fetchedAt, baseline.fetchedAt);
      if (!(cachedAt >= now - CACHE_RETENTION)) continue;
      const score = OutlierMath.scoreFor(v, baseline);
      if (score.score != null) {
        previews[v.id] = { views: v.views, ...score, cachedAt };
      }
    }
    if (Object.keys(previews).length) progress(previews);
  }

  const baselines = await getBaselines(representatives, stored);
  let noKey;
  await Promise.all(
    [...groups].map(async ([key, group]) => {
      const rows = {};
      try {
        const baseline = await baselines.get(key);
        for (const video of group) {
          rows[video.id] = { views: video.views, ...OutlierMath.scoreFor(video, baseline) };
        }
      } catch (error) {
        if (error.message === 'NO_KEY') {
          noKey = error;
          return;
        }
        const unavailable =
          error.message === 'Channel not found' || error.reason === 'playlistNotFound';
        for (const video of group) {
          rows[video.id] = unavailable ? { score: null } : { retry: true };
        }
        console.warn('[Outlier Collector] baseline failed', key, safeError(error));
      }
      Object.assign(out, rows);
      if (Object.keys(rows).length) progress?.(rows);
    })
  );
  if (noKey) throw noKey;
  return out;
}

async function getScores(ids, progress) {
  const { cached, missing, expired } = await splitVideoCache([...new Set(ids.map(validId))]);
  const historyWrites = [];
  try {
    const [warm, cold] = await Promise.allSettled([
      scoreVideos(cached, progress, expired),
      fetchFreshVideos(missing, historyWrites).then((videos) => scoreVideos(videos, progress)),
    ]);
    if (warm.status === 'rejected') throw warm.reason;
    if (cold.status === 'fulfilled') return Object.assign(warm.value, cold.value);
    if (cold.reason.message === 'NO_KEY' || !Object.keys(cached).length) throw cold.reason;
    console.warn('[Outlier Collector] video lookup failed', safeError(cold.reason));
    return Object.assign(warm.value, Object.fromEntries(missing.map((id) => [id, { retry: true }])));
  } finally {
    await Promise.all(historyWrites);
  }
}

// Single-video outlier & metadata lookup tailored for the Ostendo capture card modal.
async function getCardOutlier(videoId) {
  validId(videoId);
  try {
    await getKey();
  } catch {
    return { status: 'no_key', score: null, median: null, format: null, sample: 0 };
  }

  const videos = await fetchVideos([videoId]);
  const video = videos[videoId];
  if (!video) {
    return { status: 'unavailable', score: null, median: null, format: null, sample: 0 };
  }
  const baselines = await getBaselines([video]);
  const baseline = await baselines.get(baselineKey(video));
  const scored = OutlierMath.scoreFor(video, baseline);
  return {
    status: scored.score != null ? 'ready' : 'no_baseline',
    ...scored,
    views: video.views,
    video,
    channelTitle: baseline?.title || video.channelTitle,
    subscribers: baseline?.subscribers ?? null,
  };
}

// ---------- Hover Performance Card: History & Hourly Tracking ----------

async function getHistory(id) {
  validId(id);
  const video = (await fetchVideos([id]))[id];
  if (!video) throw new Error('Video is private, deleted, or unavailable.');
  const { tracked = {}, [`h:${id}`]: history = [] } = await chrome.storage.local.get([
    'tracked',
    `h:${id}`,
  ]);
  const points = OutlierMath.normalizeHistory([
    ...history,
    ...(tracked[id]?.snapshots || []),
    { t: video.fetchedAt, views: video.views, likes: video.likes, comments: video.comments },
  ]);
  const baseline = await getBaselines([video])
    .then((m) => m.get(baselineKey(video)))
    .catch(() => null);
  const isTracked = !!tracked[id];
  const alarm = isTracked ? await chrome.alarms.get('refreshTracked') : null;
  return {
    video,
    snapshots: points,
    tracked: isTracked,
    ...(baseline
      ? OutlierMath.scoreFor(video, baseline)
      : { score: null, median: null, sample: 0, format: OutlierMath.formatOf(video) }),
    baselineUnavailable: !baseline,
    nextCheckAt: alarm?.scheduledTime || null,
  };
}

async function trackVideo(id) {
  validId(id);
  const video = (await fetchVideos([id]))[id];
  if (!video) throw new Error('Video not found');
  return mutate(async () => {
    const { tracked = {} } = await chrome.storage.local.get('tracked');
    if (!tracked[id]) {
      tracked[id] = {
        id,
        title: video.title,
        channelTitle: video.channelTitle,
        thumb: video.thumb,
        publishedAt: video.publishedAt,
        addedAt: Date.now(),
        snapshots: [
          { t: video.fetchedAt, views: video.views, likes: video.likes, comments: video.comments },
        ],
      };
      await chrome.storage.local.set({ tracked });
    }
    return true;
  });
}

async function untrackVideo(id) {
  validId(id);
  return mutate(async () => {
    const { tracked = {} } = await chrome.storage.local.get('tracked');
    delete tracked[id];
    await chrome.storage.local.set({ tracked });
    return true;
  });
}

async function refreshTracked({ force = false } = {}) {
  const { tracked = {} } = await chrome.storage.local.get('tracked');
  const ids = Object.keys(tracked);
  if (!ids.length) return;
  const fresh = await fetchVideos(ids, { force, maxAge: HOUR });
  return mutate(async () => {
    const { tracked: current = {} } = await chrome.storage.local.get('tracked');
    for (const id of ids) {
      const v = fresh[id];
      if (!v || !current[id]) continue;
      current[id].snapshots = OutlierMath.appendHistory(
        current[id].snapshots,
        { t: v.fetchedAt, views: v.views, likes: v.likes, comments: v.comments },
        MAX_SNAPSHOTS
      );
    }
    await chrome.storage.local.set({ tracked: current });
  });
}

// ---------- CORS-Free Image Fetching ----------

async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  const mime = blob.type || 'image/jpeg';
  return `data:${mime};base64,${btoa(binary)}`;
}

function isAllowedImageUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return (u.protocol === 'https:' || u.protocol === 'http:') && ALLOWED_IMAGE_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
}

async function fetchImageDataUrl(url, minWidth = 0) {
  if (!url || !isAllowedImageUrl(url)) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.size) return null;
    if (minWidth > 0 && typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      const ok = bitmap.width >= minWidth;
      bitmap.close();
      if (!ok) return null;
    }
    return await blobToDataUrl(blob);
  } catch {
    return null;
  }
}

async function fetchBestThumbnail(videoId, fallbackUrl) {
  const candidates = [];
  if (videoId && /^[\w-]{11}$/.test(videoId)) {
    candidates.push(
      { url: `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`, minWidth: 1000 },
      { url: `https://i.ytimg.com/vi/${videoId}/sddefault.jpg`, minWidth: 600 },
      { url: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`, minWidth: 300 }
    );
  }
  if (fallbackUrl && isAllowedImageUrl(fallbackUrl)) {
    candidates.push({ url: fallbackUrl, minWidth: 0 });
  }
  for (const c of candidates) {
    const dataUrl = await fetchImageDataUrl(c.url, c.minWidth);
    if (dataUrl) return { dataUrl, sourceUrl: c.url };
  }
  return { dataUrl: null, sourceUrl: fallbackUrl || null };
}

// ---------- Settings & Cache Pruning ----------

async function getSettings() {
  const { settings } = await chrome.storage.sync.get('settings');
  const merged = {
    ...OstendoThemes.DEFAULT_SETTINGS,
    ...(settings || {}),
    shortcut: {
      ...OstendoThemes.DEFAULT_SETTINGS.shortcut,
      ...(settings?.shortcut || {}),
    },
  };
  // Migrate v1 installs (where showFeedBadges defaulted to false) so feed outlier badges + hover card work immediately
  if ((settings?.settingsVersion || 1) < OstendoThemes.DEFAULT_SETTINGS.settingsVersion) {
    merged.showFeedBadges = true;
    merged.settingsVersion = OstendoThemes.DEFAULT_SETTINGS.settingsVersion;
    await chrome.storage.sync.set({ settings: merged });
  }
  return merged;
}

async function saveSettings(patch) {
  const current = await getSettings();
  const next = {
    ...current,
    ...(patch || {}),
    settingsVersion: OstendoThemes.DEFAULT_SETTINGS.settingsVersion,
    shortcut: patch?.shortcut
      ? { ...current.shortcut, ...patch.shortcut }
      : current.shortcut,
  };
  await chrome.storage.sync.set({ settings: next });
  return next;
}

async function pruneCache() {
  const all = await chrome.storage.local.get(null);
  const stale = Object.entries(all)
    .filter(
      ([k, v]) => (k.startsWith('v:') || k.startsWith('c:')) && Date.now() - v.fetchedAt > CACHE_RETENTION
    )
    .map(([k]) => k);
  if (stale.length) await chrome.storage.local.remove(stale);

  const pinned = new Set(Object.keys(all.tracked || {}));
  const passive = Object.keys(all)
    .filter((k) => k.startsWith('h:') && !pinned.has(k.slice(2)))
    .sort((a, b) => (all[b]?.at(-1)?.t || 0) - (all[a]?.at(-1)?.t || 0));
  const expired = passive.filter(
    (k, i) => i >= 1000 || Date.now() - (all[k]?.at(-1)?.t || 0) > 30 * 24 * HOUR
  );
  if (expired.length) await chrome.storage.local.remove(expired);
}

// ---------- Message Router ----------

const handlers = {
  scores: (m, sender) => {
    const progress =
      m.requestId && sender?.documentId && sender.tab?.id != null
        ? (rows) =>
            chrome.tabs
              .sendMessage(
                sender.tab.id,
                { type: 'scoreProgress', requestId: m.requestId, rows },
                { documentId: sender.documentId }
              )
              .catch(() => {})
        : undefined;
    return getScores(m.ids, progress);
  },
  cardOutlier: (m) => getCardOutlier(m.videoId),
  history: (m) => getHistory(m.id),
  track: (m) => trackVideo(m.id),
  untrack: (m) => untrackVideo(m.id),
  fetchThumbnail: (m) => fetchBestThumbnail(m.videoId, m.fallbackUrl),
  fetchImage: (m) => fetchImageDataUrl(m.url),
  getSettings: () => getSettings(),
  saveSettings: (m) => saveSettings(m.patch),
  hasKey: () => getKey().then(() => true, () => false),
  testKey: (m) => yt('videos', { part: 'id', id: 'dQw4w9WgXcQ' }, m.key).then(() => true),
  clearCache: async () => {
    const all = await chrome.storage.local.get(null);
    await chrome.storage.local.remove(
      Object.keys(all).filter((k) => k.startsWith('v:') || k.startsWith('c:'))
    );
  },
  openOptions: async () => {
    await chrome.runtime.openOptionsPage();
  },
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const fromPage =
    !!sender.tab && !String(sender.url || '').startsWith(chrome.runtime.getURL(''));
  const allowedFromPage = [
    'scores',
    'cardOutlier',
    'history',
    'track',
    'untrack',
    'fetchThumbnail',
    'fetchImage',
    'getSettings',
    'saveSettings',
    'hasKey',
    'openOptions',
  ];
  if (fromPage && !allowedFromPage.includes(msg?.type)) return false;
  const fn = Object.hasOwn(handlers, msg?.type) ? handlers[msg.type] : null;
  if (!fn) return false;
  Promise.resolve()
    .then(() => fn(msg, sender))
    .then((data) => sendResponse({ ok: true, data }))
    .catch((e) => sendResponse({ ok: false, error: safeError(e) }));
  return true;
});

async function ensureAlarms() {
  for (const [name, periodInMinutes] of [
    ['refreshTracked', 60],
    ['pruneCache', 1440],
  ]) {
    if (!(await chrome.alarms.get(name))) {
      await chrome.alarms.create(name, { periodInMinutes });
    }
  }
}

chrome.runtime.onInstalled.addListener(ensureAlarms);
chrome.runtime.onStartup.addListener(ensureAlarms);
ensureAlarms().catch((e) => console.warn(safeError(e)));

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'refreshTracked') {
    refreshTracked({ force: false }).catch((e) => console.warn(safeError(e)));
  }
  if (a.name === 'pruneCache') pruneCache().catch((e) => console.warn(safeError(e)));
});
