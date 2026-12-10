using System;
using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using UnityEngine;
using UnityEngine.Events;

namespace SonicHeartbeat
{
    /// <summary>
    /// Receives Sonic Heartbeat DSP telemetry either from a live UDP JSON stream
    /// (engine_py/realtime_bridge.py) or an offline beatmap TextAsset synced to an AudioSource.
    /// </summary>
    public class HeartbeatReceiver : MonoBehaviour
    {
        public enum Mode
        {
            LiveUdp,
            OfflineBeatmap
        }

        [Serializable]
        public class BeatmapData
        {
            public string schema_version;
            public string track_name;
            public float duration_s;
            public float bpm_groove;
            public float bpm_subdivision;
            public float frame_rate_hz;
            public BeatEvent[] beats;
            public TimelineFrame[] timeline;
        }

        [Serializable]
        public struct BeatEvent
        {
            public float t;
            public float strength;
            public bool is_drop;
        }

        [Serializable]
        public struct TimelineFrame
        {
            public float t;
            public float rms;
            public float heartbeat;
            public float sub_bass;
            public float bass;
            public float mid;
            public float high;
            public float onset;
            public float centroid_hz;
            public float flatness;
            public float pressure_pa;
            public float temp_k;
            public string phase;
            public float reaction_rate;
            public float adrenaline;
            public float serotonin;
            public int chladni_n;
            public int chladni_m;
        }

        [Serializable]
        public struct LiveFrame
        {
            public float t;
            public float rms;
            public float heartbeat;
            public float sub_bass;
            public float bass;
            public float mid;
            public float high;
            public float onset;
            public bool beat;
            public float bpm;
            public float centroid_hz;
            public float flatness;
            public float pressure_pa;
            public float temp_k;
            public string phase;
            public float reaction_rate;
            public float adrenaline;
            public float serotonin;
            public int chladni_n;
            public int chladni_m;
        }

        [Header("Source")]
        [SerializeField] private Mode mode = Mode.LiveUdp;
        [SerializeField] private int udpPort = 9001;
        [SerializeField] private TextAsset beatmapJson;
        [SerializeField] private AudioSource audioSource;

        [Header("Heartbeat & Visual Targets")]
        [Range(0f, 1f)]
        [SerializeField] private float heartbeatThreshold = 0.70f;
        [SerializeField] private Transform pulseTarget;
        [SerializeField] private float pulseScaleBoost = 0.45f;
        [SerializeField] private Transform cameraTransform;
        [SerializeField] private float shakeStrength = 0.25f;

        private const float AmbientTempK = 293.15f;
        private const string DefaultPhase = "CONDENSED";
        private const int DefaultChladniN = 2;
        private const int DefaultChladniM = 3;

        [Header("Events")]
        public UnityEvent<float, bool> onBeatHit = new UnityEvent<float, bool>();
        public UnityEvent<float> onHeartbeatSurge = new UnityEvent<float>();
        public UnityEvent<string> onPhaseChanged = new UnityEvent<string>();

        public float Heartbeat { get; private set; }
        public float SubBass { get; private set; }
        public float Bass { get; private set; }
        public float Mid { get; private set; }
        public float High { get; private set; }
        public float Rms { get; private set; }
        public float CurrentBpm { get; private set; }

        // Physics, thermodynamics, neurochemistry, and cymatics telemetry (v1.1 / v2.0).
        public float CentroidHz { get; private set; }
        public float Flatness { get; private set; }
        public float PressurePa { get; private set; }
        public float TempK { get; private set; } = AmbientTempK;
        public string MatterPhase { get; private set; } = DefaultPhase;
        public float ReactionRate { get; private set; }
        public float Adrenaline { get; private set; }
        public float Serotonin { get; private set; }
        public int ChladniN { get; private set; } = DefaultChladniN;
        public int ChladniM { get; private set; } = DefaultChladniM;

        public BeatmapData LoadedBeatmap => _beatmap;

        private readonly ConcurrentQueue<LiveFrame> _frameQueue = new ConcurrentQueue<LiveFrame>();
        private UdpClient _udpClient;
        private Thread _receiveThread;
        private volatile bool _isRunning;

