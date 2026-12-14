# Outlier Collector – YouTube Card Capture + Outlier Indicator

A Manifest V3 Chrome extension matching the **Ostendo – Capture Beautiful YouTube Screenshots** UI and workflow, with an integrated **Outlier Indicator** on every captured card powered by the exact format-aware methodology from [Forward-Future/outlier-tracker](https://github.com/Forward-Future/outlier-tracker).

## Features

- **Ostendo-Matched Thumbnail Tiles**
  - **2 Size Variants** (`Full` vertical & `Slim` horizontal) with transparent rounded corners, subtle ambient thumbnail glow, frosted duration pill, `Roboto` Medium 2-line title, and rounded bottom metadata pill (`Channel ✓` + highlight metric) — plus **Raw Thumb** mode (`maxresdefault` → `sddefault` → `hqdefault`).
  - **Exact 10 Color Themes** (Dark & Light × 5 color accents: Black/White, Blue, Red, Green, Pink).
  - **Floating Editor Controls directly over blurred YouTube**:
    - Top: `Copy To Clipboard` and `Download Image` pill buttons.
    - Left: Lightbulb (`Dark ↔ Light`) + 5 accent color dots.
    - Right: Shape (`Full ↔ Slim`), Clock (show/hide duration), Eye (cycle `Views → Age → Both → None`), and Outlier toggle (`Compact → Detailed → Hidden`).
    - Bottom: `Thumb | Tile` switcher + live outlier status chip.
- **Integrated Outlier Indicator on the Final Card**
  - Embedded cleanly inside the card's bottom metadata pill bar (and comment card video header).
  - Exact `Forward-Future/outlier-tracker` scoring: `views ÷ channel median` of the newest **30 mature uploads (≥ 2 days old, min 3 peers)** separated by format (Shorts ≤ 3 min vs. long-form > 3 min).
  - Exact color tiers: `<1x` `#3c3c3c`, `1–2x` `#5a6e8c`, `2–5x` `#1e9e5a`, `5–10x` `#e08a00`, `10x+` `#d62d4a`.
- **Ostendo Comment Tiles**
  - Embedded Slim Tile video context header + hairline divider + circular avatar, `@handle`, verified badge, comment text, and indented **1st reply**, in `Dark` or `Light` theme.
- **Video Frame Screenshots & Freehand Drawing**
  - Auto-pauses playback, lifts the frame into a dark rounded border, and provides **4 brush colors** and **3 brush sizes** (`S` / `M` / `L`) with Undo & Clear.
- **Ostendo-Style Toolbar Popup**
  - Live interactive **Preview Tile**, side-by-side `Shape | Theme | Highlight` controls, 5 color dots, `Dismiss After Save / Copy` switch, `Export Resolution` (`S | M | L`), optional YouTube feed outlier badges toggle, and customizable shortcut key (default `Ctrl+D`).

## Install (Unpacked in Chrome / Edge / Arc / Brave)

1. Clone this repository (or extract the release ZIP from `dist/`).
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select this repository's root folder (where `manifest.json` lives).
4. Open the extension popup → **YouTube Data API Key & Settings** to enter your free **YouTube Data API v3** key (stored in Chrome sync storage, never bundled).
5. Visit `https://www.youtube.com`, click the eye button next to your profile avatar (or press `Ctrl+D`), and click any video card, comment, or video player.

## Development & Testing

Requires Node.js 22+ and Python 3 (zero external npm dependencies):

```bash
npm run check   # Syntax-check all JS files
npm test        # Run unit tests (outlier math, themes, manifest integrity)
npm run build   # Package a clean extension ZIP into dist/
```
