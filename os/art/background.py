#!/usr/bin/env python3
"""Draws the SwarmOS background: the mesh over a dark sky, in the colors of the app (src/index.css).

    python3 os/art/background.py os/files/usr/share/swarmos/background.jpg

Needs numpy and Pillow. The picture is kept in the repository, so the build needs neither.
"""
import colorsys
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

WIDTH, HEIGHT = 2560, 1440
FINE = 2  # lines are drawn this much larger and brought down, which smooths them


def hsl(hue, saturation, light):
    return np.array(colorsys.hls_to_rgb(hue / 360, light / 100, saturation / 100), dtype=np.float32)


PINK, TEAL = hsl(326, 71, 62), hsl(174, 59, 56)
TOP, BOTTOM = hsl(247, 72, 8), hsl(253, 82, 2)


def glow(x, y, at_x, at_y, reach):
    """1 at the point, falling to nothing at `reach` (a share of the width)."""
    far = np.hypot(x - at_x, (y - at_y) * HEIGHT / WIDTH) / reach
    return np.clip(1 - far, 0, 1) ** 2


def mesh(random):
    """Nodes, denser towards the lower edge, each tied to the nearest few."""
    count = 150
    x = random.uniform(-0.05, 1.05, count)
    y = 1 - random.beta(1.5, 3.2, count) * 1.05
    nodes = np.stack([x, y], axis=1)
    lines = set()
    for index, node in enumerate(nodes):
        far = np.hypot(nodes[:, 0] - node[0], (nodes[:, 1] - node[1]) * HEIGHT / WIDTH)
        for other in np.argsort(far)[1:4]:
            if far[other] < 0.16:
                lines.add((min(index, other), max(index, other)))
    return nodes, sorted(lines)


def main(out):
    random = np.random.default_rng(1618)
    y, x = np.mgrid[0:HEIGHT, 0:WIDTH].astype(np.float32)
    x /= WIDTH
    y /= HEIGHT

    down = np.clip(y / 0.6, 0, 1)[..., None]
    picture = TOP * (1 - down) + BOTTOM * down
    picture += PINK * 0.20 * glow(x, y, 0.5, -0.35, 0.75)[..., None]
    picture += TEAL * 0.10 * glow(x, y, 0.08, 0.2, 0.5)[..., None]
    picture += PINK * 0.08 * glow(x, y, 0.9, 0.1, 0.45)[..., None]
    # The edge of a world below, lit from behind.
    rim = np.hypot(x - 0.5, (y - 2.02) * HEIGHT / WIDTH)
    edge = np.exp(-((rim - 0.62) / 0.012) ** 2) + 0.5 * np.exp(-(np.clip(rim - 0.62, 0, None) / 0.09) ** 2)
    across = np.clip((x - 0.15) / 0.7, 0, 1)[..., None]
    picture += (PINK * (1 - across) + TEAL * across) * (0.55 * edge * (rim >= 0.612))[..., None]
    picture *= (1 - 0.92 * (rim < 0.62))[..., None]

    nodes, lines = mesh(random)
    size = (WIDTH * FINE, HEIGHT * FINE)
    threads, points = Image.new('L', size), Image.new('L', size)
    draw_threads, draw_points = ImageDraw.Draw(threads), ImageDraw.Draw(points)
    place = lambda node: (node[0] * size[0], node[1] * size[1])
    for one, other in lines:
        draw_threads.line([place(nodes[one]), place(nodes[other])], fill=255, width=FINE)
    for node in nodes:
        at, radius = place(node), random.uniform(2.2, 4.6) * FINE
        draw_points.ellipse([at[0] - radius, at[1] - radius, at[0] + radius, at[1] + radius], fill=255)
    small = lambda layer: np.asarray(layer.resize((WIDTH, HEIGHT), Image.LANCZOS), dtype=np.float32) / 255
    halo = small(points.resize((WIDTH // 2, HEIGHT // 2), Image.BILINEAR).filter(ImageFilter.GaussianBlur(7)))
    threads, points = small(threads), small(points)
    # The mesh fades towards the top, where the windows are, and is not drawn on the world below.
    shown = (np.clip((y - 0.18) / 0.6, 0, 1) * (rim > 0.625))[..., None]
    tint = PINK * (1 - x[..., None]) + TEAL * x[..., None]
    picture += tint * shown * (0.16 * threads + 0.75 * points + 1.6 * halo)[..., None]

    # A little grain, so that the soft parts don't show bands.
    picture += random.normal(0, 0.004, picture.shape[:2])[..., None]
    Image.fromarray((np.clip(picture, 0, 1) * 255 + 0.5).astype(np.uint8)).save(out, quality=88, subsampling=0, optimize=True)


if __name__ == '__main__':
    main(sys.argv[1])
