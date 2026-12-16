#!/usr/bin/env python3
"""Render icons/icon.svg into crisp supersampled PNG extension icons (16, 32, 48, 128px)."""

import base64
import os
import shutil
import subprocess
import sys
import tempfile
from PIL import Image

SIZES = [16, 32, 48, 128]
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ICONS_DIR = os.path.join(ROOT, "icons")
SVG_PATH = os.path.join(ICONS_DIR, "icon.svg")
RENDER_SIZE = 1024


def render_svg_to_png(svg_path: str, out_png: str, size: int) -> None:
    """Render SVG with transparent background using best available vector renderer."""
    # 1. Try rsvg-convert
    if shutil.which("rsvg-convert"):
        subprocess.run(
            ["rsvg-convert", "-w", str(size), "-h", str(size), "-o", out_png, svg_path],
            check=True,
        )
        return

    # 2. Try cairosvg
    try:
        import cairosvg  # type: ignore

        cairosvg.svg2png(url=svg_path, write_to=out_png, output_width=size, output_height=size)
        return
    except ImportError:
        pass

    # 3. Try Playwright Chromium (preserves full SVG spec + transparent PNG background)
    try:
        from playwright.sync_api import sync_playwright  # type: ignore

        with open(svg_path, "rb") as f:
            svg_b64 = base64.b64encode(f.read()).decode("ascii")
        html = (
            "<!doctype html><html><body style='margin:0;padding:0;background:transparent;"
            f"width:{size}px;height:{size}px;overflow:hidden;'>"
            f"<img src='data:image/svg+xml;base64,{svg_b64}' "
            f"style='width:{size}px;height:{size}px;display:block;'/>"
            "</body></html>"
        )
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page(viewport={"width": size, "height": size}, device_scale_factor=1)
            page.set_content(html, wait_until="load")
            page.screenshot(path=out_png, omit_background=True)
            browser.close()
        return
    except Exception:
        pass

    # 4. Fallback: headless Chrome screenshot
    chrome = shutil.which("google-chrome") or shutil.which("chromium") or shutil.which("chromium-browser")
    if chrome:
        with tempfile.TemporaryDirectory() as tmp:
            with open(svg_path, "rb") as f:
                svg_b64 = base64.b64encode(f.read()).decode("ascii")
            html_path = os.path.join(tmp, "render.html")
            with open(html_path, "w", encoding="utf-8") as f:
                f.write(
                    "<!doctype html><html><body style='margin:0;padding:0;background:transparent;"
                    f"width:{size}px;height:{size}px;overflow:hidden;'>"
                    f"<img src='data:image/svg+xml;base64,{svg_b64}' "
                    f"style='width:{size}px;height:{size}px;display:block;'/>"
                    "</body></html>"
                )
            subprocess.run(
                [
                    chrome,
                    "--headless=new",
                    "--disable-gpu",
                    "--no-sandbox",
                    "--default-background-color=00000000",
                    f"--window-size={size},{size}",
                    f"--screenshot={out_png}",
                    f"file://{html_path}",
                ],
                check=True,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
            return

    raise RuntimeError(
        "No SVG renderer found. Install rsvg-convert, cairosvg, playwright, or google-chrome."
    )


def main() -> None:
    if not os.path.exists(SVG_PATH):
        raise FileNotFoundError(f"Missing source SVG: {SVG_PATH}")

    os.makedirs(ICONS_DIR, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        master_png = os.path.join(tmp, "master.png")
        render_svg_to_png(SVG_PATH, master_png, RENDER_SIZE)
        master = Image.open(master_png).convert("RGBA")

        for size in SIZES:
            out_path = os.path.join(ICONS_DIR, f"icon-{size}.png")
            resized = master.resize((size, size), Image.Resampling.LANCZOS)
            resized.save(out_path, "PNG", optimize=True)
            print(f"Wrote {out_path} ({resized.size[0]}x{resized.size[1]}, mode={resized.mode})")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"Error: {exc}", file=sys.stderr)
        sys.exit(1)
