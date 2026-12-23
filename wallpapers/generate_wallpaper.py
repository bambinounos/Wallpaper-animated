#!/usr/bin/env python3
"""
Procedural Architectural Graphite & Quantum Voxel Wallpaper Generator.

Generates:
1. quantum-graphite-4k.png (3840x2160) — Ultra-clean dark workstation wallpaper
   engineered to maximize dynamic frosted-glass refraction under GNOME 50's
   floating top bar and floating glass-capsule dock.
2. quantum-graphite-loop.mp4 (1920x1080 @ 60fps, seamless 6s loop) — Native
   animated companion wallpaper for video wallpaper engines (e.g., Hanabi).
"""

from __future__ import annotations

import math
import os
import random
import subprocess
from pathlib import Path
from typing import List, Tuple

import cairo


VoxelParticle = Tuple[float, float, float, float, Tuple[float, float, float], float]


def build_voxels(seed: int = 42, count: int = 68) -> List[VoxelParticle]:
    """Deterministically generate layered micro-voxels along the wave horizon."""
    rng = random.Random(seed)
    palette = [
        (0.220, 0.741, 0.973),  # Quantum Cyan (#38bdf8)
        (0.055, 0.647, 0.914),  # Deep Sky (#0ea5e9)
        (0.506, 0.549, 0.973),  # Soft Indigo (#818cf8)
        (0.647, 0.953, 0.988),  # Ice Specular (#a5f3fc)
    ]
    voxels: List[VoxelParticle] = []
    for _ in range(count):
        nx = rng.uniform(0.06, 0.94)
        # Cluster subtly along a diagonal harmonic band
        band_center = 0.56 - 0.14 * math.sin((nx - 0.2) * math.pi * 1.4)
        ny = rng.gauss(band_center, 0.13)
        ny = max(0.08, min(0.90, ny))
        size = rng.choice([3.0, 4.0, 5.5, 7.0, 9.5, 12.0])
        alpha = rng.uniform(0.07, 0.28) if size < 8.0 else rng.uniform(0.06, 0.16)
        color = rng.choice(palette)
        phase = rng.uniform(0.0, math.tau)
        voxels.append((nx, ny, size, alpha, color, phase))
    return voxels


