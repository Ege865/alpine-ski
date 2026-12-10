#!/usr/bin/env python3
"""
Builds the distant-mountain backdrop atlas from the two source photos in
assets/environment/mountains/ (run once; output is committed):

  python3 tools/build_mountain_backdrop.py

For each photo a band containing only the far ranges is cropped (foreground slopes, trees and the
sun are left out), the sky is cut away along a hand-traced ridge line that is snapped to the real
sky/rock edge, colours are bled upwards under the transparent sky so bilinear/mip filtering never
pulls sky colour into the silhouette, and both strips are packed into one 1024x512 WebP with alpha.
"""
import json, os, sys
import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'assets/environment/mountains')
OUT = os.path.join(ROOT, 'public/assets/environment/mountains')
STRIP_W, STRIP_H = 1024, 256

# crop box (x0, y0, x1, y1) and hand-traced ridge (x, y) in source pixels
STRIPS = [
    {
        'file': 'source-28722.png',
        'box': (560, 196, 1672, 476),
        'ridge': [(560, 350), (600, 348), (620, 342), (640, 345), (660, 340), (680, 336), (700, 334), (720, 336),
                  (750, 334), (780, 330), (790, 325), (800, 326), (820, 331), (850, 336), (880, 332), (900, 334),
                  (920, 330), (940, 332), (950, 328), (960, 323), (973, 320), (980, 322), (990, 326), (1000, 330),
                  (1010, 327), (1020, 319), (1040, 313),
                  (1060, 306), (1070, 300), (1080, 291), (1100, 282), (1110, 275), (1120, 262), (1140, 259), (1160, 256), (1180, 249), (1200, 235), (1220, 224),
                  (1230, 220), (1250, 227), (1280, 234), (1300, 237), (1320, 247), (1340, 256), (1360, 260),
                  (1380, 270), (1400, 280), (1420, 285), (1440, 287), (1460, 289), (1480, 284), (1500, 280),
                  (1520, 275), (1540, 270), (1560, 260), (1580, 258), (1600, 260), (1620, 264), (1640, 270),
                  (1672, 275)],
    },
    {
        'file': 'source-28721.png',
        'box': (560, 182, 1440, 470),
        'ridge': [(560, 327), (600, 324), (650, 320), (680, 317), (700, 316), (710, 312), (720, 316), (740, 312), (760, 302),
                  (780, 298), (790, 292), (800, 287), (808, 284), (830, 290), (860, 301), (880, 301), (900, 295), (920, 289),
                  (940, 290), (960, 285), (980, 280), (1000, 277), (1020, 264), (1040, 256), (1060, 252),
                  (1080, 246), (1100, 237), (1120, 226), (1140, 214), (1160, 205), (1170, 202), (1180, 206),
                  (1200, 212), (1220, 225), (1240, 234), (1260, 242), (1280, 249), (1300, 254), (1320, 260),
                  (1340, 266), (1360, 267), (1380, 269), (1400, 265), (1420, 259), (1440, 254)],
    },
]


def snap_ridge(rgb, guide, search=7):
    """Per column, move the traced ridge to the strongest sky->mountain edge within +-search px."""
    H, W, _ = rgb.shape
    lum = rgb @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    out = np.empty(W, np.float32)
    for x in range(W):
        g = int(round(guide[x]))
        best, by = -1.0, g
        for y in range(max(3, g - search), min(H - 4, g + search + 1)):
            above = rgb[y - 3:y, x].mean(0)
            below = rgb[y:y + 3, x].mean(0)
            # colour step plus a bias to the upper-most candidate (rock bands inside the face are also edges)
            s = float(np.linalg.norm(above - below)) + 0.15 * abs(lum[y - 3:y, x].mean() - lum[y:y + 3, x].mean())
            s *= 1.0 - 0.035 * abs(y - g)
            if s > best:
                best, by = s, y
        out[x] = by
    # remove single-column spikes, keep sharp summits
    med = out.copy()
    for x in range(W):
        med[x] = np.median(out[max(0, x - 4):x + 5])
    # a step away from the traced line that is narrower than ~12 px is a cloud edge, not a summit
    dev = med - guide
    for x in range(W):
        lo, hi = max(0, x - 6), min(W, x + 7)
        if abs(dev[x]) > 3 and abs(np.median(dev[lo:hi])) < 2:
            med[x] = guide[x]
    return med


def build_strip(spec):
    im = Image.open(os.path.join(SRC, spec['file'])).convert('RGB')
    x0, y0, x1, y1 = spec['box']
    crop = im.crop((x0, y0, x1, y1))
    rgb = np.asarray(crop).astype(np.float32) / 255
    H, W, _ = rgb.shape
    px, py = zip(*spec['ridge'])
    guide = np.interp(np.arange(W) + x0, px, py) - y0
    ridge = snap_ridge(rgb, guide)

    # alpha: 0 above the ridge, 1 below, ~1.2 px anti-aliased edge, slightly eroded to avoid sky fringes
    ys = np.arange(H, dtype=np.float32)[:, None]
    alpha = np.clip((ys - (ridge[None, :] + 0.6)) / 1.2 + 0.5, 0, 1)

    # bleed: every pixel above ridge+2 takes the colour found 3 px under the ridge in that column
    fill = np.empty((W, 3), np.float32)
    for x in range(W):
        r = int(min(H - 1, ridge[x] + 3))
        fill[x] = rgb[r:r + 2, x].mean(0)
    above = ys < (ridge[None, :] + 2)
    rgb = np.where(above[..., None], fill[None, :, :], rgb)

    rgba = np.dstack([rgb, alpha])
    img = Image.fromarray((np.clip(rgba, 0, 1) * 255 + 0.5).astype(np.uint8), 'RGBA')
    img = img.resize((STRIP_W, STRIP_H), Image.LANCZOS)
    # ridge line in normalised strip coordinates (v measured upwards from the strip bottom)
    meta = {
        'source': spec['file'],
        'aspect': W / H,  # angular width / angular height of the band as photographed
        'peak': float(1 - ridge.min() / H),
        'edgeL': float(1 - ridge[0] / H),
        'edgeR': float(1 - ridge[-1] / H),
    }
    return img, meta


def main():
    os.makedirs(OUT, exist_ok=True)
    atlas = Image.new('RGBA', (STRIP_W, STRIP_H * len(STRIPS)), (0, 0, 0, 0))
    metas = []
    for i, s in enumerate(STRIPS):
        img, meta = build_strip(s)
        atlas.paste(img, (0, i * STRIP_H))
        metas.append(meta)
    path = os.path.join(OUT, 'distant-mountains.webp')
    atlas.save(path, 'WEBP', quality=88, method=6, exact=True)
    if '--debug' in sys.argv:
        bg = Image.new('RGBA', atlas.size, (255, 0, 255, 255))
        bg.alpha_composite(atlas)
        bg.convert('RGB').save(sys.argv[sys.argv.index('--debug') + 1])
    print(json.dumps(metas, indent=1))
    print(path, os.path.getsize(path), 'bytes')


if __name__ == '__main__':
    main()
