#!/usr/bin/env python3
"""
Pre-render the Downtime lakeside as a seamless-looping coloured-ASCII video.

Pipeline
--------
1. Sample image/lakeside-wide.webp into a cols x rows cell grid.
2. Normalise contrast (percentile stretch) + boost saturation to match the
   live canvas renderer, then classify each cell: water / foliage / static.
3. Render N frames with a fully vectorised numpy glyph-atlas compositor.
   All motion uses integer multiples of a single phase (2*pi*t/N) so the
   first and last frames meet exactly -> seamless loop, no flicker.
4. Pipe raw RGB frames straight into two ffmpeg encoders (VP9 .webm +
   H.264 .mp4). Also drop a poster JPG (frame 0).

Run:  python tools/make_downtime_video.py
"""

import io
import subprocess
import sys
import time

import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

# ---------------------------------------------------------------- config
SRC      = "image/lakeside-wide.webp"
OUT_WEBM = "video/downtime.webm"
OUT_MP4  = "video/downtime.mp4"
OUT_POST = "image/downtime-poster.jpg"
FONT     = "C:/Windows/Fonts/consola.ttf"

# Smaller cells -> finer halftone dots (round ramp keeps them readable).
CW, CH   = 8, 10                 # cell size in px
COLS     = 240                   # -> 1920 x 1080 output (16:9)
ROWS     = 108
W, H     = COLS * CW, ROWS * CH
FPS      = 30
DURATION = 20                    # seconds
NFRAMES  = FPS * DURATION

# Rounded / halftone-dot ramp (dark -> bright) for the bubbly, highly
# readable look: dots in shadow, bold circles in the highlights.
RAMP   = " .·:•oc0O8%@"
RLEN   = len(RAMP) - 1
SAT    = 1.45                    # richer colour
GAMMA  = 0.72                    # lift shadows / mid-tones (brighter)
EXPOSE = 1.05                    # modest exposure gain (soft-kneed below)
BG     = np.array([7, 8, 9], dtype=np.float32)
COEF   = np.array([0.299, 0.587, 0.114], dtype=np.float32)

Z_STATIC, Z_WATER, Z_FOLIAGE = 0, 1, 2


def log(*a):
    print(*a, flush=True)


# ---------------------------------------------------------------- glyph atlas
def build_atlas():
    """Supersample each ramp glyph, downscale for crisp anti-aliased alpha."""
    ss = 4
    font = ImageFont.truetype(FONT, CH * ss)
    atlas = np.zeros((RLEN + 1, CH, CW), dtype=np.float32)
    for i, ch in enumerate(RAMP):
        if ch == " ":
            continue
        big = Image.new("L", (CW * ss, CH * ss), 0)
        d = ImageDraw.Draw(big)
        d.text((CW * ss / 2, CH * ss / 2), ch, fill=255, font=font, anchor="mm")
        small = big.resize((CW, CH), Image.LANCZOS)
        atlas[i] = np.asarray(small, dtype=np.float32) / 255.0
    return atlas


# ---------------------------------------------------------------- sampling
def sample():
    im = Image.open(SRC).convert("RGB")
    # cover-fit to the DISPLAY aspect (W/H) — not the grid aspect — so the
    # whole landscape is kept (earlier code cropped ~20% off top/bottom).
    ia = im.width / im.height
    ta = W / H
    if ia > ta:
        nw = int(im.height * ta); x = (im.width - nw) // 2
        im = im.crop((x, 0, x + nw, im.height))
    else:
        nh = int(im.width / ta); y = (im.height - nh) // 2
        im = im.crop((0, y, im.width, y + nh))
    im = im.resize((COLS, ROWS), Image.LANCZOS)
    # sharpen cell grid for crisper edges / glyph differentiation
    im = im.filter(ImageFilter.UnsharpMask(radius=1.4, percent=110, threshold=1))
    rgb = np.asarray(im, dtype=np.float32)              # (ROWS, COLS, 3)

    # ---- exposure / tone curve (brighter, shadow-detail, protected highs) ----
    lum = rgb @ COEF
    lo = np.percentile(lum, 0.5)
    hi = np.percentile(lum, 99.5)
    if hi - lo < 24:
        lo, hi = 0.0, 255.0
    k = np.clip((lum - lo) / (hi - lo), 0, 1)
    k = k ** GAMMA                                     # lift shadows + mids
    k = EXPOSE * k
    k = np.where(k > 0.85, 0.85 + (k - 0.85) * 0.5, k) # soft highlight knee
    k = np.clip(k, 0, 1)
    k = 0.05 + 0.95 * k                                # tiny black-floor lift
    targetL = k * 255.0
    rgb = rgb * (targetL / np.maximum(lum, 1.0))[..., None]   # re-light, keep hue

    # ---- saturation ----
    l2 = (rgb @ COEF)[..., None]
    rgb = np.clip(l2 + (rgb - l2) * SAT, 0, 255)

    # ---- classify zones (on pre-grade colour) ----
    R, G, B = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    L = rgb @ COEF
    ny = (np.arange(ROWS)[:, None] / ROWS).astype(np.float32) * np.ones((1, COLS), np.float32)
    zone = np.full((ROWS, COLS), Z_STATIC, dtype=np.int32)
    water = (B > R + 3) & (B + 8 > G) & (L > 22) & (ny > 0.44) & (ny < 0.80)
    foliage = (G > R + 5) & (G >= B - 4) & (ny < 0.5)
    zone[foliage] = Z_FOLIAGE
    zone[water] = Z_WATER

    # ---- colour grading per zone ----
    out = rgb.copy()
    fol = zone == Z_FOLIAGE
    wat = zone == Z_WATER
    out[fol] *= np.array([0.90, 1.16, 0.84], np.float32)   # vibrant green / lime
    out[wat] *= np.array([0.84, 1.05, 1.22], np.float32)   # turquoise / teal / cyan
    rgb = np.clip(out, 0, 255)

    # ---- deep-green shadow tint (so darks read green, not muddy black) ----
    Lf = rgb @ COEF
    sh = np.clip((72 - Lf) / 72, 0, 1)[..., None]
    rgb = np.clip(rgb + np.array([-5, 10, 3], np.float32) * sh, 0, 255)

    L = rgb @ COEF
    return rgb.astype(np.float32), L.astype(np.float32), zone


