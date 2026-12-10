# Sonic Heartbeat

**Physics- & Chemistry-Driven Audio Game Engine** — combines psychoacoustic DSP, damped harmonic oscillation, thermodynamics, Arrhenius chemical kinetics, neurochemistry, and 2D Chladni cymatics for slowed phonk, heavy bass tracks, and rhythm-reactive indie games.

Includes:
- **Python DSP & Physics Core** (`engine_py/`):
  - `dsp_core.py`: 6-band FFT energy, **log-compressed SuperFlux**, **Spectral Centroid (Hz)**, **Wiener Entropy / Spectral Flatness**, dual BPM tracking (`bpm_groove` + `bpm_subdivision`), and causal `StreamingAnalyzer`.
  - `physics_chem.py`: **BioPhysicsEngine** computing calibrated **Acoustic Pressure (Pa)**, **Damped Driven Harmonic Oscillator** ($m\ddot{x} + c\dot{x} + kx = F_{\text{bass}}$), **Thermodynamics** (Joule acoustic heating + Newton's Law of Cooling across `CONDENSED → KINETIC → IONIZED → SUPERNOVA` phases), **Arrhenius Reaction Rate** ($k = Ae^{-E_a/RT}$), **Adrenaline / Serotonin** neurochemistry, and **2D Chladni** standing-wave mode numbers `(n, m)`.
  - `analyzer.py` & `realtime_bridge.py`: Offline v1.1 JSON beatmap baker + live WebSocket (`ws://127.0.0.1:8765`), UDP JSON (`127.0.0.1:9001`), and binary OSC (`127.0.0.1:9002`) broadcaster.
- **Playable Web Demo** (`web_demo/`): Zero-build HTML5 Canvas *"Pulse Arena"* (`DSP + PHYSICS v2.0`) featuring live **2D Chladni standing-wave cymatics**, **cylindrical wavefront radiation impulse ($1/\sqrt{r}$)**, **Wien blackbody plasma glow**, **inverse-square magnetic orb attraction**, **Arrhenius Overdrive**, and **Serotonin Shield Regeneration**.
- **Game Engine Bridges** (`bridges/`): Drop-in **Godot 4** (`HeartbeatReceiver.gd`) and **Unity** (`HeartbeatReceiver.cs`) receivers supporting both v1.1 physics/chemistry fields and v1.0 payloads.
- **Optional AI Level Director** (`engine_py/ai_director.py`): Deterministic DSP wave planner with optional support for `OmniRoute` (`http://localhost:20128/v1`) and `FreeLLMAPI` (`http://localhost:3001/v1`).

---

## Real-World Proof: "ZAKHELO (Slowed)" by Rushex

Measured on the full `128.64s @ 48,000 Hz` track (`2048-pt FFT / 512-hop`, `12,056` frames):

| Metric | Measured Value | Game / Physics Role |
| :--- | :--- | :--- |
| **Sub-Bass Power (`20–60 Hz`)** | **67.29%** | Drives Harmonic Spring Core & Chladni mode `n` |
| **Bass Power (`60–150 Hz`)** | **20.09%** | Combined **87.38% low-end power** |
| **Mid (`400–2000 Hz`)** | 2.68% | Stylized vocals & Serotonin calm recovery |
| **Highs (`6000–16000 Hz`)** | **0.00%** | Slowed pitch-down rolls off highs |
| **Tempo (Groove / Subdivision)** | **70.31 BPM** / **137.2 BPM** | Half-time phonk groove + subdivision pacing |
| **Detected Beat Onsets** | **239 beats** (`SuperFlux`) | `6.38%` surge frames (`heartbeat >= 0.70`) |
| **Peak Arena Temperature** | **753.2 K** (`IONIZED`) | Triggers Arrhenius Overdrive & amber-gold plasma shift |
| **Mean Centroid / Peak Pressure** | **739.3 Hz** / **1.01 Pa** | Drives Chladni mode `m` & cylindrical wave impulse |
| **Offline DSP Throughput** | **0.3919 ms / frame** (vs `10.67 ms` budget) | **~27× faster than real time** in pure Python/NumPy |

---

## Architecture

```mermaid
flowchart LR
    A["Audio File / Live Mic"] --> B["DSP Core (SuperFlux + FFT + Centroid + Flatness)"]
    B --> C["BioPhysicsEngine (Spring-Damper + Thermo + Arrhenius + Neurochem + Chladni)"]
    C -->|Offline CLI| D["Beatmap JSON v1.1 (examples/zakhelo_beatmap.json)"]
    C -->|Real-Time Stream| E["Realtime Bridge (WS :8765 / UDP :9001 / OSC :9002)"]
    D --> F["Web Demo (web_demo/)"]
    E --> F
    D --> G["Godot 4 (HeartbeatReceiver.gd)"]
    E --> G
    D --> H["Unity (HeartbeatReceiver.cs)"]
    E --> H
```

---

## Quickstart

### 1. Setup Python Environment
```bash
pip install -r requirements.txt
```

### 2. Run the Playable Web Demo (Instant)
```bash
python -m http.server 8787
```
Open `http://127.0.0.1:8787/web_demo/` in your browser:
- Click **Play ZAKHELO Beatmap** to run the real `ZAKHELO (Slowed)` beatmap + physics/chemistry simulation + synthesized sub-bass thump.
- Or **drag & drop any `.mp3` / `.wav` / `.webm` / `.ogg`** file onto the page for live browser Web Audio API FFT + Spectral Centroid + Wiener Flatness analysis.
- Controls: `WASD` / `Arrows` (or Mouse Follow) to move, `Space` / `Click` on the beat to **Dash & Parry** hazard shards.

### 3. Bake Any Song into a Beatmap v1.1 JSON
```bash
python -m engine_py.analyzer path/to/song.mp3 -o my_beatmap.json --name "My Track"
```

### 4. Stream Live Audio to Web, Godot 4, or Unity
```bash
python -m engine_py.realtime_bridge
# Or replay a local audio file in real-time cadence:
python -m engine_py.realtime_bridge --audio path/to/song.mp3
```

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
