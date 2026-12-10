"""Automated test suite for Sonic Heartbeat DSP, acoustics, thermodynamics, and bridges."""

from __future__ import annotations

import json
import os
import struct
import tempfile

import numpy as np

from engine_py.ai_director import build_deterministic_director_plan
from engine_py.analyzer import analyze_file_to_json
from engine_py.dsp_core import StreamingAnalyzer, analyze_audio_array
from engine_py.physics_chem import (
    AMBIENT_TEMP_K,
    BioPhysicsEngine,
    arrhenius_rate_normalized,
    classify_matter_phase,
)
from engine_py.realtime_bridge import encode_osc_message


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

    assert beatmap["schema_version"] == "1.1"
    assert beatmap["duration_s"] == 12.0
    assert abs(beatmap["bpm_groove"] - 75.0) <= 3.0
    assert beatmap["band_power_pct"]["sub_bass"] > 60.0
    assert len(beatmap["beats"]) >= 10
    assert len(beatmap["timeline"]) >= 350
    assert "physics_summary" in beatmap
    assert beatmap["physics_summary"]["peak_temp_k"] > AMBIENT_TEMP_K
    assert bench["per_frame_ms"] < bench["frame_budget_ms"] * 0.5


def test_streaming_analyzer_detects_beats_and_physics() -> None:
    sr = 48000
    mono = _make_synthetic_phonk(duration_s=8.0, sr=sr, bpm=80.0)
    stream = StreamingAnalyzer(sample_rate=sr, n_fft=2048, hop_size=512)
    beats_seen = 0
    max_temp = AMBIENT_TEMP_K
    for i in range(0, 1 + (len(mono) - 2048) // 512):
        t_s = (i * 512 + 1024) / sr
        feat = stream.process_frame(mono[i * 512 : i * 512 + 2048], t_s)
        assert 0.0 <= feat.heartbeat <= 1.0
        assert 0.0 <= feat.rms <= 1.0
        assert 0.0 <= feat.flatness <= 1.0
        assert feat.temp_k >= AMBIENT_TEMP_K
        max_temp = max(max_temp, feat.temp_k)
        if feat.beat:
            beats_seen += 1
    assert beats_seen >= 6
    assert max_temp > 350.0  # Sustained bass heats arena into KINETIC+ phase


def test_spectral_centroid_and_wiener_flatness_physics() -> None:
    sr = 48000
    t = np.linspace(0, 1.0, sr, endpoint=False, dtype=np.float32)
    pure_tone = 0.5 * np.sin(2.0 * np.pi * 1000.0 * t)
    rng = np.random.default_rng(42)
    white_noise = rng.normal(0.0, 0.2, size=sr).astype(np.float32)

    s_tone = StreamingAnalyzer(sample_rate=sr)
    f_tone = s_tone.process_frame(pure_tone[:2048], 0.02)
    assert abs(f_tone.centroid_hz - 1000.0) < 80.0
    assert f_tone.flatness < 0.15

    s_noise = StreamingAnalyzer(sample_rate=sr)
    f_noise = s_noise.process_frame(white_noise[:2048], 0.02)
    assert f_noise.flatness > 0.55


def test_thermodynamics_arrhenius_and_neurochemistry() -> None:
    assert classify_matter_phase(300.0) == "CONDENSED"
    assert classify_matter_phase(450.0) == "KINETIC"
    assert classify_matter_phase(800.0) == "IONIZED"
    assert classify_matter_phase(1200.0) == "SUPERNOVA"

    assert arrhenius_rate_normalized(300.0) < arrhenius_rate_normalized(700.0) < arrhenius_rate_normalized(1200.0)

    bio = BioPhysicsEngine()
    # Heating phase under intense sub-bass
    hot_state = None
    for step_idx in range(120):
        hot_state = bio.step(
            dt=0.02,
            rms=0.9,
            heartbeat=0.95,
            sub_bass=0.9,
            centroid_hz=500.0,
            flatness=0.1,
            beat=(step_idx % 10 == 0),
        )
    assert hot_state is not None
    assert hot_state.temp_k > 650.0
    assert hot_state.adrenaline > 0.5

    # Cooling & serotonin recovery phase during silence
    cool_state = None
    for _ in range(250):
        cool_state = bio.step(
            dt=0.04,
            rms=0.0,
            heartbeat=0.0,
            sub_bass=0.0,
            centroid_hz=300.0,
            flatness=0.05,
            beat=False,
        )
    assert cool_state is not None
    assert cool_state.temp_k < hot_state.temp_k
    assert cool_state.serotonin > hot_state.serotonin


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
    assert len(pkt) % 4 == 0
    assert struct.unpack(">i", pkt[-4:])[0] == 1
