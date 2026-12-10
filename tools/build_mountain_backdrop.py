#!/usr/bin/env python3
"""
Builds the distant-mountain backdrop atlas from the source photos and collages in
assets/environment/mountains/ (run once; output is committed):

  python3 tools/build_mountain_backdrop.py

For each photo a band containing only the far ranges is cropped (foreground slopes, trees and the
sun are left out), the sky is cut away along a hand-traced ridge line that is snapped to the real
sky/rock edge, colours are bled upwards under the transparent sky so bilinear/mip filtering never
pulls sky colour into the silhouette, and all strips are packed into one 1024 x (256*N) WebP with alpha (row i = strip i).
Small crops (the collage panels are ~550 px wide) are upscaled with a light unsharp mask.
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
    # --- from the user's collages (collage-N.webp, 1672x941, several panels each)
    {
        'traced': True,
        'file': 'collage-1.webp',  # top-left panel: lone pyramid peak above a cloud sea
        'box': (105, 95, 555, 230),
        'ridge': [(105, 139), (130, 134), (155, 129), (165, 124), (175, 120), (185, 116), (195, 112.5), (205, 109), (212, 105), (215, 105),
                  (225, 107), (240, 112), (260, 122), (280, 132), (300, 147), (310, 152), (330, 157), (350, 165),
                  (370, 172), (390, 177), (410, 180), (430, 177), (460, 182), (500, 190), (530, 197), (555, 202)],
    },
    {
        'traced': True,
        'file': 'collage-1.webp',  # top-middle panel: long range over a foggy valley
        'box': (558, 140, 1030, 240),
        'ridge': [(558, 170), (580, 170), (600, 167), (620, 167), (640, 170), (660, 170), (680, 167), (700, 164),
                  (715, 160), (722, 158), (740, 167), (760, 170), (780, 174), (800, 179), (820, 184), (840, 189),
                  (860, 191), (880, 192), (900, 195), (920, 192), (940, 185), (960, 177), (980, 175), (1000, 170),
                  (1020, 165), (1030, 162)],
    },
    {
        'traced': True,
        'file': 'collage-2.webp',  # top-right panel: big glaciated peak
        'box': (840, 30, 1400, 200),
        'ridge': [(840, 137), (880, 133), (907, 130), (940, 131), (973, 130), (1000, 127), (1020, 123), (1040, 120),
                  (1060, 117), (1080, 107), (1100, 97), (1120, 90), (1140, 87), (1160, 83), (1180, 77), (1200, 70),
                  (1220, 60), (1240, 50), (1253, 43), (1261, 40), (1273, 45), (1293, 60), (1313, 77), (1333, 87),
                  (1353, 93), (1373, 95), (1393, 91), (1400, 90)],
    },
    {
        'traced': True,
        'file': 'collage-2.webp',  # bottom-left panel: massif rising out of cloud
        'box': (150, 618, 785, 860),
        'ridge': [(150, 656), (164, 654), (186, 644), (207, 636), (229, 633), (250, 628), (271, 624), (282, 622),
                  (293, 626), (314, 636), (336, 647), (357, 658), (379, 665), (400, 676), (421, 683), (443, 686),
                  (457, 688), (471, 690), (493, 692), (507, 697), (521, 704), (543, 715), (564, 722), (586, 728),
                  (607, 733), (629, 736), (650, 738), (671, 744), (700, 751), (729, 754), (757, 765), (785, 772)],
    },
    {
        'traced': True,
        'file': 'collage-3.webp',  # top-left panel: sharp peak with cloud below
        'box': (120, 100, 460, 250),
        'ridge': [(120, 177), (140, 175), (160, 170), (175, 165), (190, 157), (205, 150), (220, 142), (235, 137),
                  (250, 132), (265, 125), (280, 117), (290, 110), (297, 106), (305, 107), (315, 112), (330, 120),
                  (345, 130), (360, 137), (380, 142), (400, 147), (420, 152), (440, 155), (460, 162)],
    },
    {
        'traced': True,
        'file': 'collage-3.webp',  # top-middle panel: wide range with a central spire
        'box': (590, 125, 1050, 210),
        'ridge': [(590, 162), (608, 161), (628, 164), (648, 165), (668, 162), (688, 157), (703, 154), (718, 151),
                  (733, 149), (748, 149), (763, 142), (773, 137), (783, 132), (788, 131), (798, 137), (808, 145),
                  (818, 150), (833, 155), (848, 157), (863, 160), (878, 165), (898, 165), (918, 165), (938, 164),
                  (958, 163), (978, 158), (988, 155), (1003, 159), (1018, 161), (1038, 162), (1050, 162)],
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
    ys = np.arange(H, dtype=np.float32)[:, None]
    if spec.get('traced'):
        # collage panels: clouds and haze sit right on the ridges, so the hand trace is used as is,
        # only moved down onto the edge by up to 2 px (never up into the sky)
        ridge = np.maximum(guide, snap_ridge(rgb, guide, search=2))
    else:
        ridge = snap_ridge(rgb, guide)
    # alpha: 0 above the ridge, 1 below, ~1.2 px anti-aliased edge, slightly eroded against sky fringes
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
    up = STRIP_W / W
    img = img.resize((STRIP_W, STRIP_H), Image.LANCZOS)
    if up > 1.3:
        # collage panels are small: restore some crispness after the upscale (colour only)
        a = img.getchannel('A')
        img = img.convert('RGB').filter(ImageFilter.UnsharpMask(radius=1.6, percent=55, threshold=2)).convert('RGBA')
        img.putalpha(a)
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
