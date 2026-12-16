const test = require('node:test');
const assert = require('node:assert/strict');
const OutlierMath = require('../src/outlier-math.js');

const NOW = Date.parse('2026-12-14T00:00:00Z');
const daysAgo = (d) => new Date(NOW - d * 24 * 60 * 60 * 1000).toISOString();

test('parseDuration & formatDuration handle ISO-8601 YouTube durations', () => {
  assert.equal(OutlierMath.parseDuration('PT45S'), 45);
  assert.equal(OutlierMath.parseDuration('PT3M0S'), 180);
  assert.equal(OutlierMath.parseDuration('PT14M05S'), 845);
  assert.equal(OutlierMath.parseDuration('PT1H2M3S'), 3723);
  assert.equal(OutlierMath.parseDuration(''), 0);

  assert.equal(OutlierMath.formatDuration(45), '0:45');
  assert.equal(OutlierMath.formatDuration(845), '14:05');
  assert.equal(OutlierMath.formatDuration(3723), '1:02:03');
  assert.equal(OutlierMath.formatDuration(0), '');
});

test('formatOf separates Shorts (<= 180s) from long-form videos (> 180s)', () => {
  assert.equal(OutlierMath.formatOf({ duration: 59 }), 'short');
  assert.equal(OutlierMath.formatOf({ duration: 180 }), 'short');
  assert.equal(OutlierMath.formatOf({ duration: 181 }), 'long');
});

test('baselines exclude uploads younger than 2 days and require >= 3 peers per format', () => {
  const videos = [
    // Too young (< 2 days old) - excluded from baseline median
    { id: 'young1', duration: 600, views: 5_000_000, publishedAt: daysAgo(1) },
    // 4 mature long-form videos -> median of [100, 200, 400, 1000] = 300
    { id: 'l1', duration: 600, views: 100, publishedAt: daysAgo(3) },
    { id: 'l2', duration: 600, views: 200, publishedAt: daysAgo(6) },
    { id: 'l3', duration: 600, views: 400, publishedAt: daysAgo(9) },
    { id: 'l4', duration: 600, views: 1000, publishedAt: daysAgo(12) },
    // Only 2 mature Shorts -> below MIN_PEERS (3) so median is null
    { id: 's1', duration: 60, views: 50_000, publishedAt: daysAgo(4) },
    { id: 's2', duration: 45, views: 80_000, publishedAt: daysAgo(7) },
  ];

  const base = OutlierMath.baselines(videos, NOW);
  assert.equal(base.long.sample, 4);
  assert.equal(base.long.median, 300);
  assert.equal(base.short.sample, 2);
  assert.equal(base.short.median, null);
});

test('baselines cap peer window to newest 30 mature uploads per format', () => {
  const videos = [];
  // Newest 30 mature uploads have 1000 views
  for (let i = 0; i < 30; i++) {
    videos.push({ id: `new${i}`, duration: 400, views: 1000, publishedAt: daysAgo(3 + i) });
  }
  // Older 10 uploads have huge views that should be ignored
  for (let i = 0; i < 10; i++) {
    videos.push({ id: `old${i}`, duration: 400, views: 999_999, publishedAt: daysAgo(50 + i) });
  }
  const base = OutlierMath.baselines(videos, NOW);
  assert.equal(base.long.sample, 30);
  assert.equal(base.long.median, 1000);
});

test('scoreFor, tier, tierStyle, and formatScore match Forward-Future/outlier-tracker rules', () => {
  const baseline = { medianLong: 10_000, sampleLong: 30, medianShort: 50_000, sampleShort: 12 };
  const s = OutlierMath.scoreFor({ duration: 500, views: 42_000 }, baseline);
  assert.equal(s.format, 'long');
  assert.equal(s.score, 4.2);
  assert.equal(s.median, 10_000);
  assert.equal(s.sample, 30);

  assert.equal(OutlierMath.tier(12.4), 'x10');
  assert.equal(OutlierMath.tier(5.0), 'x5');
  assert.equal(OutlierMath.tier(2.0), 'x2');
  assert.equal(OutlierMath.tier(1.0), 'x1');
  assert.equal(OutlierMath.tier(0.4), 'low');
  assert.equal(OutlierMath.tier(null), 'unavailable');

  assert.equal(OutlierMath.tierStyle(10).bg, '#d62d4a');
  assert.equal(OutlierMath.tierStyle(5.5).bg, '#e08a00');
  assert.equal(OutlierMath.tierStyle(3.2).bg, '#1e9e5a');
  assert.equal(OutlierMath.tierStyle(1.3).bg, '#5a6e8c');
  assert.equal(OutlierMath.tierStyle(0.7).bg, '#3c3c3c');

  assert.equal(OutlierMath.formatScore(12.6), '13x');
  assert.equal(OutlierMath.formatScore(4.24), '4.2x');
  assert.equal(OutlierMath.formatScore(4.24, NOW), '≈4.2x');
  assert.equal(OutlierMath.formatScore(null), null);
});

test('normalizeHistory, appendHistory, and historyGeometry produce valid sorted chart data', () => {
  const norm = OutlierMath.normalizeHistory([
    { t: 3000, views: 300 },
    { t: 1000, views: 100 },
    { t: 1000, views: 150 }, // deduplicates by timestamp
    { t: -5, views: 50 },    // invalid timestamp ignored
  ]);
  assert.equal(norm.length, 2);
  assert.equal(norm[0].t, 1000);
  assert.equal(norm[0].views, 150);
  assert.equal(norm[1].t, 3000);

  let pts = [];
  for (let i = 1; i <= 6; i++) {
    pts = OutlierMath.appendHistory(pts, { t: i * 60000, views: i * 1000 }, 4);
  }
  assert.equal(pts.length, 4);
  assert.equal(pts[0].t, 60000); // preserves first observation
  assert.equal(pts[3].t, 360000);

  const geom = OutlierMath.historyGeometry(pts, 300, 100);
  assert.equal(geom.points.length, 4);
  assert.ok(geom.path.startsWith('M0.00,'));
  assert.ok(geom.areaPath.endsWith('Z'));
});
