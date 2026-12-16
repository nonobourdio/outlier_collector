// Exact Ostendo 10 color themes (2 base themes: Dark/Light × 5 color accents: Neutral, Blue, Red, Green, Pink),
// 2 comment themes, 4 drawing brush colors × 3 sizes, and export resolution presets (S/M/L).
(() => {
  const BASE_THEMES = ['dark', 'light'];

  const ACCENT_OPTIONS = [
    { id: 'neutral', nameDark: 'Black', nameLight: 'White', dotDark: '#141414', dotLight: '#f5f5f5' },
    { id: 'blue', nameDark: 'Blue', nameLight: 'Blue', dotDark: '#2a4d8f', dotLight: '#3b6cb7' },
    { id: 'red', nameDark: 'Red', nameLight: 'Red', dotDark: '#a63434', dotLight: '#d15a5a' },
    { id: 'green', nameDark: 'Green', nameLight: 'Green', dotDark: '#2c8a3e', dotLight: '#59c96c' },
    { id: 'pink', nameDark: 'Pink', nameLight: 'Pink', dotDark: '#a83c8c', dotLight: '#d96cc1' },
  ];

  const TILE_THEMES = [
    // Dark base themes (5)
    {
      id: 'dark-neutral',
      base: 'dark',
      accent: 'neutral',
      name: 'Dark – Black',
      swatch: ['#262626', '#141414'],
      cardBg: 'rgb(20, 20, 20)',
      pillBg: 'rgba(48, 48, 48, 0.5)',
      cardBorder: 'rgba(255, 255, 255, 0.12)',
      titleColor: 'rgb(255, 255, 255)',
      metaColor: 'rgb(205, 205, 205)',
      durationBg: 'rgba(0, 0, 0, 0.6)',
      durationColor: 'rgb(255, 255, 255)',
      dividerColor: 'rgba(255, 255, 255, 0.10)',
      isLight: false,
    },
    {
      id: 'dark-blue',
      base: 'dark',
      accent: 'blue',
      name: 'Dark – Blue',
      swatch: ['#273469', '#141432'],
      cardBg: 'rgb(20, 20, 50)',
      pillBg: 'rgba(38, 47, 74, 0.5)',
      cardBorder: 'rgba(161, 170, 206, 0.18)',
      titleColor: 'rgb(255, 255, 255)',
      metaColor: 'rgb(161, 170, 206)',
      durationBg: 'rgba(0, 0, 50, 0.6)',
      durationColor: 'rgb(255, 255, 255)',
      dividerColor: 'rgba(161, 170, 206, 0.15)',
      isLight: false,
    },
    {
      id: 'dark-red',
      base: 'dark',
      accent: 'red',
      name: 'Dark – Red',
      swatch: ['#6e2626', '#321414'],
      cardBg: 'rgb(50, 20, 20)',
      pillBg: 'rgba(74, 38, 38, 0.5)',
      cardBorder: 'rgba(187, 99, 99, 0.22)',
      titleColor: 'rgb(255, 227, 227)',
      metaColor: 'rgb(187, 99, 99)',
      durationBg: 'rgba(50, 0, 0, 0.6)',
      durationColor: 'rgb(255, 227, 227)',
      dividerColor: 'rgba(187, 99, 99, 0.18)',
      isLight: false,
    },
    {
      id: 'dark-green',
      base: 'dark',
      accent: 'green',
      name: 'Dark – Green',
      swatch: ['#286428', '#143214'],
      cardBg: 'rgb(20, 50, 20)',
      pillBg: 'rgba(46, 74, 38, 0.5)',
      cardBorder: 'rgba(95, 189, 101, 0.22)',
      titleColor: 'rgb(204, 255, 197)',
      metaColor: 'rgb(95, 189, 101)',
      durationBg: 'rgba(0, 50, 0, 0.6)',
      durationColor: 'rgb(204, 255, 197)',
      dividerColor: 'rgba(95, 189, 101, 0.18)',
      isLight: false,
    },
    {
      id: 'dark-pink',
      base: 'dark',
      accent: 'pink',
      name: 'Dark – Pink',
      swatch: ['#69265f', '#321430'],
      cardBg: 'rgb(50, 20, 48)',
      pillBg: 'rgba(74, 38, 67, 0.5)',
      cardBorder: 'rgba(196, 93, 170, 0.22)',
      titleColor: 'rgb(255, 197, 232)',
      metaColor: 'rgb(196, 93, 170)',
      durationBg: 'rgba(50, 0, 40, 0.6)',
      durationColor: 'rgb(255, 197, 232)',
      dividerColor: 'rgba(196, 93, 170, 0.18)',
      isLight: false,
    },

    // Light base themes (5)
    {
      id: 'light-neutral',
      base: 'light',
      accent: 'neutral',
      name: 'Light – White',
      swatch: ['#ffffff', '#e5e5e5'],
      cardBg: 'rgb(245, 245, 245)',
      pillBg: 'rgba(192, 192, 192, 0.5)',
      cardBorder: 'rgba(0, 0, 0, 0.10)',
      titleColor: 'rgb(0, 0, 0)',
      metaColor: 'rgb(77, 77, 77)',
      durationBg: 'rgba(255, 255, 255, 0.6)',
      durationColor: 'rgb(0, 0, 0)',
      dividerColor: 'rgba(0, 0, 0, 0.09)',
      isLight: true,
    },
    {
      id: 'light-blue',
      base: 'light',
      accent: 'blue',
      name: 'Light – Blue',
      swatch: ['#d9e3fb', '#a5c0ea'],
      cardBg: 'rgb(217, 227, 251)',
      pillBg: 'rgba(165, 192, 234, 0.5)',
      cardBorder: 'rgba(64, 99, 151, 0.18)',
      titleColor: 'rgb(10, 42, 85)',
      metaColor: 'rgb(64, 99, 151)',
      durationBg: 'rgba(217, 227, 251, 0.6)',
      durationColor: 'rgb(10, 42, 85)',
      dividerColor: 'rgba(64, 99, 151, 0.14)',
      isLight: true,
    },
    {
      id: 'light-red',
      base: 'light',
      accent: 'red',
      name: 'Light – Red',
      swatch: ['#fbd9d9', '#eaa5a5'],
      cardBg: 'rgb(251, 217, 217)',
      pillBg: 'rgba(234, 165, 165, 0.5)',
      cardBorder: 'rgba(151, 64, 64, 0.18)',
      titleColor: 'rgb(85, 10, 10)',
      metaColor: 'rgb(151, 64, 64)',
      durationBg: 'rgba(251, 217, 217, 0.6)',
      durationColor: 'rgb(85, 10, 10)',
      dividerColor: 'rgba(151, 64, 64, 0.14)',
      isLight: true,
    },
    {
      id: 'light-green',
      base: 'light',
      accent: 'green',
      name: 'Light – Green',
      swatch: ['#ddfbd9', '#b1eaa5'],
      cardBg: 'rgb(221, 251, 217)',
      pillBg: 'rgba(177, 234, 165, 0.5)',
      cardBorder: 'rgba(64, 151, 74, 0.22)',
      titleColor: 'rgb(51, 85, 10)',
      metaColor: 'rgb(64, 151, 74)',
      durationBg: 'rgba(221, 251, 217, 0.6)',
      durationColor: 'rgb(51, 85, 10)',
      dividerColor: 'rgba(64, 151, 74, 0.16)',
      isLight: true,
    },
    {
      id: 'light-pink',
      base: 'light',
      accent: 'pink',
      name: 'Light – Pink',
      swatch: ['#fbd9f4', '#eaa5d9'],
      cardBg: 'rgb(251, 217, 244)',
      pillBg: 'rgba(234, 165, 217, 0.5)',
      cardBorder: 'rgba(172, 75, 148, 0.18)',
      titleColor: 'rgb(121, 31, 103)',
      metaColor: 'rgb(172, 75, 148)',
      durationBg: 'rgba(251, 217, 244, 0.6)',
      durationColor: 'rgb(121, 31, 103)',
      dividerColor: 'rgba(172, 75, 148, 0.14)',
      isLight: true,
    },
  ];

  const COMMENT_THEMES = {
    dark: {
      id: 'dark',
      name: 'Dark',
      cardBg: 'rgb(20, 20, 20)',
      pillBg: 'rgba(48, 48, 48, 0.55)',
      cardBorder: 'rgba(255, 255, 255, 0.12)',
      titleColor: 'rgb(255, 255, 255)',
      authorColor: 'rgb(170, 170, 170)',
      textColor: 'rgb(245, 245, 245)',
      metaColor: 'rgb(180, 180, 180)',
      dividerColor: 'rgba(255, 255, 255, 0.10)',
      isLight: false,
    },
    light: {
      id: 'light',
      name: 'Light',
      cardBg: 'rgb(245, 245, 245)',
      pillBg: 'rgba(192, 192, 192, 0.5)',
      cardBorder: 'rgba(0, 0, 0, 0.10)',
      titleColor: 'rgb(0, 0, 0)',
      authorColor: 'rgb(96, 96, 96)',
      textColor: 'rgb(15, 15, 15)',
      metaColor: 'rgb(77, 77, 77)',
      dividerColor: 'rgba(0, 0, 0, 0.09)',
      isLight: true,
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
    { id: 'sm', name: 'S', px: 4 },
    { id: 'md', name: 'M', px: 9 },
    { id: 'lg', name: 'L', px: 16 },
  ];

  // Ostendo export resolution presets (S | M | L) controlling output pixel scale.
  const EXPORT_RESOLUTIONS = {
    S: { id: 'S', label: 'S', scale: 1.5 }, // ~750px wide tile PNG
    M: { id: 'M', label: 'M', scale: 2.2 }, // ~1100px wide tile PNG
    L: { id: 'L', label: 'L', scale: 3.0 }, // ~1500px wide tile PNG
  };

  const DEFAULT_SETTINGS = {
    settingsVersion: 2,         // bumps when defaults expand (v2 enables feed outlier badges + hover card)
    variant: 'full',            // 'full' | 'slim' | 'raw'
    themeBase: 'dark',          // 'dark' | 'light'
    themeAccent: 'neutral',     // 'neutral' | 'blue' | 'red' | 'green' | 'pink'
    themeId: 'dark-neutral',    // derived `${themeBase}-${themeAccent}`
    showDuration: true,         // show video length pill on thumbnail
    metaMode: 'views',          // 'views' | 'age' | 'none'
    showOutlier: true,          // show outlier indicator on final card
    outlierStyle: 'compact',    // 'compact' (4.2x) | 'detailed' (4.2x • 180K med)
    commentTheme: 'dark',       // 'dark' | 'light'
    showReply: true,            // show 1st reply in comment card when present
    dismissAfterExport: false,  // Ostendo "Dismiss After Save / Copy" switch
    exportResolution: 'M',      // 'S' | 'M' | 'L'
    showFeedBadges: true,       // show outlier badges & hover performance card on YouTube feeds
    shortcut: {
      ctrlKey: true,
      altKey: false,
      shiftKey: false,
      metaKey: false,
      key: 'd',
      label: 'Ctrl+D',
    },
  };

  function resolveThemeId(base, accent) {
    const b = base === 'light' ? 'light' : 'dark';
    const a = ACCENT_OPTIONS.some((x) => x.id === accent) ? accent : 'neutral';
    return `${b}-${a}`;
  }

  function getTileTheme(idOrBase, maybeAccent) {
    if (maybeAccent) {
      const resolved = resolveThemeId(idOrBase, maybeAccent);
      return TILE_THEMES.find((t) => t.id === resolved) || TILE_THEMES[0];
    }
    // Support legacy ids gracefully
    if (idOrBase === 'dark') return TILE_THEMES[0];
    if (idOrBase === 'light') return TILE_THEMES[5];
    return TILE_THEMES.find((t) => t.id === idOrBase) || TILE_THEMES[0];
  }

  function getCommentTheme(id) {
    return COMMENT_THEMES[id] || COMMENT_THEMES.dark;
  }

  function getExportScale(resId) {
    return (EXPORT_RESOLUTIONS[resId] || EXPORT_RESOLUTIONS.M).scale;
  }

  const api = {
    BASE_THEMES,
    ACCENT_OPTIONS,
    TILE_THEMES,
    COMMENT_THEMES,
    BRUSH_COLORS,
    BRUSH_SIZES,
    EXPORT_RESOLUTIONS,
    DEFAULT_SETTINGS,
    resolveThemeId,
    getTileTheme,
    getCommentTheme,
    getExportScale,
  };

  globalThis.OstendoThemes = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
