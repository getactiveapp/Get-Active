#!/usr/bin/env python3
"""Generate app icons, splash art and the in-app logo from the official G+A master.

Source: assets/brand/ga-logo-master.png
  (red G+A mark with a white outline on a black background)

The black background is knocked out with an alpha mask so transparent assets keep
the white outline and anti-aliased edges. Resizes are Lanczos on premultiplied
RGBA to limit ringing around the outline.
"""

from __future__ import annotations

from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
MASTER = ROOT / "assets/brand/ga-logo-master.png"
IMG_DIR = ROOT / "assets/images"

# Brand black, matching theme palette.neutral.950 / app.config backgrounds.
BRAND_BLACK = (10, 10, 10)
BLACK_CUTOFF = 8  # max(r, g, b) at or below this is treated as background


def is_solid_logo(r: int, g: int, b: int) -> bool:
    if min(r, g, b) >= 70:
        return True
    return r >= 70 and r - max(g, b) >= 25


def knock_out_black(src: Image.Image) -> Image.Image:
    src = src.convert("RGBA")
    w, h = src.size
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    sp, op = src.load(), out.load()
    assert sp is not None and op is not None
    for y in range(h):
        for x in range(w):
            r, g, b, _ = sp[x, y]
            intensity = max(r, g, b)
            if intensity <= BLACK_CUTOFF:
                continue
            if is_solid_logo(r, g, b):
                op[x, y] = (r, g, b, 255)
            else:
                # Fringe against black: recover color by un-premultiplying.
                scale = 255.0 / intensity
                op[x, y] = (
                    min(255, round(r * scale)),
                    min(255, round(g * scale)),
                    min(255, round(b * scale)),
                    intensity,
                )
    return out


def square_crop(im: Image.Image, pad: int = 12) -> Image.Image:
    bbox = im.split()[3].getbbox()
    if bbox is None:
        raise SystemExit("No opaque pixels found in the logo master.")
    w, h = im.size
    x0, y0, x1, y1 = bbox
    x0, y0 = max(0, x0 - pad), max(0, y0 - pad)
    x1, y1 = min(w, x1 + pad), min(h, y1 + pad)
    side = max(x1 - x0, y1 - y0)
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    sx0 = int(round(cx - side / 2))
    sy0 = int(round(cy - side / 2))
    sx0 = max(0, min(sx0, w - side))
    sy0 = max(0, min(sy0, h - side))
    return im.crop((sx0, sy0, sx0 + side, sy0 + side))


def resize_rgba(im: Image.Image, size: int) -> Image.Image:
    if im.size == (size, size):
        return im.copy()
    r, g, b, a = im.split()

    def premultiply(channel: Image.Image) -> Image.Image:
        return Image.frombytes(
            "L",
            im.size,
            bytes(int(p * q / 255) for p, q in zip(channel.tobytes(), a.tobytes())),
        )

    scaled = Image.merge("RGBA", (premultiply(r), premultiply(g), premultiply(b), a)).resize(
        (size, size),
        Image.Resampling.LANCZOS,
    )
    sr, sg, sb, sa = scaled.split()

    def unpremultiply(channel: Image.Image) -> Image.Image:
        pixels, alphas = channel.tobytes(), sa.tobytes()
        out = bytearray(len(pixels))
        for i, (p, q) in enumerate(zip(pixels, alphas)):
            out[i] = min(255, int(round(p * 255 / q))) if q else 0
        return Image.frombytes("L", scaled.size, bytes(out))

    return Image.merge("RGBA", (unpremultiply(sr), unpremultiply(sg), unpremultiply(sb), sa))


def place(mark: Image.Image, canvas_size: int, frac: float, bg: tuple[int, ...]) -> Image.Image:
    target = max(1, int(round(canvas_size * frac)))
    mk = resize_rgba(mark, target)
    origin = ((canvas_size - target) // 2, (canvas_size - target) // 2)
    if len(bg) == 3:
        canvas = Image.new("RGB", (canvas_size, canvas_size), bg)
        canvas.paste(mk, origin, mk)
    else:
        canvas = Image.new("RGBA", (canvas_size, canvas_size), bg)
        canvas.alpha_composite(mk, origin)
    return canvas


def main() -> None:
    if not MASTER.exists():
        raise SystemExit(f"Missing logo master: {MASTER}")
    IMG_DIR.mkdir(parents=True, exist_ok=True)
    mark = square_crop(knock_out_black(Image.open(MASTER)))

    place(mark, 1024, 0.74, BRAND_BLACK).save(IMG_DIR / "icon.png", optimize=True)

    adaptive = place(mark, 1024, 0.58, (0, 0, 0, 0))
    adaptive.save(IMG_DIR / "adaptive-icon.png", optimize=True)
    alpha = adaptive.split()[3]
    Image.merge(
        "RGBA",
        (
            Image.new("L", (1024, 1024), 255),
            Image.new("L", (1024, 1024), 255),
            Image.new("L", (1024, 1024), 255),
            alpha,
        ),
    ).save(IMG_DIR / "adaptive-icon-monochrome.png", optimize=True)

    place(mark, 1024, 0.88, (0, 0, 0, 0)).save(IMG_DIR / "splash-icon.png", optimize=True)

    for scale, name in ((1, "logo-mark.png"), (2, "logo-mark@2x.png"), (3, "logo-mark@3x.png")):
        resize_rgba(mark, 256 * scale).save(IMG_DIR / name, optimize=True)

    print(f"Wrote brand assets to {IMG_DIR}")


if __name__ == "__main__":
    main()