        private BeatmapData _beatmap;
        private int _timelineCursor;
        private int _beatCursor;
        private float _lastAudioTime = -1f;

        private Vector3 _basePulseScale = Vector3.one;
        private float _visualHeartbeat;
        private float _shakeAmount;
        private Vector3 _lastShakeOffset = Vector3.zero;

        private void Awake()
        {
            if (pulseTarget != null)
            {
                _basePulseScale = pulseTarget.localScale;
            }

            if (mode == Mode.LiveUdp)
            {
                StartUdpListener();
            }
            else
            {
                LoadBeatmap();
            }
        }

        private void OnDestroy()
        {
            StopUdpListener();
            ResetCameraShakeOffset();
        }

        private void Update()
        {
            if (mode == Mode.LiveUdp)
            {
                ProcessLiveUdp();
            }
            else
            {
                ProcessOfflineBeatmap();
            }

            UpdateVisuals(Time.deltaTime);
        }

        /// <summary>
        /// Parses the assigned beatmapJson TextAsset via JsonUtility and resets playback cursors.
        /// </summary>
        public bool LoadBeatmap()
        {
            if (beatmapJson == null || string.IsNullOrEmpty(beatmapJson.text))
            {
                Debug.LogWarning("[SonicHeartbeat] OfflineBeatmap mode selected, but beatmapJson is unassigned.");
                _beatmap = null;
                return false;
            }

            _beatmap = JsonUtility.FromJson<BeatmapData>(beatmapJson.text);
            if (_beatmap == null || _beatmap.timeline == null || _beatmap.timeline.Length == 0)
            {
                Debug.LogError("[SonicHeartbeat] Failed to parse valid timeline data from beatmapJson.");
                return false;
            }

            CurrentBpm = _beatmap.bpm_groove;
            ResetOfflineCursors();
            return true;
        }

        /// <summary>
        /// Resets offline lookup cursors (call when restarting or manually seeking audioSource).
        /// </summary>
        public void ResetOfflineCursors()
        {
            _timelineCursor = 0;
            _beatCursor = 0;
            _lastAudioTime = -1f;
        }

        private void StartUdpListener()
        {
            StopUdpListener();

            try
            {
                _udpClient = new UdpClient(udpPort);
                _isRunning = true;
                _receiveThread = new Thread(UdpReceiveLoop)
                {
                    IsBackground = true,
                    Name = "SonicHeartbeatUDP"
                };
                _receiveThread.Start();
            }
            catch (Exception ex)
            {
                Debug.LogError($"[SonicHeartbeat] Failed to bind UDP port {udpPort}: {ex.Message}");
                _isRunning = false;
            }
        }

        private void StopUdpListener()
        {
            _isRunning = false;

            if (_udpClient != null)
            {
                try
                {
                    _udpClient.Close();
                    _udpClient.Dispose();
                }
                catch
                {
                    // Ignore disposal errors during teardown.
                }
                _udpClient = null;
            }

            if (_receiveThread != null)
            {
                if (_receiveThread.IsAlive)
                {
                    _receiveThread.Join(250);
                }
                _receiveThread = null;
            }
        }

        private void UdpReceiveLoop()
        {
            var remoteEp = new IPEndPoint(IPAddress.Any, 0);

            while (_isRunning)
            {
                try
                {
                    UdpClient client = _udpClient;
                    if (client == null)
                    {
                        break;
                    }

                    byte[] raw = client.Receive(ref remoteEp);
                    if (raw == null || raw.Length == 0)
                    {
                        continue;
                    }

                    string json = Encoding.UTF8.GetString(raw);
                    if (TryParseLiveFrame(json, out LiveFrame frame))
                    {
                        // Cap queued packets if the main thread stalls (e.g. paused in Editor).
                        while (_frameQueue.Count >= 512 && _frameQueue.TryDequeue(out _)) { }
                        _frameQueue.Enqueue(frame);
                    }
                }
                catch (SocketException)
                {
                    if (!_isRunning)
                    {
                        break;
                    }
                }
                catch (ObjectDisposedException)
                {
                    break;
                }
                catch
                {
                    if (!_isRunning)
                    {
                        break;
                    }
                }
            }
        }

