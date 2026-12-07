# Sonic Heartbeat

**Audio-driven game mechanics & real-time sub-bass heartbeat engine** — designed for slowed phonk, heavy bass tracks, and rhythm-reactive indie games.

Includes:
- **Python DSP Engine** (`engine_py/`): Offline beatmap JSON baker (`analyzer.py`) + low-latency real-time WebSocket/UDP/OSC streamer (`realtime_bridge.py`).
- **Playable Web Demo** (`web_demo/`): Zero-build HTML5 Canvas *"Pulse Arena"* mini-game supporting pre-baked beatmaps, drag-and-drop local audio (Web Audio API FFT), and live Python WebSocket streaming.
- **Game Engine Bridges** (`bridges/`): Drop-in **Godot 4** (`HeartbeatReceiver.gd`) and **Unity** (`HeartbeatReceiver.cs`) receivers supporting both live UDP JSON and timeline-synced offline beatmaps.
- **Optional AI Level Director** (`engine_py/ai_director.py`): Deterministic DSP wave planner with optional support for local OpenAI-compatible routers such as `OmniRoute` (`http://localhost:20128/v1`) and `FreeLLMAPI` (`http://localhost:3001/v1`).

---

## Why Standard Beat Detectors Fail on Slowed Phonk

Tested directly against **"ZAKHELO (Slowed)" by Rushex** (`128.64s @ 48,000 Hz`, `2048-pt FFT / 512-hop`):

| Metric | Measured Value | Game Design Meaning |
| :--- | :--- | :--- |
| **Sub-Bass Power (`20–60 Hz`)** | **67.29%** | Drives Heartbeat Core scale & screen shake |
| **Bass Power (`60–150 Hz`)** | **20.09%** | Combined **87.38% low-end power** |
| **Mid (`400–2000 Hz`)** | 2.68% | Stylized vocals / tension |
| **Highs (`6000–16000 Hz`)** | **0.00%** | Slowed pitch-down rolls off highs (hi-hat detectors miss) |
| **Tempo (Groove / Subdivision)** | **70.31 BPM** / **140.62 BPM** | Half-time phonk groove + exact `2×` combat subdivision |
| **Detected Beat Onsets** | **268 beats** | `6.38%` surge frames (`heartbeat >= 0.70`) |
| **Offline DSP Throughput** | **1.21 ms / frame** (vs `10.67 ms` budget) | ~9× faster than real time in pure Python/NumPy |

Instead of relying on high-frequency transients, **Sonic Heartbeat** computes a weighted low-end heartbeat envelope (`0.55 * sub_bass + 0.45 * bass`) and sub-bass-weighted spectral flux (`0.60 * low_flux + 0.40 * full_flux`) with adaptive local thresholding.

---

## Architecture

```mermaid
flowchart LR
    A["Audio File / Live Mic"] --> B["Python DSP Core (engine_py/dsp_core.py)"]
    B -->|Offline CLI| C["Beatmap JSON v1.0 (examples/zakhelo_beatmap.json)"]
    B -->|Real-Time <15ms hop| D["Realtime Bridge (WebSocket :8765 / UDP :9001 / OSC :9002)"]
    C --> E["Web Demo (web_demo/)"]
    D --> E
    C --> F["Godot 4 (HeartbeatReceiver.gd)"]
    D --> F
    C --> G["Unity (HeartbeatReceiver.cs)"]
    D --> G
```

---

## Quickstart

### 1. Setup Python Environment
```bash
pip install -r requirements.txt
```

### 2. Run the Playable Web Demo (Instant)
Serve the repo root with Python's built-in HTTP server so `web_demo/` can fetch `examples/zakhelo_beatmap.json`:
```bash
python -m http.server 8787
```
Open `http://127.0.0.1:8787/web_demo/` in your browser:
- Click **Play ZAKHELO Beatmap** to test with the real pre-analyzed `ZAKHELO (Slowed)` beatmap + synthesized sub-bass pulse.
- Or **drag & drop any `.mp3` / `.wav` / `.webm` / `.ogg`** file onto the page for live browser Web Audio API FFT analysis.
- Controls: `WASD` / `Arrows` (or Mouse Follow) to move, `Space` / `Click` on the beat to **Dash & Parry** hazard shards.

### 3. Bake Any Song into a Game Beatmap JSON
```bash
python -m engine_py.analyzer path/to/song.mp3 -o my_beatmap.json --name "My Track"
```

### 4. Stream Live Audio to Web, Godot 4, or Unity
```bash
# Live microphone / loopback input:
python -m engine_py.realtime_bridge

# Or replay an audio file in real-time cadence:
python -m engine_py.realtime_bridge --audio path/to/song.mp3
```
Streams simultaneously to:
- **WebSocket:** `ws://127.0.0.1:8765`
- **UDP JSON:** `127.0.0.1:9001`
- **OSC UDP:** `127.0.0.1:9002` (`/heartbeat/frame`)

### 5. Godot 4 & Unity Bridges
- Godot 4 setup: see [bridges/godot4/README.md](bridges/godot4/README.md)
- Unity setup: see [bridges/unity/README.md](bridges/unity/README.md)

---

## Tests & Benchmarks

```bash
python -m pytest -v
python benchmarks/run_benchmark.py
```

---

## License

MIT — see [LICENSE](LICENSE). Audio files are gitignored; only derived numerical DSP beatmaps are included in `examples/`.
