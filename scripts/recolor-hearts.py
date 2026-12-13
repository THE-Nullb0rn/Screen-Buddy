#!/usr/bin/env python3
"""
Detect and recolor floating heart particles to strong red in pet/purr strips
(normal and headphones versions) for cat and dog.

Usage:
  python3 scripts/recolor-hearts.py [--dry-run] [--backup-dir /tmp/screen-buddy-strip-backup]
"""

import argparse
import shutil
from collections import deque
from pathlib import Path
from PIL import Image

CELL_W = 210
CELL_H = 300

TARGET_STRIPS = [
    ("dog", "src/renderer/src/assets/dog-sprite/anims/pet.png"),
    ("dog-hp", "src/renderer/src/assets/dog-sprite/anims/headphones/pet.png"),
    ("cat", "src/renderer/src/assets/cat-sprite/anims/purr.png"),
    ("cat-hp", "src/renderer/src/assets/cat-sprite/anims/headphones/purr.png"),
]

# Target shaded red palette (light, mid, dark)
RED_LIGHT = (0xFF, 0x5A, 0x5F)
RED_MID = (0xE6, 0x39, 0x46)
RED_DARK = (0xA4, 0x16, 0x1A)


def is_heart_hue(r, g, b, a):
    if a <= 20:
        return False
    mx = max(r, g, b)
    mn = min(r, g, b)
    if mx < 90 or mx == 0:
        return False
    sat = (mx - mn) / mx
    if sat < 0.28:
        return False
    # Pink/red/magenta: red clearly exceeds green, and red is not dominated by blue (rejects purple notes/cups)
    return (r - g) >= 28 and r >= int(b * 0.92)


def find_main_body_pixels(px, w, h):
    """Find the largest 4-connected opaque (alpha > 20) component (the animal body)."""
    visited = [[False] * w for _ in range(h)]
    best = set()
    for sy in range(h):
        for sx in range(w):
            if visited[sy][sx] or px[sx, sy][3] <= 20:
                continue
            q = deque([(sx, sy)])
            visited[sy][sx] = True
            comp = []
            while q:
                x, y = q.popleft()
                comp.append((x, y))
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                    nx, ny = x + dx, y + dy
                    if 0 <= nx < w and 0 <= ny < h and not visited[ny][nx] and px[nx, ny][3] > 20:
                        visited[ny][nx] = True
                        q.append((nx, ny))
            if len(comp) > len(best):
                best = set(comp)
    return best


def find_heart_components(px, w, h):
    body = find_main_body_pixels(px, w, h)
    # Also compute dilated body (1px) so pixels touching the animal body are excluded
    near_body = set(body)
    for bx, by in body:
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                nx, ny = bx + dx, by + dy
                if 0 <= nx < w and 0 <= ny < h:
                    near_body.add((nx, ny))

    visited = [[False] * w for _ in range(h)]
    hearts = []
    for sy in range(h):
        for sx in range(w):
            if visited[sy][sx] or (sx, sy) in near_body:
                continue
            r, g, b, a = px[sx, sy]
            if not is_heart_hue(r, g, b, a):
                continue
            q = deque([(sx, sy)])
            visited[sy][sx] = True
            comp = []
            touches_body = False
            while q:
                x, y = q.popleft()
                if (x, y) in near_body:
                    touches_body = True
                comp.append((x, y))
                for dx in (-1, 0, 1):
                    for dy in (-1, 0, 1):
                        if dx == 0 and dy == 0:
                            continue
                        nx, ny = x + dx, y + dy
                        if 0 <= nx < w and 0 <= ny < h and not visited[ny][nx]:
                            nr, ng, nb, na = px[nx, ny]
                            if is_heart_hue(nr, ng, nb, na):
                                visited[ny][nx] = True
                                q.append((nx, ny))
            if touches_body:
                continue
            xs = [p[0] for p in comp]
            ys = [p[1] for p in comp]
            bw = max(xs) - min(xs) + 1
            bh = max(ys) - min(ys) + 1
            # Floating heart particles are small and in the upper/head area
            if 8 <= len(comp) <= 400 and bw <= 28 and bh <= 28 and max(ys) <= 230:
                hearts.append({
                    "pixels": comp,
                    "bbox": (min(xs), min(ys), max(xs), max(ys)),
                })
    return hearts


def map_to_red_shade(r, g, b, lums):
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    if len(lums) <= 1:
        return RED_MID
    lo, hi = min(lums), max(lums)
    if hi - lo < 8:
        return RED_MID
    t = (lum - lo) / (hi - lo)
    if t >= 0.66:
        return RED_LIGHT
    if t >= 0.33:
        return RED_MID
    return RED_DARK


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--backup-dir", default="/tmp/screen-buddy-strip-backup")
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parent.parent
    backup_root = Path(args.backup_dir)

    for tag, rel in TARGET_STRIPS:
        p = repo_root / rel
        if not p.exists():
            print(f"[skip] missing {rel}")
            continue

        if not args.dry_run:
            dst_dir = backup_root / f"recolor-{tag}"
            dst_dir.mkdir(parents=True, exist_ok=True)
            if not (dst_dir / p.name).exists():
                shutil.copy2(p, dst_dir / p.name)

        im = Image.open(p).convert("RGBA")
        w, h = im.size
        n_frames = max(1, w // CELL_W)
        print(f"\n=== {rel} ({n_frames} frames) ===")
        changed = False

        for fi in range(n_frames):
            cell = im.crop((fi * CELL_W, 0, (fi + 1) * CELL_W, min(h, CELL_H)))
            px = cell.load()
            hearts = find_heart_components(px, CELL_W, min(h, CELL_H))
            old_colors = set()
            new_colors = set()
            bboxes = []

            for comp in hearts:
                bboxes.append(comp["bbox"])
                lums = [0.299 * px[x, y][0] + 0.587 * px[x, y][1] + 0.114 * px[x, y][2] for x, y in comp["pixels"]]
                for x, y in comp["pixels"]:
                    r, g, b, a = px[x, y]
                    old_colors.add(f"#{r:02x}{g:02x}{b:02x}")
                    nr, ng, nb = map_to_red_shade(r, g, b, lums)
                    new_colors.add(f"#{nr:02x}{ng:02x}{nb:02x}")
                    px[x, y] = (nr, ng, nb, a)
                    changed = True

            if changed and not args.dry_run:
                im.paste(cell, (fi * CELL_W, 0))

            print(
                f"  frame {fi}: hearts={len(hearts)} bboxes={bboxes} "
                f"old={sorted(old_colors)} new={sorted(new_colors)}"
            )

        if changed and not args.dry_run:
            im.save(p, format="PNG")


if __name__ == "__main__":
    main()
