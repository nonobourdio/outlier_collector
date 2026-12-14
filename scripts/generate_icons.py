#!/usr/bin/env python3
"""Generate crisp supersampled PNG icons for Outlier Collector (Ostendo + Outlier Tracker)."""

import math
import os
from PIL import Image, ImageDraw

SIZES = [16, 32, 48, 128]
OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "icons")


def draw_icon(size: int) -> Image.Image:
    scale = 4
    s = size * scale
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Rounded square gradient background (deep obsidian to slate indigo)
    radius = int(s * 0.24)
    bg = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    bg_px = bg.load()
    for y in range(s):
        t = y / max(s - 1, 1)
        r = int(18 + (32 - 18) * t)
        g = int(20 + (24 - 20) * t)
        b = int(34 + (54 - 34) * t)
        for x in range(s):
            tx = x / max(s - 1, 1)
            rr = min(255, int(r + 14 * tx))
            gg = min(255, int(g + 8 * tx))
            bb = min(255, int(b + 20 * tx))
            bg_px[x, y] = (rr, gg, bb, 255)

    mask = Image.new("L", (s, s), 0)
    mask_draw = ImageDraw.Draw(mask)
    mask_draw.rounded_rectangle([0, 0, s - 1, s - 1], radius=radius, fill=255)
    img.paste(bg, (0, 0), mask)

    # Subtle outer rim highlight
    stroke_w = max(scale, int(s * 0.025))
    draw.rounded_rectangle(
        [stroke_w // 2, stroke_w // 2, s - 1 - stroke_w // 2, s - 1 - stroke_w // 2],
        radius=radius,
        outline=(255, 255, 255, 38),
        width=stroke_w,
    )

    cx, cy = s / 2.0, s / 2.0

    # Eye outline (almond shape via smooth polygon)
    eye_rx = s * 0.35
    eye_ry = s * 0.21
    pts = []
    steps = 96
    for i in range(steps):
        theta = 2 * math.pi * i / steps
        # Pinch horizontal ends for an almond/eye silhouette
        x = cx + eye_rx * math.cos(theta)
        y = cy + eye_ry * (math.sin(theta) ** 3 * 0.35 + math.sin(theta) * 0.65)
        pts.append((x, y))

    # Filled soft glow inside eye
    draw.polygon(pts, fill=(255, 255, 255, 22))
    # Crisp white eye border
    line_w = max(scale, int(s * 0.055))
    for i in range(len(pts)):
        p1 = pts[i]
        p2 = pts[(i + 1) % len(pts)]
        draw.line([p1, p2], fill=(248, 250, 252, 245), width=line_w, joint="curve")

    # Iris ring (emerald outlier accent #1e9e5a -> bright emerald #22c55e)
    iris_r = s * 0.145
    draw.ellipse(
        [cx - iris_r, cy - iris_r, cx + iris_r, cy + iris_r],
        fill=(30, 158, 90, 255),
        outline=(110, 231, 183, 255),
        width=max(scale // 2, int(s * 0.022)),
    )

    # Pupil
    pupil_r = s * 0.062
    draw.ellipse(
        [cx - pupil_r, cy - pupil_r, cx + pupil_r, cy + pupil_r],
        fill=(15, 23, 42, 255),
    )

    # Specular glint
    glint_r = s * 0.028
    gx = cx - iris_r * 0.38
    gy = cy - iris_r * 0.38
    draw.ellipse(
        [gx - glint_r, gy - glint_r, gx + glint_r, gy + glint_r],
        fill=(255, 255, 255, 235),
    )

    # Top-right outlier badge dot (crimson #d62d4a for 10x vibe)
    dot_r = s * 0.11
    dx = s * 0.78
    dy = s * 0.22
    draw.ellipse(
        [dx - dot_r, dy - dot_r, dx + dot_r, dy + dot_r],
        fill=(214, 45, 74, 255),
        outline=(18, 20, 34, 255),
        width=max(scale // 2, int(s * 0.03)),
    )

    return img.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    os.makedirs(OUT_DIR, exist_ok=True)
    for size in SIZES:
        path = os.path.join(OUT_DIR, f"icon-{size}.png")
        draw_icon(size).save(path, "PNG")
        print(f"Wrote {path}")


if __name__ == "__main__":
    main()