        private void ProcessLiveUdp()
        {
            if (_frameQueue.IsEmpty)
            {
                return;
            }

            LiveFrame latest = default;
            bool hasFrame = false;
            bool anyBeat = false;
            float bestBeatStrength = 0f;
            bool anyDrop = false;

            // Drain queued packets so latest telemetry wins while preserving beat triggers in the batch.
            while (_frameQueue.TryDequeue(out LiveFrame pkt))
            {
                latest = pkt;
                hasFrame = true;

                if (pkt.beat)
                {
                    anyBeat = true;
                    float s = Mathf.Max(pkt.onset, pkt.heartbeat);
                    if (s > bestBeatStrength)
                    {
                        bestBeatStrength = s;
                    }
                    if (pkt.heartbeat >= heartbeatThreshold)
                    {
                        anyDrop = true;
                    }
                }
            }

            if (!hasFrame)
            {
                return;
            }

            ApplyTelemetry(
                latest.heartbeat,
                latest.sub_bass,
                latest.bass,
                latest.mid,
                latest.high,
                latest.rms,
                latest.bpm,
                latest.centroid_hz,
                latest.flatness,
                latest.pressure_pa,
                latest.temp_k,
                latest.phase,
                latest.reaction_rate,
                latest.adrenaline,
                latest.serotonin,
                latest.chladni_n,
                latest.chladni_m
            );

            if (anyBeat)
            {
                onBeatHit?.Invoke(bestBeatStrength, anyDrop);
                _shakeAmount = Mathf.Max(_shakeAmount, anyDrop ? 1f : bestBeatStrength * 0.5f);
            }
        }

        private void ProcessOfflineBeatmap()
        {
            if (_beatmap == null || _beatmap.timeline == null || _beatmap.timeline.Length == 0)
            {
                return;
            }

            if (audioSource == null || !audioSource.isPlaying)
            {
                return;
            }

            float t = audioSource.time;
            TimelineFrame[] timeline = _beatmap.timeline;
            BeatEvent[] beats = _beatmap.beats;

            if (_lastAudioTime < 0f && t > 0.25f)
            {
                _timelineCursor = BinarySearchTimeline(timeline, t);
                _beatCursor = BinarySearchBeatStart(beats, t);
            }
            else if (_lastAudioTime >= 0f && t < _lastAudioTime - 0.02f)
            {
                _timelineCursor = BinarySearchTimeline(timeline, t);
                _beatCursor = BinarySearchBeatStart(beats, t);
            }

            _lastAudioTime = t;

            if (_timelineCursor >= timeline.Length || timeline[_timelineCursor].t > t)
            {
                _timelineCursor = BinarySearchTimeline(timeline, t);
            }
            else
            {
                while (_timelineCursor + 1 < timeline.Length && timeline[_timelineCursor + 1].t <= t)
                {
                    _timelineCursor++;
                }
            }

            TimelineFrame frame = timeline[_timelineCursor];
            ApplyTelemetry(
                frame.heartbeat,
                frame.sub_bass,
                frame.bass,
                frame.mid,
                frame.high,
                frame.rms,
                _beatmap.bpm_groove,
                frame.centroid_hz,
                frame.flatness,
                frame.pressure_pa,
                frame.temp_k,
                frame.phase,
                frame.reaction_rate,
                frame.adrenaline,
                frame.serotonin,
                frame.chladni_n,
                frame.chladni_m
            );

            if (beats != null)
            {
                while (_beatCursor < beats.Length && beats[_beatCursor].t <= t)
                {
                    BeatEvent b = beats[_beatCursor];
                    onBeatHit?.Invoke(b.strength, b.is_drop);
                    _shakeAmount = Mathf.Max(_shakeAmount, b.is_drop ? 1f : b.strength * 0.5f);
                    _beatCursor++;
                }
            }
        }

