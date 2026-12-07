"""Sonic Heartbeat: Sub-bass & musical energy engine for game development."""

from .dsp_core import (
    BAND_RANGES_HZ,
    FrameFeatures,
    StreamingAnalyzer,
    analyze_audio_array,
    decode_audio_file,
)

__all__ = [
    "BAND_RANGES_HZ",
    "FrameFeatures",
    "StreamingAnalyzer",
    "analyze_audio_array",
    "decode_audio_file",
]
