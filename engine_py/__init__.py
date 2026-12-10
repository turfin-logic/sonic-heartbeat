"""Sonic Heartbeat: Sub-bass & musical energy engine for game development."""

from .dsp_core import (
    BAND_RANGES_HZ,
    FrameFeatures,
    StreamingAnalyzer,
    analyze_audio_array,
    decode_audio_file,
)
from .physics_chem import (
    BioPhysicsEngine,
    BioPhysicsState,
    arrhenius_rate_normalized,
    classify_matter_phase,
)

__all__ = [
    "BAND_RANGES_HZ",
    "BioPhysicsEngine",
    "BioPhysicsState",
    "FrameFeatures",
    "StreamingAnalyzer",
    "analyze_audio_array",
    "arrhenius_rate_normalized",
    "classify_matter_phase",
    "decode_audio_file",
]