        private void ApplyTelemetry(
            float heartbeat,
            float subBass,
            float bass,
            float mid,
            float high,
            float rms,
            float bpm,
            float centroidHz,
            float flatness,
            float pressurePa,
            float tempK,
            string phase,
            float reactionRate,
            float adrenaline,
            float serotonin,
            int chladniN,
            int chladniM)
        {
            Heartbeat = heartbeat;
            SubBass = subBass;
            Bass = bass;
            Mid = mid;
            High = high;
            Rms = rms;
            CurrentBpm = bpm;

            CentroidHz = centroidHz;
            Flatness = flatness;
            PressurePa = pressurePa;
            TempK = tempK > 0f ? tempK : AmbientTempK;
            ReactionRate = reactionRate;
            Adrenaline = adrenaline;
            Serotonin = serotonin;
            ChladniN = chladniN > 0 ? chladniN : DefaultChladniN;
            ChladniM = chladniM > 0 ? chladniM : DefaultChladniM;

            string nextPhase = string.IsNullOrEmpty(phase) ? ClassifyMatterPhase(TempK) : phase;
            if (!string.Equals(nextPhase, MatterPhase, StringComparison.Ordinal))
            {
                MatterPhase = nextPhase;
                onPhaseChanged?.Invoke(MatterPhase);
            }

            if (Heartbeat >= heartbeatThreshold)
            {
                onHeartbeatSurge?.Invoke(Heartbeat);
                _shakeAmount = Mathf.Max(_shakeAmount, Heartbeat);
            }
        }

        private static string ClassifyMatterPhase(float tempK)
        {
            if (tempK < 350f)
            {
                return "CONDENSED";
            }
            if (tempK < 650f)
            {
                return "KINETIC";
            }
            if (tempK < 1100f)
            {
                return "IONIZED";
            }
            return "SUPERNOVA";
        }

        private void UpdateVisuals(float deltaTime)
        {
            _visualHeartbeat = Mathf.Lerp(_visualHeartbeat, Heartbeat, Mathf.Clamp01(deltaTime * 24f));

            if (pulseTarget != null)
            {
                pulseTarget.localScale = _basePulseScale * (1f + _visualHeartbeat * pulseScaleBoost);
            }

            if (cameraTransform != null)
            {
                ResetCameraShakeOffset();
                if (_shakeAmount > 0.001f)
                {
                    float mag = shakeStrength * _shakeAmount;
                    _lastShakeOffset = new Vector3(
                        UnityEngine.Random.Range(-mag, mag),
                        UnityEngine.Random.Range(-mag, mag),
                        0f
                    );
                    cameraTransform.localPosition += _lastShakeOffset;
                    _shakeAmount = Mathf.Max(0f, _shakeAmount - deltaTime * 4.5f);
                }
            }
        }

        private void ResetCameraShakeOffset()
        {
            if (cameraTransform != null && _lastShakeOffset != Vector3.zero)
            {
                cameraTransform.localPosition -= _lastShakeOffset;
                _lastShakeOffset = Vector3.zero;
            }
        }

        private static int BinarySearchTimeline(TimelineFrame[] timeline, float t)
        {
            int lo = 0;
            int hi = timeline.Length - 1;
            while (lo < hi)
            {
                int mid = (lo + hi + 1) >> 1;
                if (timeline[mid].t <= t)
                {
                    lo = mid;
                }
                else
                {
                    hi = mid - 1;
                }
            }
            return lo;
        }

        private static int BinarySearchBeatStart(BeatEvent[] beats, float t)
        {
            if (beats == null || beats.Length == 0)
            {
                return 0;
            }

            int lo = 0;
            int hi = beats.Length;
            while (lo < hi)
            {
                int mid = (lo + hi) >> 1;
                if (beats[mid].t < t)
                {
                    lo = mid + 1;
                }
                else
                {
                    hi = mid;
                }
            }
            return lo;
        }

