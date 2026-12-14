#!/usr/bin/env python3
"""Package Outlier Collector into a clean, loadable release ZIP inside dist/."""

import json
import os
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, "dist")

ALLOWLIST = [
    "manifest.json",
    "icons/icon-16.png",
    "icons/icon-32.png",
    "icons/icon-48.png",
    "icons/icon-128.png",
    "src/outlier-math.js",
    "src/themes.js",
    "src/card-renderer.js",
    "src/background.js",
    "src/content.js",
    "src/content.css",
    "src/popup.html",
    "src/popup.css",
    "src/popup.js",
    "src/options.html",
    "src/options.css",
    "src/options.js",
]


def main() -> None:
    with open(os.path.join(ROOT, "manifest.json"), "r", encoding="utf-8") as f:
        version = json.load(f)["version"]

    os.makedirs(DIST, exist_ok=True)
    out_zip = os.path.join(DIST, f"outlier-collector-v{version}.zip")
    with zipfile.ZipFile(out_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel in ALLOWLIST:
            full = os.path.join(ROOT, rel)
            if not os.path.exists(full):
                raise FileNotFoundError(f"Missing allowlisted file: {rel}")
            zf.write(full, rel)
    print(f"Built {out_zip} ({os.path.getsize(out_zip):,} bytes)")


if __name__ == "__main__":
    main()
