"""Render the app and extension PNG icons with the standard library only.

Usage: python -m scripts.render_icons
"""
from __future__ import annotations

import pathlib
import struct
import zlib

ROOT = pathlib.Path(__file__).resolve().parents[1]
BACKGROUND = (31, 111, 235)
FOREGROUND = (255, 255, 255)
ACCENT = (31, 111, 235)
SAMPLES = 4

HOUSE = [(0.50, 0.17), (0.84, 0.47), (0.75, 0.47), (0.75, 0.82), (0.25, 0.82), (0.25, 0.47), (0.16, 0.47)]
DOOR = [(0.44, 0.60), (0.56, 0.60), (0.56, 0.82), (0.44, 0.82)]
SCAN_LINES = [(0.31, 0.51, 0.69, 0.545), (0.31, 0.565, 0.40, 0.60), (0.60, 0.565, 0.69, 0.60)]
CORNER_RADIUS = 0.2

TARGETS = {
    "site/icon-192.png": 192,
    "site/icon-512.png": 512,
    "extension/icons/icon-16.png": 16,
    "extension/icons/icon-32.png": 32,
    "extension/icons/icon-48.png": 48,
    "extension/icons/icon-128.png": 128,
}


def inside_polygon(x, y, polygon):
    inside = False
    j = len(polygon) - 1
    for i, (xi, yi) in enumerate(polygon):
        xj, yj = polygon[j]
        if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def inside_rounded_square(x, y):
    r = CORNER_RADIUS
    cx = min(max(x, r), 1 - r)
    cy = min(max(y, r), 1 - r)
    return (x - cx) ** 2 + (y - cy) ** 2 <= r * r


def color_at(x, y):
    if not inside_rounded_square(x, y):
        return None
    if any(x0 <= x <= x1 and y0 <= y <= y1 for x0, y0, x1, y1 in SCAN_LINES):
        return ACCENT
    if inside_polygon(x, y, DOOR):
        return ACCENT
    if inside_polygon(x, y, HOUSE):
        return FOREGROUND
    return BACKGROUND


def pixel(px, py, size):
    totals = [0, 0, 0]
    covered = 0
    for sy in range(SAMPLES):
        for sx in range(SAMPLES):
            color = color_at((px + (sx + 0.5) / SAMPLES) / size, (py + (sy + 0.5) / SAMPLES) / size)
            if color:
                covered += 1
                for channel in range(3):
                    totals[channel] += color[channel]
    if not covered:
        return (0, 0, 0, 0)
    return (*(round(t / covered) for t in totals), round(255 * covered / SAMPLES ** 2))


def png(size):
    rows = bytearray()
    for py in range(size):
        rows.append(0)
        for px in range(size):
            rows.extend(pixel(px, py, size))

    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    header = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(bytes(rows), 9)) + chunk(b"IEND", b""))


def main():
    for relative, size in TARGETS.items():
        path = ROOT / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(png(size))


if __name__ == "__main__":
    main()
