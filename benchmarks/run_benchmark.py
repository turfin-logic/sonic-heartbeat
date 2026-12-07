"""Reproducible DSP throughput & latency benchmark for Sonic Heartbeat."""

from __future__ import annotations

import argparse
import os
import sys
import time
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from engine_py.dsp_core import StreamingAnalyzer, analyze_audio_array, decode_audio_file


def run_synthetic_benchmark(duration_s: float = 120.0, sr: int = 48000) -> None:
    """Benchmark 120s of synthetic 70 BPM sub-bass phonk pulse + streaming latency."""
    t = np.linspace(0, duration_s, int(duration_s * sr), endpoint=False, dtype=np.float32)
    beat_period = 60.0 / 70.0
    phase = np.mod(t, beat_period)
    env = np.exp(-phase * 9.0).astype(np.float32)
    mono = (0.75 * env * np.sin(2 * np.pi * 48.0 * t) + 0.15 * np.sin(2 * np.pi * 440.0 * t)).astype(np.float32)

    beatmap, bench = analyze_audio_array(mono, sr, track_name="Synthetic 70BPM Sub-Bass")
    print("[Synthetic 120s Offline Benchmark]")
    print(f"  BPM Groove   : {beatmap['bpm_groove']} | Sub-Bass Share: {beatmap['band_power_pct']['sub_bass']}%")
    print(f"  DSP Time     : {bench['dsp_total_ms']} ms ({bench['per_frame_ms']} ms/frame vs {bench['frame_budget_ms']} ms budget)")

    # Streaming causal latency test over 2,000 hops
    stream = StreamingAnalyzer(sample_rate=sr)
    n_fft, hop = 2048, 512
    t0 = time.perf_counter()
    count = 0
    for i in range(min(2000, 1 + (len(mono) - n_fft) // hop)):
        stream.process_frame(mono[i * hop : i * hop + n_fft], i * hop / sr)
        count += 1
    dt_ms = (time.perf_counter() - t0) * 1000.0
    print(f"[Streaming Causal Benchmark] {count} frames in {dt_ms:.2f} ms ({dt_ms / count:.4f} ms/frame)")


def main() -> None:
    parser = argparse.ArgumentParser(description="Benchmark Sonic Heartbeat DSP performance.")
    parser.add_argument("--audio", default=None, help="Optional real audio file to benchmark")
    args = parser.parse_args()

    if args.audio:
        mono, sr = decode_audio_file(args.audio)
        beatmap, bench = analyze_audio_array(mono, sr, track_name=os.path.basename(args.audio))
        print(f"[Real Track Benchmark: {beatmap['track_name']}]")
        print(f"  Duration : {beatmap['duration_s']}s @ {sr}Hz | Groove BPM: {beatmap['bpm_groove']}")
        print(f"  DSP Time : {bench['dsp_total_ms']} ms ({bench['per_frame_ms']} ms/frame vs {bench['frame_budget_ms']} ms budget)")
    else:
        run_synthetic_benchmark()


if __name__ == "__main__":
    main()
