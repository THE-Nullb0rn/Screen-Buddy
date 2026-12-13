#!/usr/bin/env python3
"""
Measure and conservatively normalize sprite strip frame alignment (cat & dog).

Usage:
  python3 scripts/normalize-strips.py [--dry-run] [--backup-dir /tmp/screen-buddy-strip-backup]

For every strip in:
  - src/renderer/src/assets/cat-sprite/anims
  - src/renderer/src/assets/dog-sprite/anims
  - src/renderer/src/assets/dog-sprite/anims/headphones

Measures per-frame (alpha > 20):
  - bounding box (x0, y0, x1, y1), bbox_w, bbox_h
  - feet baseline row (y1)
  - horizontal anchor (median x of the lowest ~22 px rows of the body)
  - head width (span in the top 30% of the body bbox)

Normalizes stationary strips (e.g. idle, sitwag, pet, typing, eat, drink, hungry,
thirsty, groom, loaf, siderest, purr) by integer pixel shifts only (no rescaling,
no palette change, no clipping). Strips with intentional vertical/horizontal motion
keep their intended motion. Headphones variants receive the exact same per-frame
(dx, dy) shifts as their matching normal strip.
"""

import argparse
import json
import os
import shutil
import statistics
from pathlib import Path
from PIL import Image

CELL_W = 210
CELL_H = 300
ALPHA_THRESH = 20

# Stationary strips where baseline and horizontal anchor should be stabilized.
# Moving/action strips keep their intended motion.
STATIONARY_ANIMS = {
    "idle",
    "sitwag",
    "pet",
    "purr",
    "typing",
    "eat",
    "drink",
    "hungry",
    "thirsty",
    "groom",
    "loaf",
    "siderest",
}


def measure_frame(cell_rgba):
    w, h = cell_rgba.size
    px = cell_rgba.load()
    xs_all = []
    ys_all = []
    rows_xs = {}

    for y in range(h):
        row_x = []
        for x in range(w):
            if px[x, y][3] > ALPHA_THRESH:
                xs_all.append(x)
                ys_all.append(y)
                row_x.append(x)
        if row_x:
            rows_xs[y] = row_x

    if not xs_all:
        return None

    x0, x1 = min(xs_all), max(xs_all)
    y0, y1 = min(ys_all), max(ys_all)
    bbox_w = x1 - x0 + 1
    bbox_h = y1 - y0 + 1

    # Horizontal anchor: median x of the lowest ~22 px opaque rows of the body
    low_xs = []
    for y in range(max(y0, y1 - 21), y1 + 1):
        if y in rows_xs:
            low_xs.extend(rows_xs[y])
    anchor_x = int(round(statistics.median(low_xs))) if low_xs else int(round((x0 + x1) / 2))

    # Head width: span in the top 30% of body height
    head_y_end = y0 + max(1, int(round(bbox_h * 0.30)))
    head_xs = []
    for y in range(y0, min(y1 + 1, head_y_end)):
        if y in rows_xs:
            head_xs.extend(rows_xs[y])
    head_w = (max(head_xs) - min(head_xs) + 1) if head_xs else bbox_w

    # Full non-transparent bounds (alpha > 0) for safe no-clip shift clamping
    clip_xs = []
    clip_ys = []
    for y in range(h):
        for x in range(w):
            if px[x, y][3] > 0:
                clip_xs.append(x)
                clip_ys.append(y)
    cx0, cx1 = (min(clip_xs), max(clip_xs)) if clip_xs else (x0, x1)
    cy0, cy1 = (min(clip_ys), max(clip_ys)) if clip_ys else (y0, y1)

    return {
        "x0": x0,
        "y0": y0,
        "x1": x1,
        "y1": y1,
        "bbox_w": bbox_w,
        "bbox_h": bbox_h,
        "baseline": y1,
        "anchor_x": anchor_x,
        "head_w": head_w,
        "cx0": cx0,
        "cy0": cy0,
        "cx1": cx1,
        "cy1": cy1,
    }


