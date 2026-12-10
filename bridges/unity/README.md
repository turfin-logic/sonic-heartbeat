# Sonic Heartbeat — Unity Bridge

Drop-in Unity 2022+ integration (`HeartbeatReceiver.cs`, namespace `SonicHeartbeat`) supporting both **Live UDP JSON streaming** (thread-safe background `UdpClient` + `ConcurrentQueue<LiveFrame>`) and **Offline Beatmap JSON** playback synchronized to an `AudioSource`.

---

## Setup

1. Copy `HeartbeatReceiver.cs` into your Unity project (e.g. `Assets/Scripts/SonicHeartbeat/HeartbeatReceiver.cs`).
2. Add the **HeartbeatReceiver** component to a GameObject in your scene.
3. Optionally assign visual targets in the Inspector:
   - `pulseTarget` (`Transform`): scales dynamically with `Heartbeat` (`1f + Heartbeat * pulseScaleBoost`).
   - `cameraTransform` (`Transform`): applies subtle local-space shake on beats and `Heartbeat >= heartbeatThreshold` surges without fighting follow scripts.

---

## Mode A: Live UDP Stream (Real-Time)

1. In the Inspector on `HeartbeatReceiver`:
   - `Mode = LiveUdp`
   - `Udp Port = 9001`
2. Start the Python streamer from the `sonic-heartbeat` repo root:
   ```bash
   # Stream an audio file in real time
   python -m engine_py.realtime_bridge --audio path/to/track.mp3

   # Or stream live microphone / system loopback audio
   python -m engine_py.realtime_bridge
   ```
3. Enter Play Mode. The background UDP thread parses packets off the main thread and pushes `LiveFrame` structs into a `ConcurrentQueue<LiveFrame>`. `Update()` drains all queued packets each frame so visuals stay low-latency while preserving any `beat == true` trigger in the batch.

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

1. Generate a beatmap JSON (or copy `examples/zakhelo_beatmap.json` into `Assets/`):
   ```bash
   python -m engine_py.analyzer path/to/track.mp3 -o Assets/Audio/beatmap.json
   ```
2. In the Inspector on `HeartbeatReceiver`:
   - `Mode = OfflineBeatmap`
   - `Beatmap Json` = your `.json` `TextAsset`
   - `Audio Source` = your playing `AudioSource`
3. Play the `AudioSource`. `HeartbeatReceiver` parses the `TextAsset` with `JsonUtility.FromJson<BeatmapData>` and syncs `timeline` and `beats` to `audioSource.time` using sequential cursors with binary-search realignment on loops or seeks.

---

## Events & Properties

Wire `onBeatHit` (`UnityEvent<float, bool>`), `onHeartbeatSurge` (`UnityEvent<float>`), and `onPhaseChanged` (`UnityEvent<string>`) in the Inspector or via C#:

```csharp
using SonicHeartbeat;
using UnityEngine;

public class BeatReactiveMaterial : MonoBehaviour
{
    [SerializeField] private HeartbeatReceiver receiver;
    [SerializeField] private Renderer targetRenderer;

    private void OnEnable()
    {
        receiver.onBeatHit.AddListener(HandleBeat);
        receiver.onHeartbeatSurge.AddListener(HandleSurge);
        receiver.onPhaseChanged.AddListener(HandlePhaseChanged);
    }

    private void OnDisable()
    {
        receiver.onBeatHit.RemoveListener(HandleBeat);
        receiver.onHeartbeatSurge.RemoveListener(HandleSurge);
        receiver.onPhaseChanged.RemoveListener(HandlePhaseChanged);
    }

    private void Update()
    {
        // Direct normalized (0..1) properties + BPM + physics/chemistry telemetry
        float pulse = receiver.Heartbeat;
        float sub = receiver.SubBass;
        float bpm = receiver.CurrentBpm;
        float tempK = receiver.TempK;
        float adrenaline = receiver.Adrenaline;
        targetRenderer.material.SetFloat("_Heartbeat", pulse);
        targetRenderer.material.SetFloat("_SubBass", sub);
        targetRenderer.material.SetFloat("_TempK", tempK);
        targetRenderer.material.SetFloat("_Adrenaline", adrenaline);
    }

    private void HandleBeat(float strength, bool isDrop)
    {
        if (isDrop)
        {
            Debug.Log($"Drop beat! strength={strength:F2}");
        }
    }

    private void HandleSurge(float intensity)
    {
        // Fires when Heartbeat >= heartbeatThreshold (default 0.70f)
    }

    private void HandlePhaseChanged(string newPhase)
    {
        // Values: "CONDENSED", "KINETIC", "IONIZED", "SUPERNOVA"
        // (automatically derived from TempK when omitted in offline beatmaps)
        Debug.Log($"Matter phase changed to: {newPhase}");
    }
}
```

Available public properties on `HeartbeatReceiver`:
- **DSP:** `Heartbeat`, `SubBass`, `Bass`, `Mid`, `High`, `Rms`, `CurrentBpm`
- **Physics & Chemistry (Schema v1.1 / LiveFrame v2.0):** `CentroidHz`, `Flatness`, `PressurePa`, `TempK` (default `293.15f`), `MatterPhase` (default `"CONDENSED"`), `ReactionRate` (`[0, 1]`), `Adrenaline` (`[0, 1]`), `Serotonin` (`[0, 1]`), `ChladniN` (default `2`), `ChladniM` (default `3`)
- **Beatmap Metadata:** `LoadedBeatmap`
