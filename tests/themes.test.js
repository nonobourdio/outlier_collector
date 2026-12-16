const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const OstendoThemes = require('../src/themes.js');

test('provides exact 10 Ostendo themes (Dark/Light x 5 accents), 2 comment themes, brushes, and S/M/L export presets', () => {
  assert.equal(OstendoThemes.TILE_THEMES.length, 10);
  const ids = new Set(OstendoThemes.TILE_THEMES.map((t) => t.id));
  assert.equal(ids.size, 10);
  assert.equal(OstendoThemes.ACCENT_OPTIONS.length, 5);

  for (const theme of OstendoThemes.TILE_THEMES) {
    assert.ok(theme.name);
    assert.ok(['dark', 'light'].includes(theme.base));
    assert.ok(theme.cardBg);
    assert.ok(theme.pillBg);
    assert.ok(theme.titleColor);
    assert.ok(theme.metaColor);
    assert.ok(theme.durationBg);
  }

  assert.equal(OstendoThemes.getTileTheme('light', 'green').cardBg, 'rgb(221, 251, 217)');
  assert.equal(OstendoThemes.getTileTheme('dark', 'blue').cardBg, 'rgb(20, 20, 50)');
  assert.equal(OstendoThemes.getTileTheme('unknown').id, 'dark-neutral');

  assert.deepEqual(Object.keys(OstendoThemes.COMMENT_THEMES).sort(), ['dark', 'light']);
  assert.equal(OstendoThemes.getCommentTheme('unknown').id, 'dark');
  assert.equal(OstendoThemes.BRUSH_COLORS.length, 4);
  assert.equal(OstendoThemes.BRUSH_SIZES.length, 3);
  assert.deepEqual(Object.keys(OstendoThemes.EXPORT_RESOLUTIONS), ['S', 'M', 'L']);
  assert.ok(OstendoThemes.getExportScale('L') > OstendoThemes.getExportScale('M'));
  assert.ok(OstendoThemes.getExportScale('M') > OstendoThemes.getExportScale('S'));
  assert.equal(OstendoThemes.DEFAULT_SETTINGS.showFeedBadges, true);
});

test('manifest.json references only existing files and valid MV3 fields', () => {
  const root = path.resolve(__dirname, '..');
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.ok(manifest.background?.service_worker);
  assert.ok(fs.existsSync(path.join(root, manifest.background.service_worker)));
  assert.ok(fs.existsSync(path.join(root, manifest.action.default_popup)));
  assert.ok(fs.existsSync(path.join(root, manifest.options_page)));

  for (const iconPath of Object.values(manifest.icons)) {
    assert.ok(fs.existsSync(path.join(root, iconPath)), `Missing icon: ${iconPath}`);
  }
  for (const cs of manifest.content_scripts) {
    for (const f of [...(cs.js || []), ...(cs.css || [])]) {
      assert.ok(fs.existsSync(path.join(root, f)), `Missing content script asset: ${f}`);
    }
  }
});
