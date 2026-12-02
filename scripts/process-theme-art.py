#!/usr/bin/env python3
"""
Extract the sparse, uncluttered bottom-left line-art corner from each generated
Banana artwork, feather inner edges, flip horizontally so it anchors cleanly in
the bottom-right corner of the reader stage, save pure-white RGBA alpha-mask PNGs,
and render a 4x2 Light/Dark preview contact sheet.

Usage:
  python process-theme-art.py <native_starlight_path> <paper_botanical_path> <sage_inkscroll_path>
"""

import math
import sys
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "assets" / "themes"
PREVIEW_PATH = ROOT / "theme_art_preview.png"

TARGET_SIZE = 440

# Clean bottom-left crop ratio per source artwork (before horizontal flip -> bottom-right)
CROP_RATIOS = {
    "native": 0.50,
    "paper": 0.44,
    "sage": 0.50,
}

THEMES = {
    "native": {
        "label": "失重 Native",
        "light": {
            "bg": (248, 250, 252),
            "ink": (79, 70, 229),
            "ink_b": (14, 165, 233),
            "opacity": 0.19,
            "frame": (79, 70, 229, 28),
            "tick": (79, 70, 229, 72),
            "accent": (79, 70, 229),
            "text": (15, 23, 42),
            "muted": (100, 116, 139),
        },
        "dark": {
            "bg": (13, 17, 23),
            "ink": (165, 180, 252),
            "ink_b": (56, 189, 248),
            "opacity": 0.18,
            "frame": (125, 211, 252, 28),
            "tick": (125, 211, 252, 72),
            "accent": (96, 165, 250),
            "text": (226, 232, 240),
            "muted": (139, 155, 180),
        },
    },
    "paper": {
        "label": "纸墨 Paper",
        "light": {
            "bg": (247, 243, 234),
            "ink": (107, 91, 74),
            "ink_b": (107, 91, 74),
            "opacity": 0.20,
            "frame": (94, 78, 60, 36),
            "frame_soft": (94, 78, 60, 18),
            "tick": (94, 78, 60, 76),
            "accent": (58, 102, 88),
            "text": (43, 38, 32),
            "muted": (118, 109, 97),
        },
        "dark": {
            "bg": (26, 25, 23),
            "ink": (216, 199, 168),
            "ink_b": (216, 199, 168),
            "opacity": 0.17,
            "frame": (216, 199, 168, 33),
            "frame_soft": (216, 199, 168, 15),
            "tick": (216, 199, 168, 66),
            "accent": (111, 168, 150),
            "text": (221, 214, 199),
            "muted": (152, 143, 128),
        },
    },
    "sage": {
        "label": "竹韵 Sage",
        "light": {
            "bg": (230, 239, 227),
            "ink": (59, 100, 80),
            "ink_b": (59, 100, 80),
            "opacity": 0.19,
            "frame": (46, 107, 78, 33),
            "tick": (46, 107, 78, 72),
            "accent": (46, 107, 78),
            "text": (34, 48, 38),
            "muted": (90, 110, 95),
        },
        "dark": {
            "bg": (21, 29, 24),
            "ink": (137, 189, 161),
            "ink_b": (137, 189, 161),
            "opacity": 0.17,
            "frame": (137, 189, 161, 31),
            "tick": (137, 189, 161, 66),
            "accent": (110, 181, 142),
            "text": (207, 224, 211),
            "muted": (130, 154, 136),
        },
    },
    "oled": {
        "label": "素墨 OLED",
        "light": {
            "bg": (250, 249, 246),
            "frame": (24, 24, 27, 23),
            "tick": (24, 24, 27, 66),
            "accent": (58, 102, 88),
            "text": (24, 24, 27),
            "muted": (107, 114, 128),
        },
        "dark": {
            "bg": (9, 9, 11),
            "frame": (255, 255, 255, 23),
            "tick": (255, 255, 255, 61),
            "accent": (111, 168, 150),
            "text": (212, 212, 216),
            "muted": (136, 136, 145),
        },
    },
}