def char_idx(L):
    return np.clip(np.round(L / 255.0 * RLEN), 0, RLEN).astype(np.int32)


# ---------------------------------------------------------------- frame compose
def compose(atlas, char, color):
    blocks = atlas[char]                                   # (ROWS, COLS, CH, CW)
    a = blocks[..., None]                                  # (ROWS, COLS, CH, CW, 1)
    frame = BG * (1 - a) + color[:, :, None, None, :] * a  # (ROWS,COLS,CH,CW,3)
    frame = frame.transpose(0, 2, 1, 3, 4).reshape(H, W, 3)
    return np.clip(frame, 0, 255).astype(np.uint8)


def main():
    t0 = time.time()
    log(f"atlas... ({RLEN+1} glyphs)")
    atlas = build_atlas()
    log("sampling source...")
    base_rgb, base_L, zone = sample()
    base_char = char_idx(base_L)

    rr = np.arange(ROWS)[:, None].astype(np.float32)
    cc = np.arange(COLS)[None, :].astype(np.float32)
    water = zone == Z_WATER
    foliage = zone == Z_FOLIAGE
    row_idx = np.arange(ROWS)[:, None] * np.ones((1, COLS), np.int32)

    log(f"encoding {NFRAMES} frames -> {W}x{H}@{FPS} (webm + mp4)...")
    common = ["-y", "-f", "rawvideo", "-pixel_format", "rgb24",
              "-video_size", f"{W}x{H}", "-framerate", str(FPS), "-i", "-", "-an"]
    p_webm = subprocess.Popen(
        ["ffmpeg", *common, "-c:v", "libvpx-vp9", "-pix_fmt", "yuv420p",
         "-b:v", "0", "-crf", "28", "-row-mt", "1", OUT_WEBM],
        stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    p_mp4 = subprocess.Popen(
        ["ffmpeg", *common, "-c:v", "libx264", "-pix_fmt", "yuv420p",
         "-crf", "23", "-preset", "medium", "-movflags", "+faststart", OUT_MP4],
        stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    for t in range(NFRAMES):
        ph = 2 * np.pi * t / NFRAMES          # 0..2pi -> seamless
        light = 1.0 + 0.06 * np.sin(ph)       # slow global light breathing

        char = base_char.copy()
        color = base_rgb.copy()

        # --- water: ripple shift + glint + shimmer (all periodic in ph) ---
        shift = (np.sin(ph + rr * 0.5) * 1.5 + np.sin(2 * ph - cc * 0.13) * 1.0)
        src_c = np.clip(cc + np.round(shift), 0, COLS - 1).astype(np.int32)
        w_rgb = base_rgb[row_idx, src_c]                      # sampled colours
        glint = np.maximum(0.0, np.sin(cc * 0.22 - rr * 0.2 + ph * 3))
        mul = (1.0 + 0.12 * np.sin(ph + rr * 0.5 + cc * 0.2) + 0.55 * glint ** 6)
        w_rgb = np.clip(w_rgb * mul[..., None] * light, 0, 255)
        w_L = w_rgb @ np.array([0.299, 0.587, 0.114], np.float32)
        color = np.where(water[..., None], w_rgb, color)
        char = np.where(water, char_idx(w_L), char)

        # --- foliage: gentle sway ---
        sway = np.sin(ph + rr * 0.3 + cc * 0.05) * 1.2
        src_cf = np.clip(cc + np.round(sway), 0, COLS - 1).astype(np.int32)
        f_rgb = np.clip(base_rgb[row_idx, src_cf] * (1 + 0.07 * np.sin(ph + cc * 0.4))[..., None] * light, 0, 255)
        f_char = base_char[row_idx, src_cf]
        color = np.where(foliage[..., None], f_rgb, color)
        char = np.where(foliage, f_char, char)

        # --- static: faint light breathing only ---
        stat = (zone == Z_STATIC)
        color = np.where(stat[..., None], np.clip(base_rgb * light, 0, 255), color)

        frame = compose(atlas, char, color)
        if t == 0:
            Image.fromarray(frame).save(OUT_POST, quality=88)
        buf = frame.tobytes()
        p_webm.stdin.write(buf)
        p_mp4.stdin.write(buf)
        if t % 60 == 0:
            log(f"  frame {t}/{NFRAMES}  ({time.time()-t0:.1f}s)")

    for p in (p_webm, p_mp4):
        p.stdin.close()
    for p in (p_webm, p_mp4):
        p.wait()
    log(f"done in {time.time()-t0:.1f}s")


if __name__ == "__main__":
    main()
