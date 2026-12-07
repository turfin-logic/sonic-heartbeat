"""Automated test suite for Sonic Heartbeat DSP engine and bridges."""

from __future__ import annotations

import json
import os
import struct
import tempfile

import numpy as np

from engine_py.analyzer import analyze_file_to_json
from engine_py.dsp_core import StreamingAnalyzer, analyze_audio_array
from engine_py.realtime_bridge import encode_osc_message
from engine_py.ai_director import build_deterministic_director_plan


def _make_synthetic_phonk(duration_s: float = 12.0, sr: int = 48000, bpm: float = 75.0) -> np.ndarray:
    t = np.linspace(0, duration_s, int(duration_s * sr), endpoint=False, dtype=np.float32)
    period = 60.0 / bpm
    phase = np.mod(t, period)
    kick_env = np.exp(-phase * 10.0).astype(np.float32)
    sub = 0.80 * kick_env * np.sin(2.0 * np.pi * 45.0 * t)
    bass = 0.25 * kick_env * np.sin(2.0 * np.pi * 95.0 * t)
    pad = 0.05 * np.sin(2.0 * np.pi * 660.0 * t)
    return (sub + bass + pad).astype(np.float32)


def test_offline_analysis_recovers_sub_bass_and_bpm() -> None:
    sr = 48000
    mono = _make_synthetic_phonk(duration_s=12.0, sr=sr, bpm=75.0)
    beatmap, bench = analyze_audio_array(mono, sr, track_name="Synth75")

    assert beatmap["schema_version"] == "1.0"
    assert beatmap["duration_s"] == 12.0
    assert abs(beatmap["bpm_groove"] - 75.0) <= 3.0
    assert beatmap["band_power_pct"]["sub_bass"] > 60.0
    assert len(beatmap["beats"]) >= 10
    assert len(beatmap["timeline"]) >= 350
    # Verify DSP stays well under the 10.67 ms real-time frame budget
    assert bench["per_frame_ms"] < bench["frame_budget_ms"] * 0.5


def test_streaming_analyzer_detects_beats_in_real_time() -> None:
    sr = 48000
    mono = _make_synthetic_phonk(duration_s=8.0, sr=sr, bpm=80.0)
    stream = StreamingAnalyzer(sample_rate=sr, n_fft=2048, hop_size=512)
    beats_seen = 0
    for i in range(0, 1 + (len(mono) - 2048) // 512):
        t_s = (i * 512 + 1024) / sr
        feat = stream.process_frame(mono[i * 512 : i * 512 + 2048], t_s)
        assert 0.0 <= feat.heartbeat <= 1.0
        assert 0.0 <= feat.rms <= 1.0
        if feat.beat:
            beats_seen += 1
    assert beats_seen >= 6


def test_wav_roundtrip_and_director_plan() -> None:
    import soundfile as sf

    sr = 44100
    mono = _make_synthetic_phonk(duration_s=6.0, sr=sr, bpm=70.0)
    with tempfile.TemporaryDirectory() as tmp:
        wav_path = os.path.join(tmp, "test.wav")
        json_path = os.path.join(tmp, "beatmap.json")
        sf.write(wav_path, mono, sr)
        beatmap, _ = analyze_file_to_json(wav_path, json_path, track_name="RoundtripTest")
        assert os.path.exists(json_path)
        loaded = json.loads(open(json_path, "r", encoding="utf-8").read())
        assert loaded["track_name"] == "RoundtripTest"
        plan = build_deterministic_director_plan(loaded)
        assert plan["archetype"] == "slowed_phonk_boss"
        assert len(plan["phases"]) >= 1


def test_osc_packet_encoding() -> None:
    pkt = encode_osc_message("/heartbeat/frame", 0.91, 0.5, 1)
    assert pkt.startswith(b"/heartbeat/frame\x00")
    assert b",ffi\x00" in pkt
    # 4-byte aligned OSC packet
    assert len(pkt) % 4 == 0
    # Unpack trailing int (1)
    assert struct.unpack(">i", pkt[-4:])[0] == 1
