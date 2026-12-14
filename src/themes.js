// Shared Ostendo-inspired color themes (10 tile themes, 2 comment themes) and annotation presets.
(() => {
  const TILE_THEMES = [
    {
      id: 'dark',
      name: 'Dark',
      swatch: ['#232730', '#111318'],
      backdrop: ['#20242c', '#0e1015'],
      backdropAngle: 135,
      cardBg: '#121316',
      cardBorder: 'rgba(255, 255, 255, 0.10)',
      titleColor: '#f8fafc',
      metaColor: '#9ca3af',
      channelColor: '#d1d5db',
      durationBg: 'rgba(10, 10, 14, 0.86)',
      durationColor: '#ffffff',
      shadowColor: 'rgba(0, 0, 0, 0.55)',
      dividerColor: 'rgba(255, 255, 255, 0.08)',
      isLight: false,
    },
    {
      id: 'light',
      name: 'Light',
      swatch: ['#eef2f7', '#d9e2ec'],
      backdrop: ['#eef2f8', '#d5dfec'],
      backdropAngle: 135,
      cardBg: '#ffffff',
      cardBorder: 'rgba(15, 23, 42, 0.08)',
      titleColor: '#0f172a',
      metaColor: '#64748b',
      channelColor: '#334155',
      durationBg: 'rgba(15, 23, 42, 0.84)',
      durationColor: '#ffffff',
      shadowColor: 'rgba(15, 23, 42, 0.16)',
      dividerColor: 'rgba(15, 23, 42, 0.08)',
      isLight: true,
    },
    {
      id: 'midnight',
      name: 'Midnight',
      swatch: ['#312e81', '#0f172a'],
      backdrop: ['#1e3a8a', '#0f172a'],
      backdropAngle: 135,
      cardBg: '#0f1526',
      cardBorder: 'rgba(148, 163, 184, 0.18)',
      titleColor: '#f1f5f9',
      metaColor: '#94a3b8',
      channelColor: '#cbd5e1',
      durationBg: 'rgba(15, 23, 42, 0.88)',
      durationColor: '#ffffff',
      shadowColor: 'rgba(2, 6, 23, 0.62)',
      dividerColor: 'rgba(148, 163, 184, 0.12)',
      isLight: false,
    },
    {
      id: 'crimson',
      name: 'Crimson',
      swatch: ['#ef4444', '#7f1d1d'],
      backdrop: ['#dc2626', '#450a0a'],
      backdropAngle: 135,
      cardBg: '#181014',
      cardBorder: 'rgba(252, 165, 165, 0.16)',
      titleColor: '#fff1f2',
      metaColor: '#fca5a5',
      channelColor: '#fecdd3',
      durationBg: 'rgba(24, 16, 20, 0.88)',
      durationColor: '#ffffff',
      shadowColor: 'rgba(69, 10, 10, 0.62)',
      dividerColor: 'rgba(252, 165, 165, 0.12)',
      isLight: false,
    },
    {
      id: 'sunset',
      name: 'Sunset',
      swatch: ['#fb7185', '#f59e0b'],
      backdrop: ['#f43f5e', '#f59e0b'],
      backdropAngle: 135,
      cardBg: '#1a1216',
      cardBorder: 'rgba(255, 237, 213, 0.18)',
      titleColor: '#fff7ed',
      metaColor: '#fdba74',
      channelColor: '#fed7aa',
      durationBg: 'rgba(26, 18, 22, 0.88)',
      durationColor: '#ffffff',
      shadowColor: 'rgba(124, 45, 18, 0.45)',
      dividerColor: 'rgba(255, 237, 213, 0.12)',
      isLight: false,
    },
    {
      id: 'ocean',
      name: 'Ocean',
      swatch: ['#06b6d4', '#1d4ed8'],
      backdrop: ['#06b6d4', '#1e40af'],
      backdropAngle: 135,
      cardBg: '#0c1824',
      cardBorder: 'rgba(165, 243, 252, 0.18)',
      titleColor: '#ecfeff',
      metaColor: '#67e8f9',
      channelColor: '#bae6fd',
      durationBg: 'rgba(12, 24, 36, 0.88)',
      durationColor: '#ffffff',
      shadowColor: 'rgba(8, 47, 73, 0.55)',
      dividerColor: 'rgba(165, 243, 252, 0.12)',
      isLight: false,
    },
    {
      id: 'emerald',
      name: 'Emerald',
      swatch: ['#10b981', '#064e3b'],
      backdrop: ['#10b981', '#065f46'],
      backdropAngle: 135,
      cardBg: '#0d1a16',
      cardBorder: 'rgba(167, 243, 208, 0.18)',
      titleColor: '#ecfdf5',
      metaColor: '#6ee7b7',
      channelColor: '#a7f3d0',
      durationBg: 'rgba(13, 26, 22, 0.88)',
      durationColor: '#ffffff',
      shadowColor: 'rgba(6, 78, 59, 0.52)',
      dividerColor: 'rgba(167, 243, 208, 0.12)',
      isLight: false,
    },
    {
      id: 'violet',
      name: 'Violet',
      swatch: ['#a855f7', '#4338ca'],
      backdrop: ['#9333ea', '#312e81'],
      backdropAngle: 135,
      cardBg: '#161124',
      cardBorder: 'rgba(216, 180, 254, 0.18)',
      titleColor: '#faf5ff',
      metaColor: '#c4b5fd',
      channelColor: '#ddd6fe',
      durationBg: 'rgba(22, 17, 36, 0.88)',
      durationColor: '#ffffff',
      shadowColor: 'rgba(49, 46, 129, 0.56)',
      dividerColor: 'rgba(216, 180, 254, 0.12)',
      isLight: false,
    },
    {
      id: 'rose',
      name: 'Rose',
      swatch: ['#f472b6', '#be185d'],
      backdrop: ['#f472b6', '#9d174d'],
      backdropAngle: 135,
      cardBg: '#ffffff',
      cardBorder: 'rgba(157, 23, 77, 0.10)',
      titleColor: '#1f1219',
      metaColor: '#831843',
      channelColor: '#4c1d3d',
      durationBg: 'rgba(31, 18, 25, 0.85)',
      durationColor: '#ffffff',
      shadowColor: 'rgba(131, 24, 67, 0.28)',
      dividerColor: 'rgba(157, 23, 77, 0.10)',
      isLight: true,
    },
    {
      id: 'gold',
      name: 'Gold',
      swatch: ['#fbbf24', '#92400e'],
      backdrop: ['#f59e0b', '#78350f'],
      backdropAngle: 135,
      cardBg: '#171410',
      cardBorder: 'rgba(253, 230, 138, 0.20)',
      titleColor: '#fffbeb',
      metaColor: '#fcd34d',
      channelColor: '#fde68a',
      durationBg: 'rgba(23, 20, 16, 0.88)',
      durationColor: '#ffffff',
      shadowColor: 'rgba(120, 53, 15, 0.55)',
      dividerColor: 'rgba(253, 230, 138, 0.12)',
      isLight: false,
    },
  ];

  const COMMENT_THEMES = {
    dark: {
      id: 'dark',
      name: 'Dark',
      backdrop: ['#1f2430', '#0e1015'],
      cardBg: '#14161a',
      headerBg: '#1c1f26',
      cardBorder: 'rgba(255, 255, 255, 0.10)',
      titleColor: '#f8fafc',
      authorColor: '#f8fafc',
      textColor: '#e5e7eb',
      metaColor: '#9ca3af',
      replyBg: 'rgba(255, 255, 255, 0.04)',
      replyBorder: 'rgba(255, 255, 255, 0.12)',
      shadowColor: 'rgba(0, 0, 0, 0.52)',
    },
    light: {
      id: 'light',
      name: 'Light',
      backdrop: ['#eef2f8', '#d5dfec'],
      cardBg: '#ffffff',
      headerBg: '#f8fafc',
      cardBorder: 'rgba(15, 23, 42, 0.09)',
      titleColor: '#0f172a',
      authorColor: '#0f172a',
      textColor: '#1e293b',
      metaColor: '#64748b',
      replyBg: '#f8fafc',
      replyBorder: 'rgba(15, 23, 42, 0.12)',
      shadowColor: 'rgba(15, 23, 42, 0.16)',
    },
  };

  // Ostendo video screenshot annotation: 4 colors and 3 brush sizes.
  const BRUSH_COLORS = [
    { id: 'red', name: 'Red', hex: '#ef4444' },
    { id: 'yellow', name: 'Yellow', hex: '#facc15' },
    { id: 'green', name: 'Green', hex: '#22c55e' },
    { id: 'blue', name: 'Blue', hex: '#38bdf8' },
  ];

  const BRUSH_SIZES = [
    { id: 'sm', name: 'Thin', px: 4 },
    { id: 'md', name: 'Medium', px: 9 },
    { id: 'lg', name: 'Thick', px: 16 },
  ];

  const DEFAULT_SETTINGS = {
    variant: 'full',          // 'full' | 'slim' | 'raw'
    themeId: 'dark',          // one of TILE_THEMES[*].id
    showDuration: true,       // show video length pill on thumbnail
    metaMode: 'both',         // 'views' | 'age' | 'both'
    showOutlier: true,        // show outlier indicator on final card
    outlierStyle: 'detailed', // 'compact' (4.2x) | 'detailed' (4.2x • 180K med)
    commentTheme: 'dark',     // 'dark' | 'light'
    showReply: true,          // show 1st reply in comment card when present
    showCommentVideoHeader: true,
    showFeedBadges: false,    // optional inline outlier badges while browsing YouTube
    shortcut: {
      ctrlKey: true,
      altKey: false,
      shiftKey: false,
      metaKey: false,
      key: 'd',
      label: 'Ctrl+D',
    },
  };

  function getTileTheme(id) {
    return TILE_THEMES.find((t) => t.id === id) || TILE_THEMES[0];
  }

  function getCommentTheme(id) {
    return COMMENT_THEMES[id] || COMMENT_THEMES.dark;
  }

  const api = {
    TILE_THEMES,
    COMMENT_THEMES,
    BRUSH_COLORS,
    BRUSH_SIZES,
    DEFAULT_SETTINGS,
    getTileTheme,
    getCommentTheme,
  };

  globalThis.OstendoThemes = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
