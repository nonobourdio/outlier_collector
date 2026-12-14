# Outlier Collector – YouTube Card Capture + Outlier Indicator

A Manifest V3 Chrome extension inspired by **Ostendo – Capture Beautiful YouTube Screenshots**, with a built-in **Outlier Indicator** on every captured card powered by the exact format-aware methodology from [Forward-Future/outlier-tracker](https://github.com/Forward-Future/outlier-tracker).

## Features

- **Capture Beautiful Thumbnail Tiles**
  - **2 Size Variants** (`Full` and `Slim`) plus **Raw Thumbnail** mode (automatically fetches the highest available resolution: `maxresdefault` → `sddefault` → `hqdefault`).
  - **10 Color Themes** (Dark, Light, Midnight, Crimson, Sunset, Ocean, Emerald, Violet, Rose, Gold).
  - **Customizable Card Details**: Show/hide video length pill, switch between view count / video age / both.
  - **Integrated Outlier Indicator on the Final Card**:
    - Automatically calculates `views ÷ channel median` using the newest **30 mature uploads (≥2 days old, minimum 3 peers)** in the same format (Shorts ≤3 min vs. long-form >3 min).
    - Color-coded using `outlier-tracker`'s exact performance tiers:
      - `< 1x` Slate/Gray (`#3c3c3c`)
      - `1x–2x` Steel Blue (`#5a6e8c`)
      - `2x–5x` Emerald (`#1e9e5a`)
      - `5x–10x` Amber (`#e08a00`)
      - `10x+` Crimson (`#d62d4a`)
    - Switch between **Compact** (`4.2x`) and **Detailed** (`4.2x vs 180K med`) badge styles, or toggle off per card.
- **Capture YouTube Comments**
  - **2 Themes** (`Dark` and `Light`).
  - Option to include the comment + **1st reply**, plus a top **source video context banner** with the video's outlier badge.
- **Capture & Annotate Video Screenshots**
  - Grab crisp native-resolution frames from the YouTube player.
  - Draw directly on the frame with **4 brush colors** and **3 brush sizes**, with Undo & Clear.
- **One-Click Copy or Download**
  - High-DPI (`2x`) PNG export via an untainted HTML5 Canvas renderer — copy straight to your clipboard or download locally.
- **Fast YouTube Triggers**
  - Ostendo-style eye button injected into YouTube's top-right header.
  - Customizable keyboard shortcut (default `Ctrl+D`, editable in the extension popup).
  - Optional toggle in the popup to also display inline outlier badges while browsing YouTube feeds.

## Install (Unpacked in Chrome / Edge / Arc / Brave)

1. Clone this repository (or extract a release ZIP from `dist/`).
2. Open `chrome://extensions` and enable **Developer mode**.
3. Click **Load unpacked** and select this repository's root folder (where `manifest.json` lives).
4. Open the extension popup → **YouTube API Key & Settings** to enter your free **YouTube Data API v3** key (stored locally in Chrome sync storage, never bundled).
5. Visit `https://www.youtube.com`, click the eye icon in the top-right header (or press `Ctrl+D`), and click any video card, comment, or video player!

## Development & Testing

Requires Node.js 22+ and Python 3 (zero external npm dependencies):

```bash
npm run check   # Syntax-check all JS files
npm test        # Run unit tests (outlier math, themes, manifest integrity)
npm run build   # Package a clean extension ZIP into dist/
```
