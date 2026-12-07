"""Optional AI Level Director compatible with OmniRoute, FreeLLMAPI, or deterministic fallback."""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from typing import Any


def build_deterministic_director_plan(beatmap: dict[str, Any]) -> dict[str, Any]:
    """Generate a deterministic enemy/palette plan purely from DSP telemetry."""
    sub_pct = beatmap["band_power_pct"].get("sub_bass", 0.0)
    bpm = beatmap.get("bpm_groove", 90.0)
    is_heavy_phonk = sub_pct >= 45.0

    phases = []
    for sec in beatmap.get("sections", []):
        label = sec["label"]
        if label == "drop":
            mechanic = "shockwave_rush"
            spawn_rate = 2.2
        elif label == "breakdown":
            mechanic = "breather_shield_regen"
            spawn_rate = 0.6
        elif label == "intro":
            mechanic = "stealth_pulse"
            spawn_rate = 0.8
        else:
            mechanic = "rhythm_skirmish"
            spawn_rate = 1.3
        phases.append(
            {
                "start_s": sec["start_s"],
                "end_s": sec["end_s"],
                "section": label,
                "mechanic": mechanic,
                "spawn_multiplier": spawn_rate,
            }
        )

    return {
        "archetype": "slowed_phonk_boss" if is_heavy_phonk else "kinetic_synth_arena",
        "palette": {
            "bg": "#0b0d14",
            "heartbeat": "#f43f5e",
            "bass": "#22d3ee",
            "beat": "#facc15",
        },
        "recommended_camera_shake": round(min(1.0, 0.35 + sub_pct / 120.0), 2),
        "base_bpm": bpm,
        "phases": phases,
    }


def generate_director_plan(
    beatmap: dict[str, Any],
    endpoint_url: str | None = None,
    api_key: str | None = None,
    model: str = "auto",
) -> dict[str, Any]:
    """
    Ask a local OpenAI-compatible router (e.g., OmniRoute at http://localhost:20128/v1
    or FreeLLMAPI at http://localhost:3001/v1) for creative level modifiers, falling back
    cleanly to deterministic DSP rules if no local LLM router is running.
    """
    fallback = build_deterministic_director_plan(beatmap)
    if not endpoint_url or not api_key:
        return fallback

    prompt = (
        "Given this track DSP summary, reply ONLY with valid JSON containing keys "
        "'archetype' (string) and 'tagline' (short 6-word mood line): "
        + json.dumps(
            {
                "track": beatmap.get("track_name"),
                "bpm_groove": beatmap.get("bpm_groove"),
                "band_power_pct": beatmap.get("band_power_pct"),
                "sections": beatmap.get("sections", [])[:6],
            }
        )
    )
    body = json.dumps(
        {
            "model": model,
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.4,
        }
    ).encode("utf-8")

    url = endpoint_url.rstrip("/") + "/chat/completions"
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {api_key}",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        content = data["choices"][0]["message"]["content"]
        parsed = json.loads(content)
        if isinstance(parsed, dict):
            fallback.update({k: v for k, v in parsed.items() if k in {"archetype", "tagline"}})
    except (urllib.error.URLError, KeyError, json.JSONDecodeError, TimeoutError):
        pass
    return fallback