def render_frame(
    width: int,
    height: int,
    phase: float,
    voxels: List[VoxelParticle],
) -> cairo.ImageSurface:
    """Render a single anti-aliased frame at (width x height) for periodic phase in [0, 2*pi)."""
    surface = cairo.ImageSurface(cairo.FORMAT_ARGB32, width, height)
    ctx = cairo.Context(surface)
    scale = width / 1920.0

    # 1. Deep Obsidian-Graphite Base Linear Gradient
    bg = cairo.LinearGradient(0.0, 0.0, width * 0.35, height)
    bg.add_color_stop_rgb(0.0, 0.027, 0.035, 0.055)   # #07090e
    bg.add_color_stop_rgb(0.52, 0.043, 0.059, 0.090)  # #0b0f17
    bg.add_color_stop_rgb(1.0, 0.031, 0.043, 0.068)   # #080b11
    ctx.rectangle(0, 0, width, height)
    ctx.set_source(bg)
    ctx.fill()

    # 2. Ambient Glass-Refraction Blooms (positioned to softly illuminate top bar & bottom dock)
    blooms = [
        # Bottom-center bloom behind floating dock
        (
            width * (0.50 + 0.03 * math.sin(phase)),
            height * 0.94,
            width * 0.42,
            (0.055, 0.647, 0.914, 0.145),
        ),
        # Top-center bloom behind floating top bar
        (
            width * (0.50 - 0.025 * math.cos(phase)),
            height * 0.04,
            width * 0.38,
            (0.220, 0.741, 0.973, 0.105),
        ),
        # Mid-left subtle indigo architectural depth bloom
        (
            width * (0.24 + 0.02 * math.cos(phase)),
            height * (0.48 + 0.02 * math.sin(phase)),
            width * 0.44,
            (0.388, 0.400, 0.945, 0.075),
        ),
        # Mid-right cyan-teal counter-bloom
        (
            width * (0.78 - 0.02 * math.sin(phase)),
            height * (0.42 - 0.015 * math.cos(phase)),
            width * 0.36,
            (0.078, 0.722, 0.651, 0.055),
        ),
    ]

    for cx, cy, radius, (r, g, b, a) in blooms:
        grad = cairo.RadialGradient(cx, cy, 0.0, cx, cy, radius)
        grad.add_color_stop_rgba(0.0, r, g, b, a)
        grad.add_color_stop_rgba(0.45, r, g, b, a * 0.42)
        grad.add_color_stop_rgba(1.0, r, g, b, 0.0)
        ctx.set_source(grad)
        ctx.rectangle(0, 0, width, height)
        ctx.fill()

    # 3. Precision Engineering Voxel Micro-Grid (ultra-subtle 48px cell pitch)
    grid_step = int(round(48 * scale))
    ctx.set_line_width(max(1.0, 0.8 * scale))
    ctx.set_source_rgba(0.55, 0.78, 0.98, 0.022)
    for x in range(0, width, grid_step):
        ctx.move_to(x + 0.5, 0)
        ctx.line_to(x + 0.5, height)
    for y in range(0, height, grid_step):
        ctx.move_to(0, y + 0.5)
        ctx.line_to(width, y + 0.5)
    ctx.stroke()

    # Grid intersection micro-crosshairs every 4 cells
    major_step = grid_step * 4
    arm = 3.0 * scale
    ctx.set_line_width(max(1.0, 0.9 * scale))
    ctx.set_source_rgba(0.35, 0.78, 0.98, 0.055)
    for x in range(major_step, width, major_step):
        for y in range(major_step, height, major_step):
            ctx.move_to(x - arm, y)
            ctx.line_to(x + arm, y)
            ctx.move_to(x, y - arm)
            ctx.line_to(x, y + arm)
    ctx.stroke()

    # 4. Harmonic Topographic Contour Field (14 flowing vector ribbons)
    num_ribbons = 14
    samples = 96
    for idx in range(num_ribbons):
        t_norm = idx / (num_ribbons - 1)
        line_grad = cairo.LinearGradient(0, 0, width, 0)
        alpha_edge = 0.0
        alpha_mid = 0.035 + 0.085 * math.sin(t_norm * math.pi)
        line_grad.add_color_stop_rgba(0.02, 0.220, 0.741, 0.973, alpha_edge)
        line_grad.add_color_stop_rgba(0.28, 0.220, 0.741, 0.973, alpha_mid)
        line_grad.add_color_stop_rgba(0.65, 0.506, 0.549, 0.973, alpha_mid * 0.92)
        line_grad.add_color_stop_rgba(0.98, 0.055, 0.647, 0.914, alpha_edge)

        ctx.set_source(line_grad)
        ctx.set_line_width((0.85 + 0.45 * math.sin(t_norm * math.pi)) * scale)

        base_y = height * (0.34 + 0.34 * t_norm)
        for s in range(samples + 1):
            u = s / samples
            px = u * width
            wave1 = math.sin(u * math.tau * 1.15 + phase + idx * 0.21) * (46.0 * scale)
            wave2 = math.cos(u * math.tau * 2.30 - phase + idx * 0.14) * (18.0 * scale)
            py = base_y + wave1 + wave2 - (u - 0.5) * height * 0.12
            if s == 0:
                ctx.move_to(px, py)
            else:
                ctx.line_to(px, py)
        ctx.stroke()

    # 5. Layered Quantum Micro-Voxels (crisp squares with 1px specular glass border)
    for nx, ny, base_size, base_alpha, (r, g, b), v_phase in voxels:
        drift_x = math.sin(phase + v_phase) * 7.5 * scale
        drift_y = math.cos(phase + v_phase * 1.3) * 6.5 * scale
        pulse = 0.75 + 0.25 * math.sin(phase + v_phase * 2.0)

        sz = base_size * scale
        vx = nx * width + drift_x - sz * 0.5
        vy = ny * height + drift_y - sz * 0.5
        alpha = base_alpha * pulse

        # Soft outer glow
        glow_r = sz * 2.2
        g_cx = vx + sz * 0.5
        g_cy = vy + sz * 0.5
        v_glow = cairo.RadialGradient(g_cx, g_cy, 0.0, g_cx, g_cy, glow_r)
        v_glow.add_color_stop_rgba(0.0, r, g, b, alpha * 0.55)
        v_glow.add_color_stop_rgba(1.0, r, g, b, 0.0)
        ctx.set_source(v_glow)
        ctx.arc(g_cx, g_cy, glow_r, 0, math.tau)
        ctx.fill()

        # Voxel fill
        radius_corner = min(2.2 * scale, sz * 0.24)
        _rounded_rect(ctx, vx, vy, sz, sz, radius_corner)
        ctx.set_source_rgba(r, g, b, alpha * 0.65)
        ctx.fill_preserve()

        # Specular 1px rim
        ctx.set_line_width(max(1.0, 0.85 * scale))
        ctx.set_source_rgba(min(1.0, r + 0.22), min(1.0, g + 0.18), 1.0, min(0.85, alpha * 1.85))
        ctx.stroke()

    return surface