def estimate_center_bg_p90(gray_img: Image.Image) -> float:
    w, h = gray_img.size
    patch = gray_img.crop((int(w * 0.30), int(h * 0.30), int(w * 0.70), int(h * 0.70)))
    hist = patch.histogram()
    total = sum(hist)
    target = int(total * 0.90)
    acc = 0
    for val, count in enumerate(hist):
        acc += count
        if acc >= target:
            return float(val)
    return 255.0


def build_bl_alpha_mask(gray_crop: Image.Image, bg: float) -> Image.Image:
    """Convert bottom-left grayscale crop to alpha mask with 12% cosine feather on top & right inner edges."""
    w, h = gray_crop.size
    src = gray_crop.tobytes()
    out = bytearray(w * h)
    denom = max(40.0, bg * 0.62)
    feather_x = max(1, int(round(w * 0.12)))
    feather_y = max(1, int(round(h * 0.12)))

    for y in range(h):
        # Inner top edge is y -> 0
        fy = 1.0
        if y < feather_y:
            fy = 0.5 - 0.5 * math.cos(math.pi * (y / feather_y))

        row_off = y * w
        for x in range(w):
            lum = src[row_off + x]
            delta = bg - lum
            if delta <= 12.0:
                continue

            # Inner right edge is x -> w - 1
            dist_r = (w - 1) - x
            fx = 1.0
            if dist_r < feather_x:
                fx = 0.5 - 0.5 * math.cos(math.pi * (dist_r / feather_x))

            t = min(1.0, (delta - 12.0) / denom)
            a = int(round(255.0 * (t ** 0.85) * fx * fy))
            if a > 0:
                out[row_off + x] = 255 if a > 255 else a

    return Image.frombytes("L", (w, h), bytes(out))


def extract_corner(img: Image.Image, theme_key: str, bg: float) -> tuple[Path, dict]:
    w, h = img.size
    ratio = CROP_RATIOS[theme_key]
    box = (0, int(round(h * (1.0 - ratio))), int(round(w * ratio)), h)
    crop = img.crop(box).convert("L")

    alpha = build_bl_alpha_mask(crop, bg)
    # Flip horizontally BEFORE saving so it tucks cleanly into the bottom-right corner
    alpha_flipped = alpha.transpose(Image.Transpose.FLIP_LEFT_RIGHT)
    alpha_resized = alpha_flipped.resize((TARGET_SIZE, TARGET_SIZE), Image.Resampling.LANCZOS)

    white = Image.new("L", (TARGET_SIZE, TARGET_SIZE), 255)
    rgba = Image.merge("RGBA", (white, white, white, alpha_resized))

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / f"{theme_key}-corner.png"
    rgba.save(out_path, format="PNG", optimize=True)

    alpha_bytes = alpha_resized.tobytes()
    non_zero = sum(1 for b in alpha_bytes if b > 8)
    coverage = (non_zero / len(alpha_bytes)) * 100.0
    return out_path, {
        "size": rgba.size,
        "bytes": out_path.stat().st_size,
        "coverage_pct": coverage,
    }


def make_gradient_tint(size: tuple[int, int], c1: tuple[int, int, int], c2: tuple[int, int, int]) -> Image.Image:
    w, h = size
    if c1 == c2:
        return Image.new("RGB", (w, h), c1)
    grad = Image.new("RGB", (w, h))
    px = grad.load()
    denom = float(max(1, w + h - 2))
    for y in range(h):
        for x in range(w):
            t = (x + y) / denom
            px[x, y] = (
                int(round(c1[0] * (1 - t) + c2[0] * t)),
                int(round(c1[1] * (1 - t) + c2[1] * t)),
                int(round(c1[2] * (1 - t) + c2[2] * t)),
            )
    return grad


