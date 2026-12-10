# Sonic Heartbeat — Godot 4 Bridge

Drop-in Godot 4.3+ integration (`HeartbeatReceiver.gd`) supporting both **Live UDP JSON streaming** (low-latency real-time DSP) and **Offline Beatmap JSON** playback synchronized to an `AudioStreamPlayer`.

---

## Setup

1. Copy `HeartbeatReceiver.gd` into your Godot project (e.g. `res://addons/sonic_heartbeat/HeartbeatReceiver.gd` or `res://scripts/HeartbeatReceiver.gd`).
2. Add a `HeartbeatReceiver` node to your scene (via **Add Child Node → HeartbeatReceiver**, registered via `class_name`).
3. Assign optional scene references in the Inspector:
   - `pulse_target` (`Node2D`): scales dynamically with `heartbeat` (`1.0 + heartbeat * pulse_scale_boost`).
   - `camera_2d` (`Camera2D`): applies subtle camera shake on beats and `heartbeat >= heartbeat_threshold` surges.

---

## Mode A: Live UDP Stream (Real-Time)

1. In the Inspector on `HeartbeatReceiver`:
   - `use_live_udp = true`
   - `udp_port = 9001`
2. Start the Python streamer from the `sonic-heartbeat` repo root:
   ```bash
   # Stream an audio file in real time
   python -m engine_py.realtime_bridge --audio path/to/track.mp3

   # Or stream live microphone / system loopback audio
   python -m engine_py.realtime_bridge
   ```
3. Run your Godot scene. `HeartbeatReceiver` drains all queued UDP packets per frame so visuals stay locked to the latest frame without dropping any `beat == true` trigger in the batch.

**UDP Packet Schema (`127.0.0.1:9001`, LiveFrame v2.0 — 100% backward-compatible with v1.0):**
```json
{
  "t": 12.34, "rms": 0.48, "heartbeat": 0.86, "sub_bass": 0.91, "bass": 0.74,
  "mid": 0.31, "high": 0.19, "onset": 0.82, "beat": true, "bpm": 75.0,
  "centroid_hz": 1120.5, "flatness": 0.14, "pressure_pa": 0.42,
  "temp_k": 512.4, "phase": "KINETIC", "reaction_rate": 0.46,
  "adrenaline": 0.78, "serotonin": 0.41, "chladni_n": 5, "chladni_m": 5
}
```

---

## Mode B: Offline Beatmap JSON (Zero Runtime DSP)

1. Generate a beatmap JSON (or use `examples/zakhelo_beatmap.json`):
   ```bash
   python -m engine_py.analyzer path/to/track.mp3 -o res_beatmap.json
   ```
2. Copy the JSON file and audio track into your Godot `res://` folder.
3. In the Inspector on `HeartbeatReceiver`:
   - `use_live_udp = false`
   - `beatmap_json_path = "res://path/to/beatmap.json"`
   - `audio_player = <your AudioStreamPlayer>`
4. Play your `AudioStreamPlayer`. `HeartbeatReceiver` reads `audio_player.get_playback_position()` each frame and resolves `timeline` and `beats` via sequential cursors with binary-search realignment on loops or seeks.

---

## Signals & Properties

Connect to signals from GDScript or the Godot Inspector **Node → Signals** tab:

```gdscript
extends Node2D

@onready var receiver: HeartbeatReceiver = $HeartbeatReceiver

func _ready() -> void:
	receiver.beat_hit.connect(_on_beat_hit)
	receiver.heartbeat_surge.connect(_on_heartbeat_surge)
	receiver.frame_updated.connect(_on_frame_updated)
	receiver.phase_changed.connect(_on_phase_changed)

func _on_beat_hit(strength: float, is_drop: bool) -> void:
	if is_drop:
		print("Drop beat! strength=", strength)

func _on_heartbeat_surge(intensity: float) -> void:
	# Fires when heartbeat >= heartbeat_threshold (default 0.70)
	modulate = Color(1.0, 1.0 - intensity * 0.4, 1.0 - intensity * 0.4)

func _on_phase_changed(new_phase: String) -> void:
	# Values: "CONDENSED", "KINETIC", "IONIZED", "SUPERNOVA"
	# (automatically derived from temp_k when omitted in offline beatmaps)
	print("Matter phase transitioned to: ", new_phase)

func _on_frame_updated(data: Dictionary) -> void:
	# Includes DSP keys + v1.1/v2.0 physics/chemistry keys when present
	pass
```

Direct properties are also updated every frame on `HeartbeatReceiver`:
- **DSP:** `heartbeat`, `sub_bass`, `bass`, `mid`, `high`, `rms`, `onset`, `current_bpm`
- **Physics & Chemistry (Schema v1.1 / LiveFrame v2.0):** `centroid_hz`, `flatness`, `pressure_pa`, `temp_k` (default `293.15`), `matter_phase` (default `"CONDENSED"`), `reaction_rate` (`[0, 1]`), `adrenaline` (`[0, 1]`), `serotonin` (`[0, 1]`), `chladni_n` (default `2`), `chladni_m` (default `3`)
- **Beatmap Metadata:** `schema_version`, `track_name`, `duration_s`, `bpm_groove`, `bpm_subdivision`, `frame_rate_hz`
