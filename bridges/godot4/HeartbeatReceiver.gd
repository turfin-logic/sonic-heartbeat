class_name HeartbeatReceiver
extends Node
## Receives Sonic Heartbeat DSP telemetry via live UDP JSON or an offline beatmap JSON.
##
## Attach to any Node in Godot 4.3+, wire an optional AudioStreamPlayer (for offline mode),
## a Node2D pulse_target, and/or a Camera2D, or connect to the emitted signals directly.

signal beat_hit(strength: float, is_drop: bool)
signal heartbeat_surge(intensity: float)
signal frame_updated(data: Dictionary)

@export_group("Source")
@export var use_live_udp: bool = true
@export var udp_port: int = 9001
@export_file("*.json") var beatmap_json_path: String = ""
@export var audio_player: AudioStreamPlayer

@export_group("Visual Targets")
@export var pulse_target: Node2D
@export var camera_2d: Camera2D

@export_group("Tuning")
@export_range(0.0, 1.0, 0.01) var heartbeat_threshold: float = 0.70
@export var pulse_scale_boost: float = 0.45
@export var shake_strength: float = 12.0

## Latest DSP values (0.0 - 1.0 normalized except current_bpm).
var heartbeat: float = 0.0
var sub_bass: float = 0.0
var bass: float = 0.0
var mid: float = 0.0
var high: float = 0.0
var rms: float = 0.0
var onset: float = 0.0
var current_bpm: float = 0.0

## Metadata loaded from an offline beatmap JSON.
var schema_version: String = ""
var track_name: String = ""
var duration_s: float = 0.0
var bpm_groove: float = 0.0
var bpm_subdivision: float = 0.0
var frame_rate_hz: float = 30.0

var _udp: PacketPeerUDP = PacketPeerUDP.new()
var _udp_bound: bool = false

var _beats: Array = []
var _timeline: Array = []
var _beat_cursor: int = 0
var _timeline_cursor: int = 0
var _last_playback_t: float = -1.0

var _base_pulse_scale: Vector2 = Vector2.ONE
var _visual_heartbeat: float = 0.0
var _shake_amount: float = 0.0
var _last_shake_offset: Vector2 = Vector2.ZERO


func _ready() -> void:
	if pulse_target != null:
		_base_pulse_scale = pulse_target.scale

	if use_live_udp:
		_start_udp()
	elif not beatmap_json_path.is_empty():
		load_beatmap(beatmap_json_path)


func _exit_tree() -> void:
	_stop_udp()
	if camera_2d != null and _last_shake_offset != Vector2.ZERO:
		camera_2d.offset -= _last_shake_offset
		_last_shake_offset = Vector2.ZERO


func _process(delta: float) -> void:
	if use_live_udp:
		_process_live_udp()
	else:
		_process_offline_beatmap()

	_update_visuals(delta)


## Loads and parses an offline Sonic Heartbeat JSON beatmap (schema v1.0).
func load_beatmap(path: String) -> bool:
	if not FileAccess.file_exists(path):
		push_error("HeartbeatReceiver: Beatmap file not found: %s" % path)
		return false

	var file := FileAccess.open(path, FileAccess.READ)
	if file == null:
		push_error("HeartbeatReceiver: Failed to open beatmap: %s" % path)
		return false

	var parsed: Variant = JSON.parse_string(file.get_as_text())
	if typeof(parsed) != TYPE_DICTIONARY:
		push_error("HeartbeatReceiver: Invalid JSON root in beatmap: %s" % path)
		return false

	var root: Dictionary = parsed
	schema_version = str(root.get("schema_version", ""))
	track_name = str(root.get("track_name", ""))
	duration_s = float(root.get("duration_s", 0.0))
	bpm_groove = float(root.get("bpm_groove", 0.0))
	bpm_subdivision = float(root.get("bpm_subdivision", 0.0))
	frame_rate_hz = float(root.get("frame_rate_hz", 30.0))
	current_bpm = bpm_groove

	var raw_beats: Variant = root.get("beats", [])
	_beats = raw_beats if typeof(raw_beats) == TYPE_ARRAY else []

	var raw_timeline: Variant = root.get("timeline", [])
	_timeline = raw_timeline if typeof(raw_timeline) == TYPE_ARRAY else []

	reset_offline_cursors()
	return true


## Resets offline playback cursors (call when restarting or manually seeking audio).
func reset_offline_cursors() -> void:
	_beat_cursor = 0
	_timeline_cursor = 0
	_last_playback_t = -1.0


func _start_udp() -> void:
	_stop_udp()
	var err: Error = _udp.bind(udp_port)
	if err != OK:
		push_error("HeartbeatReceiver: Failed to bind UDP port %d (err=%d)" % [udp_port, err])
		_udp_bound = false
		return
	_udp_bound = true


func _stop_udp() -> void:
	if _udp_bound:
		_udp.close()
		_udp_bound = false


