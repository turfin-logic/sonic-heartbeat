"""Offline audio-to-beatmap CLI for Sonic Heartbeat."""

from __future__ import annotations

import argparse
import json
import os
import time

from .dsp_core import analyze_audio_array, decode_audio_file


def analyze_file_to_json(
    input_path: str,
    output_path: str,
    track_name: str | None = None,
    target_fps: float = 30.0,
) -> tuple[dict, dict]:
    """Decode audio, extract beatmap + benchmarks, and save JSON to output_path."""
    t_dec0 = time.perf_counter()
    mono, sr = decode_audio_file(input_path)
    decode_ms = (time.perf_counter() - t_dec0) * 1000.0

    name = track_name or os.path.splitext(os.path.basename(input_path))[0]
    beatmap, benchmark = analyze_audio_array(
        mono=mono,
        sample_rate=sr,
        track_name=name,
        target_fps=target_fps,
    )
    benchmark["decode_ms"] = round(decode_ms, 2)

    out_dir = os.path.dirname(os.path.abspath(output_path))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(beatmap, f, separators=(",", ":"))

    return beatmap, benchmark


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Bake an audio file into a game-ready Sonic Heartbeat JSON beatmap."
    )
    parser.add_argument("input", help="Path to audio/video file (.wav, .mp3, .webm, .ogg, .m4a)")
    parser.add_argument("-o", "--output", default="beatmap.json", help="Output JSON path")
    parser.add_argument("--name", default=None, help="Track display name")
    parser.add_argument("--fps", type=float, default=30.0, help="Timeline sampling rate (Hz)")
    args = parser.parse_args()

    beatmap, bench = analyze_file_to_json(args.input, args.output, args.name, args.fps)
    phys = beatmap.get("physics_summary", {})
    print(f"[Sonic Heartbeat] Analyzed: {beatmap['track_name']} ({beatmap['duration_s']}s @ {beatmap['sample_rate_hz']} Hz)")
    print(f"  Tempo      : {beatmap['bpm_groove']} BPM (groove) | {beatmap['bpm_subdivision']} BPM (subdivision)")
    print(f"  Sub+Bass   : {beatmap['band_power_pct']['sub_bass'] + beatmap['band_power_pct']['bass']:.2f}% of total power")
    print(f"  Beats      : {bench['beats_detected']} detected | {bench['heartbeat_surge_pct']}% surge frames")
    if phys:
        print(f"  Physics    : peak_T={phys.get('peak_temp_k')} K | centroid={phys.get('mean_centroid_hz')} Hz | peak_P={phys.get('peak_pressure_pa')} Pa")
    print(f"  Benchmark  : decode={bench['decode_ms']}ms | dsp={bench['dsp_total_ms']}ms ({bench['per_frame_ms']} ms/frame vs {bench['frame_budget_ms']}ms budget)")
    print(f"  Saved JSON : {args.output}")


if __name__ == "__main__":
    main()