def measure_strip(img_path):
    im = Image.open(img_path).convert("RGBA")
    w, h = im.size
    n_frames = max(1, w // CELL_W)
    frames = []
    for i in range(n_frames):
        cell = im.crop((i * CELL_W, 0, (i + 1) * CELL_W, min(h, CELL_H)))
        frames.append(measure_frame(cell))
    return im, frames


def summarize(frames):
    valid = [f for f in frames if f is not None]
    if not valid:
        return 0, 0, 0
    baselines = [f["baseline"] for f in valid]
    anchors = [f["anchor_x"] for f in valid]
    heights = [f["bbox_h"] for f in valid]
    return (
        max(baselines) - min(baselines),
        max(anchors) - min(anchors),
        max(heights) - min(heights),
    )


def compute_shifts(anim_name, frames, threshold=0):
    valid = [f for f in frames if f is not None]
    if not valid or anim_name not in STATIONARY_ANIMS:
        return [(0, 0) for _ in frames], False

    med_base = int(round(statistics.median([f["baseline"] for f in valid])))
    med_anchor = int(round(statistics.median([f["anchor_x"] for f in valid])))

    shifts = []
    clamped = False
    for f in frames:
        if f is None:
            shifts.append((0, 0))
            continue
        dx = med_anchor - f["anchor_x"]
        dy = med_base - f["baseline"]
        if abs(dx) <= threshold:
            dx = 0
        if abs(dy) <= threshold:
            dy = 0

        # Clamp so alpha > 0 pixels never clip outside [0, CELL_W) x [0, CELL_H)
        min_dx = -f["cx0"]
        max_dx = (CELL_W - 1) - f["cx1"]
        min_dy = -f["cy0"]
        max_dy = (CELL_H - 1) - f["cy1"]
        cdx = max(min_dx, min(max_dx, dx))
        cdy = max(min_dy, min(max_dy, dy))
        if cdx != dx or cdy != dy:
            clamped = True
        shifts.append((cdx, cdy))
    return shifts, clamped


def apply_shifts(im, shifts):
    w, h = im.size
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    for i, (dx, dy) in enumerate(shifts):
        cell = im.crop((i * CELL_W, 0, (i + 1) * CELL_W, min(h, CELL_H)))
        if dx == 0 and dy == 0:
            out.paste(cell, (i * CELL_W, 0))
            continue
        shifted = Image.new("RGBA", (CELL_W, CELL_H), (0, 0, 0, 0))
        shifted.paste(cell, (dx, dy))
        out.paste(shifted, (i * CELL_W, 0))
    return out


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--backup-dir", default="/tmp/screen-buddy-strip-backup")
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parent.parent
    dirs = [
        ("cat", repo_root / "src/renderer/src/assets/cat-sprite/anims", False),
        ("dog", repo_root / "src/renderer/src/assets/dog-sprite/anims", False),
        ("dog-hp", repo_root / "src/renderer/src/assets/dog-sprite/anims/headphones", True),
    ]

    if not args.dry_run:
        backup_root = Path(args.backup_dir)
        backup_root.mkdir(parents=True, exist_ok=True)
        for tag, d, _ in dirs:
            if d.exists():
                dst = backup_root / tag
                dst.mkdir(parents=True, exist_ok=True)
                for p in sorted(d.glob("*.png")):
                    if not (dst / p.name).exists():
                        shutil.copy2(p, dst / p.name)

    normal_shifts_by_species = {"cat": {}, "dog": {}}

    for tag, d, is_hp in dirs:
        if not d.exists():
            continue
        species = "dog" if tag.startswith("dog") else "cat"
        print(f"\n=== {tag} ({d}) ===")
        print(f"{'strip':<16} {'f':>2} {'b_d_pre':>7} {'a_d_pre':>7} {'h_d_pre':>7} {'b_d_post':>8} {'a_d_post':>8} {'action'}")
        for p in sorted(d.glob("*.png")):
            anim_name = p.stem
            im, frames = measure_strip(p)
            b_pre, a_pre, h_pre = summarize(frames)

            if is_hp and anim_name in normal_shifts_by_species[species]:
                shifts = normal_shifts_by_species[species][anim_name]
                # Ensure hp strip itself isn't clipped by normal shifts
                safe_shifts = []
                for f, (dx, dy) in zip(frames, shifts):
                    if f is None:
                        safe_shifts.append((0, 0))
                    else:
                        cdx = max(-f["cx0"], min((CELL_W - 1) - f["cx1"], dx))
                        cdy = max(-f["cy0"], min((CELL_H - 1) - f["cy1"], dy))
                        safe_shifts.append((cdx, cdy))
                shifts = safe_shifts
                clamped = False
            else:
                # For idle, align strictly (threshold=0) so baseline delta == 0 and anchor delta <= 1.
                # For other stationary strips, threshold=0 as well; non-stationary keep (0, 0).
                shifts, clamped = compute_shifts(anim_name, frames, threshold=0)
                if not is_hp:
                    normal_shifts_by_species[species][anim_name] = shifts

            changed = any(dx != 0 or dy != 0 for dx, dy in shifts)
            if changed:
                out_im = apply_shifts(im, shifts)
                if not args.dry_run:
                    out_im.save(p, format="PNG")
                # Re-measure post-shift
                post_frames = []
                for i in range(len(frames)):
                    cell = out_im.crop((i * CELL_W, 0, (i + 1) * CELL_W, min(out_im.size[1], CELL_H)))
                    post_frames.append(measure_frame(cell))
                b_post, a_post, _ = summarize(post_frames)
                action = "shifted" + (" (clamped)" if clamped else "")
            else:
                b_post, a_post = b_pre, a_pre
                action = "kept (motion)" if anim_name not in STATIONARY_ANIMS else "unchanged"

            print(f"{anim_name:<16} {len(frames):>2} {b_pre:>7} {a_pre:>7} {h_pre:>7} {b_post:>8} {a_post:>8} {action}")

            if anim_name == "idle" and not is_hp:
                print(f"  [{species} idle BEFORE]: " + ", ".join(
                    f"f{i}(base={f['baseline']},anc={f['anchor_x']},h={f['bbox_h']})" for i, f in enumerate(frames) if f
                ))
                if changed:
                    print(f"  [{species} idle AFTER ]: " + ", ".join(
                        f"f{i}(base={f['baseline']},anc={f['anchor_x']},h={f['bbox_h']})" for i, f in enumerate(post_frames) if f
                    ))


if __name__ == "__main__":
    main()