def _rounded_rect(
    ctx: cairo.Context, x: float, y: float, w: float, h: float, r: float
) -> None:
    ctx.new_sub_path()
    ctx.arc(x + w - r, y + r, r, -math.pi / 2, 0)
    ctx.arc(x + w - r, y + h - r, r, 0, math.pi / 2)
    ctx.arc(x + r, y + h - r, r, math.pi / 2, math.pi)
    ctx.arc(x + r, y + r, r, math.pi, 3 * math.pi / 2)
    ctx.close_path()


def generate_all(output_dir: Path) -> Tuple[Path, Path]:
    output_dir.mkdir(parents=True, exist_ok=True)
    voxels = build_voxels(seed=2026, count=72)

    # 1. Generate 4K static PNG
    png_path = output_dir / "quantum-graphite-4k.png"
    surface_4k = render_frame(3840, 2160, phase=0.45, voxels=voxels)
    surface_4k.write_to_png(str(png_path))

    # 2. Generate 1080p 60fps 4-second seamless loop MP4 via raw BGRA pipe to ffmpeg
    mp4_path = output_dir / "quantum-graphite-loop.mp4"
    fps = 30
    duration_sec = 6
    total_frames = fps * duration_sec
    anim_w, anim_h = 1920, 1080

    cmd = [
        "ffmpeg",
        "-y",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-pix_fmt",
        "bgr0",
        "-s",
        f"{anim_w}x{anim_h}",
        "-r",
        str(fps),
        "-i",
        "-",
        "-c:v",
        "libx264",
        "-pix_fmt",
        "yuv420p",
        "-preset",
        "fast",
        "-crf",
        "18",
        "-movflags",
        "+faststart",
        str(mp4_path),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE)
    assert proc.stdin is not None
    try:
        for frame_idx in range(total_frames):
            phase = (frame_idx / total_frames) * math.tau
            surf = render_frame(anim_w, anim_h, phase=phase, voxels=voxels)
            proc.stdin.write(surf.get_data())
    finally:
        proc.stdin.close()
        ret = proc.wait()
        if ret != 0:
            raise RuntimeError(f"ffmpeg exited with non-zero status {ret}")

    return png_path, mp4_path


if __name__ == "__main__":
    target = Path(__file__).resolve().parent
    png_out, mp4_out = generate_all(target)
    print(f"Generated 4K PNG: {png_out} ({os.path.getsize(png_out)} bytes)")
    print(f"Generated Animated MP4: {mp4_out} ({os.path.getsize(mp4_out)} bytes)")
