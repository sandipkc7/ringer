"""Generate anti-aliased RGBA PNG icons for Ringer using only Python stdlib."""

from pathlib import Path
import math
import struct
import zlib

OUT_DIR = Path(__file__).resolve().parent.parent / "icons"
SIZES = [16, 32, 48, 128]
SUPERSAMPLE = 4


def chunk(tag: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(tag + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", crc)


def write_png(path: Path, width: int, height: int, rgba: bytes) -> None:
    raw_rows = bytearray()
    stride = width * 4
    for y in range(height):
        raw_rows.append(0)  # Filter type None
        raw_rows.extend(rgba[y * stride : (y + 1) * stride])

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(bytes(raw_rows), 9))
        + chunk(b"IEND", b"")
    )
    path.write_bytes(png)


def sd_rounded_box(px: float, py: float, cx: float, cy: float, hx: float, hy: float, r: float) -> float:
    dx = abs(px - cx) - (hx - r)
    dy = abs(py - cy) - (hy - r)
    outside = math.hypot(max(dx, 0.0), max(dy, 0.0))
    inside = min(max(dx, dy), 0.0)
    return outside + inside - r


def sd_circle(px: float, py: float, cx: float, cy: float, r: float) -> float:
    return math.hypot(px - cx, py - cy) - r


def blend(dst, src):
    """Alpha-composite src (r,g,b,a 0..1) over dst (r,g,b,a 0..1)."""
    sa = src[3]
    da = dst[3]
    oa = sa + da * (1.0 - sa)
    if oa <= 1e-6:
        return (0.0, 0.0, 0.0, 0.0)
    or_ = (src[0] * sa + dst[0] * da * (1.0 - sa)) / oa
    og = (src[1] * sa + dst[1] * da * (1.0 - sa)) / oa
    ob = (src[2] * sa + dst[2] * da * (1.0 - sa)) / oa
    return (or_, og, ob, oa)


def bell_alpha(u: float, v: float) -> float:
    """Normalized coordinates in [0, 1]^2 returning 1.0 inside crisp bell silhouette."""
    cx = 0.50
    # Top handle knob
    if math.hypot(u - cx, v - 0.22) <= 0.048:
        return 1.0
    # Main bell dome + flared skirt
    if 0.245 <= v <= 0.665:
        t = (v - 0.245) / (0.665 - 0.245)
        if t < 0.45:
            nt = t / 0.45
            half_w = 0.185 * math.sqrt(max(0.0, 1.0 - (1.0 - nt) ** 2))
        else:
            nt = (t - 0.45) / 0.55
            half_w = 0.185 + 0.068 * (nt ** 1.45)
        if abs(u - cx) <= half_w:
            return 1.0
    # Bell rim bar
    if sd_rounded_box(u, v, cx, 0.67, 0.28, 0.04, 0.038) <= 0.0:
        return 1.0
    # Clapper below rim
    if math.hypot(u - cx, v - 0.75) <= 0.064:
        return 1.0
    return 0.0


def sd_arc(px: float, py: float, cx: float, cy: float, radius: float, half_angle: float, side: float) -> float:
    """Signed distance to a circular arc with round caps on left (side=-1) or right (side=1)."""
    dx = (px - cx) * side
    dy = py - cy
    ang = math.atan2(dy, dx)
    clamped = max(-half_angle, min(half_angle, ang))
    ax = math.cos(clamped) * radius
    ay = math.sin(clamped) * radius
    return math.hypot(dx - ax, dy - ay)


def sample_pixel(u: float, v: float):
    col = (0.0, 0.0, 0.0, 0.0)

    # Rounded badge background
    bg_dist = sd_rounded_box(u, v, 0.5, 0.5, 0.46, 0.46, 0.20)
    if bg_dist <= 0.0:
        # Diagonal indigo -> violet -> deep blue gradient
        t = max(0.0, min(1.0, 0.55 * u + 0.65 * v))
        r = 0.30 + (0.14 - 0.30) * t
        g = 0.32 + (0.19 - 0.32) * t
        b = 0.90 + (0.64 - 0.90) * t
        sheen = max(0.0, (0.45 - v) * 0.26)
        col = (min(1.0, r + sheen), min(1.0, g + sheen), min(1.0, b + sheen), 1.0)

        # Rounded-cap ringing wave arcs sitting cleanly clear of the bell silhouette
        left_arc = sd_arc(u, v, 0.50, 0.44, 0.31, 0.48, -1.0)
        right_arc = sd_arc(u, v, 0.50, 0.44, 0.31, 0.48, 1.0)
        if min(left_arc, right_arc) <= 0.023:
            col = blend(col, (0.80, 0.90, 1.0, 0.88))

        # Bell emblem (pure white)
        if bell_alpha(u, v) > 0.5:
            col = blend(col, (1.0, 1.0, 1.0, 1.0))

        # High-visibility coral/red alert dot tucked neatly in top-right corner
        dot_cx, dot_cy = 0.785, 0.225
        dot_dist = sd_circle(u, v, dot_cx, dot_cy, 0.132)
        if dot_dist <= 0.032:
            if dot_dist <= 0.0:
                col = blend(col, (0.95, 0.27, 0.27, 1.0))
            else:
                col = blend(col, (0.24, 0.26, 0.76, 1.0))

    return col


def render_icon(size: int) -> bytes:
    buf = bytearray(size * size * 4)
    ss = SUPERSAMPLE if size <= 64 else 2
    inv = 1.0 / (ss * ss)
    for y in range(size):
        for x in range(size):
            r = g = b = a = 0.0
            for sy in range(ss):
                for sx in range(ss):
                    u = (x + (sx + 0.5) / ss) / size
                    v = (y + (sy + 0.5) / ss) / size
                    pr, pg, pb, pa = sample_pixel(u, v)
                    # Premultiplied accumulate
                    r += pr * pa
                    g += pg * pa
                    b += pb * pa
                    a += pa
            a *= inv
            idx = (y * size + x) * 4
            if a > 1e-6:
                buf[idx] = max(0, min(255, int(round((r * inv / a) * 255))))
                buf[idx + 1] = max(0, min(255, int(round((g * inv / a) * 255))))
                buf[idx + 2] = max(0, min(255, int(round((b * inv / a) * 255))))
                buf[idx + 3] = max(0, min(255, int(round(a * 255))))
    return bytes(buf)


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    for size in SIZES:
        rgba = render_icon(size)
        out_path = OUT_DIR / f"icon-{size}.png"
        write_png(out_path, size, size, rgba)
        print(f"Generated {out_path.name} ({out_path.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