func _process_live_udp() -> void:
	if not _udp_bound or _udp.get_available_packet_count() <= 0:
		return

	var latest_data: Dictionary = {}
	var any_beat: bool = false
	var best_beat_strength: float = 0.0
	var any_drop: bool = false

	# Drain all queued packets so visuals track the newest frame with minimal latency,
	# while preserving any beat trigger that arrived in the drained batch.
	while _udp.get_available_packet_count() > 0:
		var raw: PackedByteArray = _udp.get_packet()
		var parsed: Variant = JSON.parse_string(raw.get_string_from_utf8())
		if typeof(parsed) != TYPE_DICTIONARY:
			continue

		var pkt: Dictionary = parsed
		latest_data = pkt

		if bool(pkt.get("beat", false)):
			any_beat = true
			var pkt_onset: float = float(pkt.get("onset", 0.0))
			var pkt_hb: float = float(pkt.get("heartbeat", 0.0))
			best_beat_strength = maxf(best_beat_strength, maxf(pkt_onset, pkt_hb))
			if pkt_hb >= heartbeat_threshold:
				any_drop = true

	if latest_data.is_empty():
		return

	_apply_telemetry(latest_data, float(latest_data.get("bpm", current_bpm)))
	frame_updated.emit(latest_data)

	if heartbeat >= heartbeat_threshold:
		heartbeat_surge.emit(heartbeat)
		_shake_amount = maxf(_shake_amount, heartbeat)

	if any_beat:
		beat_hit.emit(best_beat_strength, any_drop)
		_shake_amount = maxf(_shake_amount, 1.0 if any_drop else best_beat_strength * 0.5)


func _process_offline_beatmap() -> void:
	if audio_player == null or not audio_player.playing or _timeline.is_empty():
		return

	var t: float = audio_player.get_playback_position()

	# Detect track loop or backward seek and realign cursors via binary search.
	if _last_playback_t < 0.0 and t > 0.25:
		_timeline_cursor = _binary_search_time(_timeline, t)
		_beat_cursor = _binary_search_beat_start(t)
	elif _last_playback_t >= 0.0 and t < _last_playback_t - 0.02:
		_timeline_cursor = _binary_search_time(_timeline, t)
		_beat_cursor = _binary_search_beat_start(t)

	_last_playback_t = t

	# Advance timeline cursor sequentially from current position (or jump if seeked forward).
	if _timeline_cursor >= _timeline.size() or float(_timeline[_timeline_cursor].get("t", 0.0)) > t:
		_timeline_cursor = _binary_search_time(_timeline, t)
	else:
		while _timeline_cursor + 1 < _timeline.size() and float(_timeline[_timeline_cursor + 1].get("t", 0.0)) <= t:
			_timeline_cursor += 1

	var frame_src: Dictionary = _timeline[_timeline_cursor]
	_apply_telemetry(frame_src, bpm_groove)

	var beat_fired: bool = false
	while _beat_cursor < _beats.size() and float(_beats[_beat_cursor].get("t", 0.0)) <= t:
		var beat_entry: Dictionary = _beats[_beat_cursor]
		var strength: float = float(beat_entry.get("strength", 0.0))
		var is_drop: bool = bool(beat_entry.get("is_drop", false))
		beat_hit.emit(strength, is_drop)
		_shake_amount = maxf(_shake_amount, 1.0 if is_drop else strength * 0.5)
		beat_fired = true
		_beat_cursor += 1

	var payload: Dictionary = frame_src.duplicate()
	payload["beat"] = beat_fired
	payload["bpm"] = bpm_groove
	frame_updated.emit(payload)

	if heartbeat >= heartbeat_threshold:
		heartbeat_surge.emit(heartbeat)
		_shake_amount = maxf(_shake_amount, heartbeat)


func _apply_telemetry(d: Dictionary, bpm_val: float) -> void:
	rms = float(d.get("rms", 0.0))
	heartbeat = float(d.get("heartbeat", 0.0))
	sub_bass = float(d.get("sub_bass", 0.0))
	bass = float(d.get("bass", 0.0))
	mid = float(d.get("mid", 0.0))
	high = float(d.get("high", 0.0))
	onset = float(d.get("onset", 0.0))
	current_bpm = bpm_val


func _binary_search_time(entries: Array, t: float) -> int:
	if entries.is_empty():
		return 0
	var lo: int = 0
	var hi: int = entries.size() - 1
	while lo < hi:
		var mid_idx: int = (lo + hi + 1) >> 1
		if float(entries[mid_idx].get("t", 0.0)) <= t:
			lo = mid_idx
		else:
			hi = mid_idx - 1
	return lo


func _binary_search_beat_start(t: float) -> int:
	var lo: int = 0
	var hi: int = _beats.size()
	while lo < hi:
		var mid_idx: int = (lo + hi) >> 1
		if float(_beats[mid_idx].get("t", 0.0)) < t:
			lo = mid_idx + 1
		else:
			hi = mid_idx
	return lo


func _update_visuals(delta: float) -> void:
	_visual_heartbeat = lerpf(_visual_heartbeat, heartbeat, clampf(delta * 24.0, 0.0, 1.0))

	if pulse_target != null:
		pulse_target.scale = _base_pulse_scale * (1.0 + _visual_heartbeat * pulse_scale_boost)

	if camera_2d != null:
		camera_2d.offset -= _last_shake_offset
		if _shake_amount > 0.001:
			var mag: float = shake_strength * _shake_amount
			_last_shake_offset = Vector2(randf_range(-mag, mag), randf_range(-mag, mag))
			camera_2d.offset += _last_shake_offset
			_shake_amount = maxf(0.0, _shake_amount - delta * 4.5)
		else:
			_last_shake_offset = Vector2.ZERO
