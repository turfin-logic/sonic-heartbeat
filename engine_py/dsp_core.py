"""Core DSP primitives with SuperFlux, spectral physics, and real-time game telemetry."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, asdict
import os
import time
from typing import Any

import av
import numpy as np
from scipy import signal
import soundfile as sf

from .physics_chem import BioPhysicsEngine, BioPhysicsState

BAND_RANGES_HZ: dict[str, tuple[int, int]] = {
    "sub_bass": (20, 60),
    "bass": (60, 150),
    "low_mid": (150, 400),
    "mid": (400, 2000),
    "high_mid": (2000, 6000),
    "high": (6000, 16000),
}


@dataclass(slots=True)
class FrameFeatures:
    """Single-frame musical + physical/chemical payload streamed to game engines."""

    t: float
    rms: float
    heartbeat: float
    sub_bass: float
    bass: float
    mid: float
    high: float
    onset: float
    beat: bool
    bpm: float
    centroid_hz: float = 0.0
    flatness: float = 0.0
    pressure_pa: float = 0.0
    temp_k: float = 293.15
    phase: str = "CONDENSED"
    reaction_rate: float = 0.0
    adrenaline: float = 0.0
    serotonin: float = 0.35
    chladni_n: int = 2
    chladni_m: int = 3

    def to_dict(self) -> dict[str, Any]:
        """Return a JSON-serializable dictionary with compact float rounding."""
        d = asdict(self)
        for key, val in d.items():
            if isinstance(val, float):
                d[key] = round(val, 4)
        return d


def decode_audio_file(path: str) -> tuple[np.ndarray, int]:
    """Decode any common audio/video file (.wav, .mp3, .webm, .ogg, .m4a) to mono float32."""
    if not os.path.exists(path):
        raise FileNotFoundError(f"Audio file not found: {path}")

    ext = os.path.splitext(path)[1].lower()
    if ext in {".wav", ".flac", ".ogg"}:
        data, sr = sf.read(path, dtype="float32", always_2d=True)
        mono = np.mean(data, axis=1).astype(np.float32)
        return mono, int(sr)

    container = av.open(path)
    try:
        audio_streams = [s for s in container.streams if s.type == "audio"]
        if not audio_streams:
            raise ValueError(f"No audio stream found in {path}")
        stream = audio_streams[0]
        sr = int(stream.rate)
        chunks: list[np.ndarray] = []
        for frame in container.decode(stream):
            arr = frame.to_ndarray()
            if arr.ndim == 2 and arr.shape[0] <= 8 and arr.shape[1] > arr.shape[0]:
                arr = arr.T
            chunks.append(arr)
    finally:
        container.close()

    if not chunks:
        raise ValueError(f"Decoded zero audio frames from {path}")

    raw = np.concatenate(chunks, axis=0)
    if np.issubdtype(raw.dtype, np.integer):
        scale = float(np.iinfo(raw.dtype).max)
        raw = raw.astype(np.float32) / scale
    else:
        raw = raw.astype(np.float32)
        peak = float(np.max(np.abs(raw)))
        if peak > 1.5:
            raw = raw / 32768.0

    mono = np.mean(raw, axis=1).astype(np.float32) if raw.ndim == 2 else raw
    return mono, sr


class _SpectralExtractor:
    """Shared FFT + 6-band energy + SuperFlux + spectral centroid/flatness extractor."""

    def __init__(self, sample_rate: int, n_fft: int = 2048) -> None:
        self.sample_rate = sample_rate
        self.n_fft = n_fft
        self.window = np.hanning(n_fft).astype(np.float32)
        self.freqs = np.fft.rfftfreq(n_fft, d=1.0 / sample_rate).astype(np.float32)
        self.band_masks: dict[str, np.ndarray] = {
            name: (self.freqs >= lo) & (self.freqs < hi)
            for name, (lo, hi) in BAND_RANGES_HZ.items()
        }
        self.low_flux_mask = self.band_masks["sub_bass"] | self.band_masks["bass"]
        self.audible_mask = (self.freqs >= 20.0) & (self.freqs <= 16000.0)
        self._prev_log_mag: np.ndarray | None = None

    def extract(
        self, frame: np.ndarray
    ) -> tuple[float, dict[str, float], float, float, float, float]:
        """
        Compute (rms, band_rms_dict, full_superflux, low_superflux, centroid_hz, flatness)
        for an n_fft-length frame using Parseval-scaled power & Wiener entropy.
        """
        rms = float(np.sqrt(np.mean(frame * frame)))
        mag = np.abs(np.fft.rfft(frame * self.window))
        power = mag * mag

        bands = {
            name: float(np.sqrt(np.mean(power[mask]))) if np.any(mask) else 0.0
            for name, mask in self.band_masks.items()
        }

        # Spectral Centroid (Hz)
        aud_pow = power[self.audible_mask]
        aud_sum = float(np.sum(aud_pow))
        if aud_sum > 1e-12:
            centroid_hz = float(np.sum(self.freqs[self.audible_mask] * aud_pow) / aud_sum)
            # Wiener Entropy / Spectral Flatness = geom_mean(P) / arith_mean(P)
            p_safe = aud_pow + 1e-12
            geom_mean = float(np.exp(np.mean(np.log(p_safe))))
            arith_mean = float(np.mean(p_safe))
            flatness = float(np.clip(geom_mean / arith_mean, 0.0, 1.0))
        else:
            centroid_hz = 0.0
            flatness = 0.0

        # Log-compressed SuperFlux (suppresses reverb/vibrato jitter on slowed phonk)
        log_mag = np.log1p(10.0 * mag)
        if self._prev_log_mag is None:
            full_flux = 0.0
            low_flux = 0.0
        else:
            diff = np.maximum(0.0, log_mag - self._prev_log_mag)
            full_flux = float(np.sum(diff))
            low_flux = float(np.sum(diff[self.low_flux_mask]))

        self._prev_log_mag = log_mag
        return rms, bands, full_flux, low_flux, centroid_hz, flatness


class StreamingAnalyzer:
    """Causal, low-latency analyzer with live physics, thermodynamics, and neurochemistry."""

    def __init__(
        self,
        sample_rate: int = 48000,
        n_fft: int = 2048,
        hop_size: int = 512,
        history_seconds: float = 4.0,
        min_beat_interval_s: float = 0.28,
    ) -> None:
        self.sample_rate = sample_rate
        self.n_fft = n_fft
        self.hop_size = hop_size
        self.fps = sample_rate / hop_size
        self.min_beat_interval_s = min_beat_interval_s
        self.extractor = _SpectralExtractor(sample_rate, n_fft)
        self.bio_physics = BioPhysicsEngine()

        max_hist = max(16, int(history_seconds * self.fps))
        self._rms_hist: deque[float] = deque(maxlen=max_hist)
        self._hb_hist: deque[float] = deque(maxlen=max_hist)
        self._onset_hist: deque[float] = deque(maxlen=max_hist)
        self._onset_norm_hist: deque[float] = deque(maxlen=max(12, int(0.40 * self.fps)))
        self._band_peaks: dict[str, float] = {k: 1e-4 for k in BAND_RANGES_HZ}
        self._beat_times: deque[float] = deque(maxlen=16)
        self._last_beat_t = -10.0
        self._last_frame_t: float | None = None

    def _causal_norm(self, value: float, key_or_hist: deque[float] | str, decay: float = 0.996) -> float:
        if isinstance(key_or_hist, str):
            peak = max(value, self._band_peaks[key_or_hist] * decay, 1e-4)
            self._band_peaks[key_or_hist] = peak
            return float(np.clip(value / peak, 0.0, 1.0))

        key_or_hist.append(value)
        if len(key_or_hist) < 4:
            return float(np.clip(value / (max(key_or_hist) + 1e-6), 0.0, 1.0))
        ref = float(np.percentile(key_or_hist, 98)) + 1e-6
        return float(np.clip(value / ref, 0.0, 1.0))

    def process_frame(self, frame: np.ndarray, timestamp_s: float) -> FrameFeatures:
        """Analyze one n_fft window and advance coupled physics/chemistry state."""
        if len(frame) != self.n_fft:
            raise ValueError(f"Expected frame length {self.n_fft}, got {len(frame)}")

        dt = (
            self.hop_size / self.sample_rate
            if self._last_frame_t is None
            else max(1e-4, timestamp_s - self._last_frame_t)
        )
        self._last_frame_t = timestamp_s

        rms_raw, bands, full_flux, low_flux, centroid_hz, flatness = self.extractor.extract(frame)
        hb_raw = 0.55 * bands["sub_bass"] + 0.45 * bands["bass"]
        onset_raw = 0.60 * low_flux + 0.40 * full_flux

        rms_n = self._causal_norm(rms_raw, self._rms_hist)
        hb_n = self._causal_norm(hb_raw, self._hb_hist)
        onset_n = self._causal_norm(onset_raw, self._onset_hist)

        sub_n = self._causal_norm(bands["sub_bass"], "sub_bass")
        bass_n = self._causal_norm(bands["bass"], "bass")
        mid_n = self._causal_norm(bands["mid"], "mid")
        high_n = self._causal_norm(bands["high"], "high")

        recent_mean = float(np.mean(self._onset_norm_hist)) if self._onset_norm_hist else 0.0
        self._onset_norm_hist.append(onset_n)
        beat = False
        if (
            onset_n >= max(0.25, recent_mean * 1.45)
            and (timestamp_s - self._last_beat_t) >= self.min_beat_interval_s
        ):
            beat = True
            self._last_beat_t = timestamp_s
            self._beat_times.append(timestamp_s)

        bpm = 0.0
        if len(self._beat_times) >= 3:
            ibis = np.diff(np.asarray(self._beat_times, dtype=np.float64))
            valid = ibis[(ibis >= 0.30) & (ibis <= 1.25)]
            if len(valid) > 0:
                bpm = float(60.0 / np.median(valid))

        phys: BioPhysicsState = self.bio_physics.step(
            dt=dt,
            rms=rms_n,
            heartbeat=hb_n,
            sub_bass=sub_n,
            centroid_hz=centroid_hz,
            flatness=flatness,
            beat=beat,
        )

        return FrameFeatures(
            t=timestamp_s,
            rms=rms_n,
            heartbeat=hb_n,
            sub_bass=sub_n,
            bass=bass_n,
            mid=mid_n,
            high=high_n,
            onset=onset_n,
            beat=beat,
            bpm=bpm,
            centroid_hz=centroid_hz,
            flatness=flatness,
            pressure_pa=phys.pressure_pa,
            temp_k=phys.temp_k,
            phase=phys.phase,
            reaction_rate=phys.reaction_rate,
            adrenaline=phys.adrenaline,
            serotonin=phys.serotonin,
            chladni_n=phys.chladni_n,
            chladni_m=phys.chladni_m,
        )


def _norm995(arr: np.ndarray) -> np.ndarray:
    ref = float(np.percentile(arr, 99.5)) + 1e-9
    return np.clip(arr / ref, 0.0, 1.0)


def _estimate_tempos(
    onset_env: np.ndarray,
    times: np.ndarray,
    fps: float,
    local_mean: np.ndarray,
) -> tuple[float, float, np.ndarray]:
    """Return (bpm_groove, bpm_subdivision, beat_peak_indices)."""
    min_dist = max(1, int(0.28 * fps))
    peaks, _ = signal.find_peaks(
        onset_env,
        height=np.maximum(local_mean * 1.35, 0.18),
        distance=min_dist,
        prominence=0.08,
    )

    centered = onset_env - float(np.mean(onset_env))
    acf = np.correlate(centered, centered, mode="full")[len(centered) - 1 :]
    min_lag = max(1, int(fps * 60.0 / 180.0))
    max_lag = min(len(acf) - 1, int(fps * 60.0 / 50.0))
    if max_lag > min_lag:
        best_lag = min_lag + int(np.argmax(acf[min_lag:max_lag]))
        bpm_groove = float(60.0 * fps / best_lag)
    else:
        bpm_groove = 0.0

    strong_peaks, _ = signal.find_peaks(
        onset_env,
        height=np.maximum(local_mean * 1.50, 0.25),
        distance=max(1, int(0.32 * fps)),
        prominence=0.12,
    )
    if len(strong_peaks) >= 2:
        ibis = np.diff(times[strong_peaks])
        valid = ibis[(ibis >= 0.33) & (ibis <= 1.20)]
        bpm_sub = float(60.0 / np.median(valid)) if len(valid) > 0 else bpm_groove
    else:
        bpm_sub = bpm_groove

    return bpm_groove, bpm_sub, peaks


def _classify_sections(
    times: np.ndarray,
    heartbeat: np.ndarray,
    duration_s: float,
    window_s: float = 10.0,
) -> list[dict[str, Any]]:
    """Summarize energy sections (intro, buildup, drop, breakdown) in fixed windows."""
    sections: list[dict[str, Any]] = []
    global_mean = float(np.mean(heartbeat)) if len(heartbeat) else 0.0
    t_start = 0.0
    while t_start < duration_s:
        t_end = min(duration_s, t_start + window_s)
        mask = (times >= t_start) & (times < t_end)
        if np.any(mask):
            intensity = float(np.mean(heartbeat[mask]))
            peak = float(np.max(heartbeat[mask]))
            if t_start == 0.0 and intensity < global_mean * 0.6:
                label = "intro"
            elif intensity >= max(0.28, global_mean * 1.15) and peak >= 0.85:
                label = "drop"
            elif intensity < global_mean * 0.65:
                label = "breakdown"
            else:
                label = "buildup"
            sections.append(
                {
                    "start_s": round(t_start, 2),
                    "end_s": round(t_end, 2),
                    "label": label,
                    "intensity": round(intensity, 3),
                }
            )
        t_start += window_s
    return sections


def analyze_audio_array(
    mono: np.ndarray,
    sample_rate: int,
    track_name: str = "Unknown Track",
    n_fft: int = 2048,
    hop_size: int = 512,
    target_fps: float = 30.0,
) -> tuple[dict[str, Any], dict[str, float]]:
    """Run full-track offline DSP + physics/chemistry analysis and return (beatmap, benchmark)."""
    if len(mono) < n_fft:
        raise ValueError(f"Audio shorter than n_fft ({len(mono)} < {n_fft})")

    duration_s = float(len(mono) / sample_rate)
    peak_amp = float(np.max(np.abs(mono)))
    rms_total = float(np.sqrt(np.mean(mono * mono)))
    rms_dbfs = 20.0 * np.log10(rms_total + 1e-12)
    peak_dbfs = 20.0 * np.log10(peak_amp + 1e-12)

    extractor = _SpectralExtractor(sample_rate, n_fft)
    n_frames = 1 + (len(mono) - n_fft) // hop_size
    times = (np.arange(n_frames, dtype=np.float64) * hop_size + n_fft / 2.0) / sample_rate

    rms_arr = np.zeros(n_frames, dtype=np.float32)
    band_arrs = {k: np.zeros(n_frames, dtype=np.float32) for k in BAND_RANGES_HZ}
    full_flux_arr = np.zeros(n_frames, dtype=np.float32)
    low_flux_arr = np.zeros(n_frames, dtype=np.float32)
    centroid_arr = np.zeros(n_frames, dtype=np.float32)
    flatness_arr = np.zeros(n_frames, dtype=np.float32)

    t0 = time.perf_counter()
    for i in range(n_frames):
        start = i * hop_size
        rms, bands, full_flux, low_flux, centroid_hz, flatness = extractor.extract(
            mono[start : start + n_fft]
        )
        rms_arr[i] = rms
        for k, val in bands.items():
            band_arrs[k][i] = val
        full_flux_arr[i] = full_flux
        low_flux_arr[i] = low_flux
        centroid_arr[i] = centroid_hz
        flatness_arr[i] = flatness
    dsp_ms = (time.perf_counter() - t0) * 1000.0

    rms_n = _norm995(rms_arr)
    sub_n = _norm995(band_arrs["sub_bass"])
    bass_n = _norm995(band_arrs["bass"])
    mid_n = _norm995(band_arrs["mid"])
    high_n = _norm995(band_arrs["high"])

    heartbeat_raw = 0.55 * band_arrs["sub_bass"] + 0.45 * band_arrs["bass"]
    heartbeat_n = _norm995(heartbeat_raw)
    onset_env = _norm995(0.60 * low_flux_arr + 0.40 * full_flux_arr)

    fps = sample_rate / hop_size
    win_len = max(3, int(0.40 * fps) | 1)
    local_mean = np.convolve(onset_env, np.ones(win_len) / win_len, mode="same")
    bpm_groove, bpm_sub, beat_idx = _estimate_tempos(onset_env, times, fps, local_mean)
    beat_set = set(int(idx) for idx in beat_idx)

    # Simulate coupled thermodynamics & neurochemistry across the whole track
    bio = BioPhysicsEngine()
    dt_hop = hop_size / sample_rate
    temp_arr = np.zeros(n_frames, dtype=np.float32)
    rxn_arr = np.zeros(n_frames, dtype=np.float32)
    adr_arr = np.zeros(n_frames, dtype=np.float32)
    ser_arr = np.zeros(n_frames, dtype=np.float32)
    pa_arr = np.zeros(n_frames, dtype=np.float32)

    for i in range(n_frames):
        st = bio.step(
            dt=dt_hop,
            rms=float(rms_n[i]),
            heartbeat=float(heartbeat_n[i]),
            sub_bass=float(sub_n[i]),
            centroid_hz=float(centroid_arr[i]),
            flatness=float(flatness_arr[i]),
            beat=(i in beat_set),
        )
        temp_arr[i] = st.temp_k
        rxn_arr[i] = st.reaction_rate
        adr_arr[i] = st.adrenaline
        ser_arr[i] = st.serotonin
        pa_arr[i] = st.pressure_pa

    band_powers = {k: float(np.mean(v * v)) for k, v in band_arrs.items()}
    total_pow = sum(band_powers.values()) + 1e-12
    band_pct = {k: round(100.0 * p / total_pow, 2) for k, p in band_powers.items()}

    beats = [
        {
            "t": round(float(times[idx]), 3),
            "strength": round(float(onset_env[idx]), 3),
            "is_drop": bool(heartbeat_n[idx] >= 0.70),
        }
        for idx in beat_idx
    ]

    step_s = 1.0 / target_fps
    n_out = max(1, int(np.ceil(duration_s * target_fps)))
    timeline: list[dict[str, float]] = []
    for k in range(n_out):
        t0_b = k * step_s
        t1_b = (k + 1) * step_s
        mask = (times >= t0_b) & (times < t1_b)
        if not np.any(mask):
            nearest = int(np.argmin(np.abs(times - t0_b)))
            mask = slice(nearest, nearest + 1)
        timeline.append(
            {
                "t": round(t0_b, 3),
                "rms": round(float(np.max(rms_n[mask])), 3),
                "heartbeat": round(float(np.max(heartbeat_n[mask])), 3),
                "sub_bass": round(float(np.max(sub_n[mask])), 3),
                "bass": round(float(np.max(bass_n[mask])), 3),
                "mid": round(float(np.max(mid_n[mask])), 3),
                "high": round(float(np.max(high_n[mask])), 3),
                "onset": round(float(np.max(onset_env[mask])), 3),
                "centroid_hz": round(float(np.mean(centroid_arr[mask])), 1),
                "flatness": round(float(np.mean(flatness_arr[mask])), 3),
                "temp_k": round(float(np.max(temp_arr[mask])), 1),
                "reaction_rate": round(float(np.max(rxn_arr[mask])), 3),
                "adrenaline": round(float(np.max(adr_arr[mask])), 3),
                "serotonin": round(float(np.mean(ser_arr[mask])), 3),
                "pressure_pa": round(float(np.max(pa_arr[mask])), 3),
            }
        )

    beatmap = {
        "schema_version": "1.1",
        "track_name": track_name,
        "sample_rate_hz": sample_rate,
        "duration_s": round(duration_s, 2),
        "bpm_groove": round(bpm_groove, 2),
        "bpm_subdivision": round(bpm_sub, 2),
        "dynamics": {
            "rms_dbfs": round(rms_dbfs, 2),
            "peak_dbfs": round(peak_dbfs, 2),
            "crest_factor_db": round(peak_dbfs - rms_dbfs, 2),
        },
        "physics_summary": {
            "peak_temp_k": round(float(np.max(temp_arr)), 1),
            "mean_centroid_hz": round(float(np.mean(centroid_arr)), 1),
            "mean_flatness": round(float(np.mean(flatness_arr)), 3),
            "peak_pressure_pa": round(float(np.max(pa_arr)), 3),
        },
        "band_power_pct": band_pct,
        "frame_rate_hz": target_fps,
        "beats": beats,
        "timeline": timeline,
        "sections": _classify_sections(times, heartbeat_n, duration_s),
    }

    benchmark = {
        "n_frames": n_frames,
        "dsp_total_ms": round(dsp_ms, 2),
        "per_frame_ms": round(dsp_ms / n_frames, 4),
        "frame_budget_ms": round(1000.0 * hop_size / sample_rate, 2),
        "beats_detected": len(beats),
        "heartbeat_surge_pct": round(float(100.0 * np.mean(heartbeat_n >= 0.70)), 2),
    }
    return beatmap, benchmark