        /// <summary>
        /// Thread-safe, pure-C# parser for flat LiveFrame UDP JSON packets.
        /// Avoids calling UnityEngine.JsonUtility from the background UDP thread.
        /// </summary>
        private static bool TryParseLiveFrame(string json, out LiveFrame frame)
        {
            frame = default;
            if (string.IsNullOrEmpty(json))
            {
                return false;
            }

            int start = json.IndexOf('{');
            int end = json.LastIndexOf('}');
            if (start < 0 || end <= start)
            {
                return false;
            }

            bool parsedAny = false;
            int pos = start + 1;

            while (pos < end)
            {
                int keyStart = json.IndexOf('"', pos);
                if (keyStart < 0 || keyStart >= end)
                {
                    break;
                }

                int keyEnd = json.IndexOf('"', keyStart + 1);
                if (keyEnd < 0 || keyEnd >= end)
                {
                    break;
                }

                string key = json.Substring(keyStart + 1, keyEnd - keyStart - 1);
                int colon = json.IndexOf(':', keyEnd + 1);
                if (colon < 0 || colon >= end)
                {
                    break;
                }

                int valStart = colon + 1;
                int comma = json.IndexOf(',', valStart);
                int valEnd = (comma >= 0 && comma < end) ? comma : end;
                string rawVal = json.Substring(valStart, valEnd - valStart).Trim();

                switch (key)
                {
                    case "t":
                        if (TryParseFloat(rawVal, out frame.t)) parsedAny = true;
                        break;
                    case "rms":
                        if (TryParseFloat(rawVal, out frame.rms)) parsedAny = true;
                        break;
                    case "heartbeat":
                        if (TryParseFloat(rawVal, out frame.heartbeat)) parsedAny = true;
                        break;
                    case "sub_bass":
                        if (TryParseFloat(rawVal, out frame.sub_bass)) parsedAny = true;
                        break;
                    case "bass":
                        if (TryParseFloat(rawVal, out frame.bass)) parsedAny = true;
                        break;
                    case "mid":
                        if (TryParseFloat(rawVal, out frame.mid)) parsedAny = true;
                        break;
                    case "high":
                        if (TryParseFloat(rawVal, out frame.high)) parsedAny = true;
                        break;
                    case "onset":
                        if (TryParseFloat(rawVal, out frame.onset)) parsedAny = true;
                        break;
                    case "bpm":
                        if (TryParseFloat(rawVal, out frame.bpm)) parsedAny = true;
                        break;
                    case "beat":
                        if (bool.TryParse(rawVal, out frame.beat)) parsedAny = true;
                        break;
                    case "centroid_hz":
                        if (TryParseFloat(rawVal, out frame.centroid_hz)) parsedAny = true;
                        break;
                    case "flatness":
                        if (TryParseFloat(rawVal, out frame.flatness)) parsedAny = true;
                        break;
                    case "pressure_pa":
                        if (TryParseFloat(rawVal, out frame.pressure_pa)) parsedAny = true;
                        break;
                    case "temp_k":
                        if (TryParseFloat(rawVal, out frame.temp_k)) parsedAny = true;
                        break;
                    case "phase":
                        if (TryParseJsonString(rawVal, out frame.phase)) parsedAny = true;
                        break;
                    case "reaction_rate":
                        if (TryParseFloat(rawVal, out frame.reaction_rate)) parsedAny = true;
                        break;
                    case "adrenaline":
                        if (TryParseFloat(rawVal, out frame.adrenaline)) parsedAny = true;
                        break;
                    case "serotonin":
                        if (TryParseFloat(rawVal, out frame.serotonin)) parsedAny = true;
                        break;
                    case "chladni_n":
                        if (TryParseInt(rawVal, out frame.chladni_n)) parsedAny = true;
                        break;
                    case "chladni_m":
                        if (TryParseInt(rawVal, out frame.chladni_m)) parsedAny = true;
                        break;
                }

                pos = valEnd + 1;
            }

            return parsedAny;
        }

        private static bool TryParseFloat(string s, out float value)
        {
            return float.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out value);
        }

        private static bool TryParseInt(string s, out int value)
        {
            return int.TryParse(s, NumberStyles.Integer, CultureInfo.InvariantCulture, out value);
        }

        private static bool TryParseJsonString(string s, out string value)
        {
            if (s.Length >= 2 && s[0] == '"' && s[s.Length - 1] == '"')
            {
                value = s.Substring(1, s.Length - 2);
                return true;
            }
            if (string.Equals(s, "null", StringComparison.OrdinalIgnoreCase))
            {
                value = null;
                return true;
            }
            value = null;
            return false;
        }
    }
}