def render_contact_sheet(masks: dict[str, Path]):
    card_w, card_h = 340, 480
    pad = 20
    keys = ["native", "paper", "sage", "oled"]
    modes = ["light", "dark"]
    sheet = Image.new("RGB", (4 * card_w + 5 * pad, 2 * card_h + 3 * pad), (32, 34, 40))

    for r_idx, mode in enumerate(modes):
        for c_idx, key in enumerate(keys):
            pal = THEMES[key][mode]
            card = Image.new("RGBA", (card_w, card_h), pal["bg"] + (255,))
            draw = ImageDraw.Draw(card, "RGBA")

            # Inset frame
            draw.rounded_rectangle(
                [9, 9, card_w - 10, card_h - 10],
                radius=7,
                outline=pal["frame"],
                width=1,
            )
            if "frame_soft" in pal:
                draw.rounded_rectangle(
                    [12, 12, card_w - 13, card_h - 13],
                    radius=4,
                    outline=pal["frame_soft"],
                    width=1,
                )

            # Top-left L-tick
            tick = pal["tick"]
            draw.line([(9, 23), (9, 9), (23, 9)], fill=tick, width=2)
            if key == "oled":
                draw.line([(card_w - 23, card_h - 10), (card_w - 10, card_h - 10), (card_w - 10, card_h - 23)], fill=tick, width=2)

            # Bottom-right corner line-art vignette
            if key in masks:
                corner_sz = 128
                mask_rgba = Image.open(masks[key]).convert("RGBA").resize(
                    (corner_sz, corner_sz), Image.Resampling.LANCZOS
                )
                _, _, _, a_chan = mask_rgba.split()
                scaled_a = a_chan.point(lambda v: int(round(v * pal["opacity"])))
                tint = make_gradient_tint((corner_sz, corner_sz), pal["ink"], pal["ink_b"])
                layer = Image.merge("RGBA", (*tint.split(), scaled_a))
                card.alpha_composite(layer, dest=(card_w - corner_sz - 9, card_h - corner_sz - 9))

            # Simulated chapter header with tapered gradient hairline
            title_col = pal["text"] + (220,)
            body_col = pal["text"] + (155,)
            muted_col = pal["muted"] + (185,)
            draw.text((34, 28), f"{THEMES[key]['label']} · {mode}", fill=muted_col)
            draw.rectangle([34, 54, 178, 66], fill=title_col)
            draw.rectangle([34, 74, 126, 78], fill=muted_col)

            # Tapered divider
            x_start, x_end = 34, card_w - 34
            span = x_end - x_start
            for dx in range(span):
                t = dx / span
                fade = max(0.0, 1.0 - t)
                if t < 0.34:
                    c = pal["accent"]
                else:
                    c = pal["muted"]
                draw.point((x_start + dx, 92), fill=c + (int(round(160 * fade)),))

            y = 112
            widths = [242, 266, 256, 224, 0, 240, 268, 258, 264, 186, 0, 242, 260, 248, 210]
            for idx, bw in enumerate(widths):
                if bw == 0:
                    y += 12
                    continue
                x0 = 54 if (idx == 0 or widths[idx - 1] == 0) else 34
                draw.rectangle([x0, y, min(card_w - 34, x0 + bw), y + 6], fill=body_col)
                y += 18

            cx = pad + c_idx * (card_w + pad)
            cy = pad + r_idx * (card_h + pad)
            sheet.paste(card.convert("RGB"), (cx, cy))

    PREVIEW_PATH.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(PREVIEW_PATH, format="PNG", optimize=True)
    print(f"Saved preview contact sheet: {PREVIEW_PATH}")


def main():
    if len(sys.argv) != 4:
        print("Usage: process-theme-art.py <native_path> <paper_path> <sage_path>", file=sys.stderr)
        sys.exit(1)

    if OUT_DIR.exists():
        for old_png in OUT_DIR.glob("*.png"):
            old_png.unlink()

    inputs = {
        "native": Path(sys.argv[1]),
        "paper": Path(sys.argv[2]),
        "sage": Path(sys.argv[3]),
    }

    masks = {}
    for key, src_path in inputs.items():
        if not src_path.exists():
            raise FileNotFoundError(f"Missing input image: {src_path}")
        img = Image.open(src_path).convert("RGB")
        bg = estimate_center_bg_p90(img.convert("L"))
        out_path, info = extract_corner(img, key, bg)
        masks[key] = out_path
        print(
            f"[{key}] -> {out_path.name}: {info['size'][0]}x{info['size'][1]}, "
            f"{info['bytes'] / 1024:.1f} KB, coverage={info['coverage_pct']:.2f}%"
        )

    render_contact_sheet(masks)


if __name__ == "__main__":
    main()
