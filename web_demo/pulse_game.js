(() => {
  "use strict";

  // ---------------------------------------------------------------------------
  // Constants & Theme
  // ---------------------------------------------------------------------------
  const COLORS = {
    bg: "#0a0c12",
    crimson: "#f43f5e",
    cyan: "#22d3ee",
    gold: "#facc15",
    violet: "#a855f7",
    white: "#f8fafc",
    muted: "#64748b",
  };

  const BEAT_SYNC_WINDOW_MS = 140;
  const DROP_THRESHOLD = 0.7;
  const WS_URL = "ws://127.0.0.1:8765";
  const BEATMAP_URL = "../examples/zakhelo_beatmap.json";

  // Physics & Chemistry constants
  const AMBIENT_TEMP_K = 293.15;
  const GAS_CONSTANT_R = 8.31446;
  const ACTIVATION_ENERGY = 14500.0;
  const REF_PRESSURE_PA = 20e-6;
  const SPRING_K = 180.0;
  const DAMPING_C = 16.0;
  const SPRING_MASS = 1.0;
  const COOLING_COEFF = 0.28;
  const HEATING_GAIN = 420.0;
  const CHLADNI_SIZE = 52;

  // ---------------------------------------------------------------------------
  // DOM References
  // ---------------------------------------------------------------------------
  const dom = {
    statusBanner: document.getElementById("statusBanner"),
    btnZakhelo: document.getElementById("btnZakhelo"),
    btnZakheloText: document.getElementById("btnZakheloText"),
    audioFileInput: document.getElementById("audioFileInput"),
    btnBridge: document.getElementById("btnBridge"),
    btnBridgeText: document.getElementById("btnBridgeText"),
    btnControlMode: document.getElementById("btnControlMode"),
    btnAudioMute: document.getElementById("btnAudioMute"),
    btnResetGame: document.getElementById("btnResetGame"),
    btnRestartRun: document.getElementById("btnRestartRun"),
    dragOverlay: document.getElementById("dragOverlay"),
    gameOverOverlay: document.getElementById("gameOverOverlay"),
    finalScore: document.getElementById("finalScore"),
    finalCombo: document.getElementById("finalCombo"),
    finalAccuracy: document.getElementById("finalAccuracy"),

    hudScore: document.getElementById("hudScore"),
    hudCombo: document.getElementById("hudCombo"),
    hudAccuracy: document.getElementById("hudAccuracy"),
    hudHpBar: document.getElementById("hudHpBar"),
    hudHpText: document.getElementById("hudHpText"),

    telTrackName: document.getElementById("telTrackName"),
    telSectionBadge: document.getElementById("telSectionBadge"),
    telBpm: document.getElementById("telBpm"),
    telHeartbeatPct: document.getElementById("telHeartbeatPct"),
    telTime: document.getElementById("telTime"),
    telDuration: document.getElementById("telDuration"),
    telRmsPct: document.getElementById("telRmsPct"),

    meterSub: document.getElementById("meterSub"),
    meterBass: document.getElementById("meterBass"),
    meterMid: document.getElementById("meterMid"),
    meterHigh: document.getElementById("meterHigh"),
    meterHeartbeat: document.getElementById("meterHeartbeat"),

    valSub: document.getElementById("valSub"),
    valBass: document.getElementById("valBass"),
    valMid: document.getElementById("valMid"),
    valHigh: document.getElementById("valHigh"),
    valHeartbeat: document.getElementById("valHeartbeat"),

    phyPhaseBadge: document.getElementById("phyPhaseBadge"),
    phyTemp: document.getElementById("phyTemp"),
    phyPressure: document.getElementById("phyPressure"),
    phyCentroid: document.getElementById("phyCentroid"),
    phyChladni: document.getElementById("phyChladni"),
    meterArrhenius: document.getElementById("meterArrhenius"),
    valArrhenius: document.getElementById("valArrhenius"),
    meterAdrenaline: document.getElementById("meterAdrenaline"),
    valAdrenaline: document.getElementById("valAdrenaline"),
    meterSerotonin: document.getElementById("meterSerotonin"),
    valSerotonin: document.getElementById("valSerotonin"),

    arenaCanvas: document.getElementById("arenaCanvas"),
    oscCanvas: document.getElementById("oscCanvas"),
    canvasContainer: document.getElementById("canvasContainer"),
  };

  const arenaCtx = dom.arenaCanvas.getContext("2d");
  const oscCtx = dom.oscCanvas.getContext("2d");

  // ---------------------------------------------------------------------------
  // Utility Helpers
  // ---------------------------------------------------------------------------
  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function lerp(a, b, t) {
    return a + (b - a) * t;
  }

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) sec = 0;
    const mins = Math.floor(sec / 60);
    const rem = sec - mins * 60;
    const whole = Math.floor(rem);
    const tenths = Math.floor((rem - whole) * 10);
    return `${String(mins).padStart(2, "0")}:${String(whole).padStart(2, "0")}.${tenths}`;
  }

  function setStatus(message, kind = "info") {
    dom.statusBanner.textContent = message;
    dom.statusBanner.className = `status-banner status-${kind}`;
  }

  // ---------------------------------------------------------------------------
  // Physics, Thermodynamics, Arrhenius Chemistry, Neurochemistry & Cymatics
  // ---------------------------------------------------------------------------
  function classifyMatterPhase(tempK) {
    if (tempK < 350.0) return "CONDENSED";
    if (tempK < 650.0) return "KINETIC";
    if (tempK < 1100.0) return "IONIZED";
    return "SUPERNOVA";
  }

  function arrheniusRateNormalized(tempK) {
    const tSafe = Math.max(200.0, tempK);
    const kRaw = Math.exp(-ACTIVATION_ENERGY / (GAS_CONSTANT_R * tSafe));
    const kAmb = Math.exp(-ACTIVATION_ENERGY / (GAS_CONSTANT_R * AMBIENT_TEMP_K));
    const kMax = Math.exp(-ACTIVATION_ENERGY / (GAS_CONSTANT_R * 1350.0));
    if (kMax <= kAmb) return 0;
    return clamp((kRaw - kAmb) / (kMax - kAmb), 0, 1);
  }

  function acousticPressurePa(rmsNorm) {
    const clamped = clamp(rmsNorm, 1e-5, 1.0);
    const splDb = 94.0 + 20.0 * Math.log10(clamped);
    return REF_PRESSURE_PA * Math.pow(10, splDb / 20.0);
  }

  function cymaticModes(centroidHz, subBass) {
    const n = clamp(2 + Math.floor(clamp(subBass, 0, 1) * 4.0), 2, 6);
    const mBase = clamp(
      3 + Math.floor(clamp((centroidHz - 120.0) / 2400.0, 0, 1) * 6.0),
      3,
      9
    );
    const m = mBase === n ? (mBase < 9 ? mBase + 1 : mBase - 1) : mBase;
    return [n, m];
  }

  function lerpRgb(c0, c1, t) {
    const u = clamp(t, 0, 1);
    return [
      Math.round(lerp(c0[0], c1[0], u)),
      Math.round(lerp(c0[1], c1[1], u)),
      Math.round(lerp(c0[2], c1[2], u)),
    ];
  }

  function rgbStr(rgb, alpha = 1) {
    return alpha >= 1
      ? `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`
      : `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha.toFixed(3)})`;
  }

  /**
   * Wien's displacement / blackbody thermal palette shift as tempK climbs from
   * ambient (crimson) -> kinetic (amber-orange) -> ionized (gold-white) -> supernova (blue-white plasma).
   */
  function getThermalPalette(tempK, reactionRate) {
    const isThermalActive = reactionRate >= 0.45;
    if (tempK < 350) {
      return {
        isThermalActive,
        innerRgb: [255, 228, 230],
        midRgb: [244, 63, 94],
        outerRgb: [190, 18, 60],
        haloRgb: [244, 63, 94],
        particleHex: COLORS.gold,
      };
    }
    if (tempK < 650) {
      const u = (tempK - 350) / 300;
      const mid = lerpRgb([244, 63, 94], [249, 115, 22], u);
      const outer = lerpRgb([190, 18, 60], [194, 65, 12], u);
      return {
        isThermalActive,
        innerRgb: lerpRgb([255, 228, 230], [254, 240, 138], u),
        midRgb: mid,
        outerRgb: outer,
        haloRgb: mid,
        particleHex: isThermalActive ? "#fb923c" : COLORS.gold,
      };
    }
    if (tempK < 1100) {
      const u = (tempK - 650) / 450;
      const mid = lerpRgb([249, 115, 22], [250, 204, 21], u);
      const outer = lerpRgb([194, 65, 12], [234, 88, 12], u);
      return {
        isThermalActive,
        innerRgb: lerpRgb([254, 240, 138], [255, 255, 245], u),
        midRgb: mid,
        outerRgb: outer,
        haloRgb: lerpRgb([249, 115, 22], [253, 224, 71], u),
        particleHex: "#fde047",
      };
    }
    const u = clamp((tempK - 1100) / 350, 0, 1);
    const mid = lerpRgb([250, 204, 21], [125, 211, 252], u);
    const outer = lerpRgb([234, 88, 12], [56, 189, 248], u);
    return {
      isThermalActive: true,
      innerRgb: [240, 249, 255],
      midRgb: mid,
      outerRgb: outer,
      haloRgb: lerpRgb([253, 224, 71], [186, 230, 253], u),
      particleHex: "#bae6fd",
    };
  }

  const bioPhysics = {
    springDisp: 0,
    springVel: 0,
    tempK: AMBIENT_TEMP_K,
    parryHeatK: 0,
    phase: "CONDENSED",
    reactionRate: 0,
    adrenaline: 0,
    serotonin: 0.35,
    pressurePa: 0,
    centroidHz: 0,
    flatness: 0,
    chladniN: 2,
    chladniM: 3,
    beatPending: false,
    beatStrengthPending: 0,
  };

  function resetBioPhysics() {
    bioPhysics.springDisp = 0;
    bioPhysics.springVel = 0;
    bioPhysics.tempK = AMBIENT_TEMP_K;
    bioPhysics.parryHeatK = 0;
    bioPhysics.phase = "CONDENSED";
    bioPhysics.reactionRate = 0;
    bioPhysics.adrenaline = 0;
    bioPhysics.serotonin = 0.35;
    bioPhysics.pressurePa = 0;
    bioPhysics.centroidHz = 0;
    bioPhysics.flatness = 0;
    bioPhysics.chladniN = 2;
    bioPhysics.chladniM = 3;
    bioPhysics.beatPending = false;
    bioPhysics.beatStrengthPending = 0;
  }

  // Offscreen 52x52 Chladni standing-wave cymatics renderer with precomputed trig LUT
  const chladniState = {
    canvas: document.createElement("canvas"),
    ctx: null,
    imgData: null,
    cosLut: [],
    lastKey: "",
  };
  chladniState.canvas.width = CHLADNI_SIZE;
  chladniState.canvas.height = CHLADNI_SIZE;
  chladniState.ctx = chladniState.canvas.getContext("2d");
  chladniState.imgData = chladniState.ctx.createImageData(CHLADNI_SIZE, CHLADNI_SIZE);
  for (let k = 0; k <= 9; k++) {
    const row = new Float32Array(CHLADNI_SIZE);
    for (let i = 0; i < CHLADNI_SIZE; i++) {
      const u = (i / (CHLADNI_SIZE - 1)) * 2 - 1;
      row[i] = Math.cos(k * Math.PI * u);
    }
    chladniState.cosLut.push(row);
  }

  function updateChladniCanvas(n, m, energy, reactionRate, palette) {
    const bucketE = Math.round(clamp(energy, 0, 1) * 20);
    const bucketR = Math.round(clamp(reactionRate, 0, 1) * 10);
    const key = `${n}_${m}_${bucketE}_${bucketR}`;
    if (key === chladniState.lastKey) return;
    chladniState.lastKey = key;

    const lutN = chladniState.cosLut[clamp(n, 2, 9)];
    const lutM = chladniState.cosLut[clamp(m, 2, 9)];
    const data = chladniState.imgData.data;

    // Nodal color shifts from cyber-cyan toward thermal gold/plasma as reactionRate climbs
    const thermalMix = reactionRate >= 0.45 ? clamp((reactionRate - 0.45) / 0.55, 0, 1) : 0;
    const baseRgb = lerpRgb([34, 211, 238], palette.haloRgb, thermalMix * 0.85);
    const intensity = 0.28 + 0.72 * clamp(energy, 0, 1);

    let ptr = 0;
    for (let iy = 0; iy < CHLADNI_SIZE; iy++) {
      const cny = lutN[iy];
      const cmy = lutM[iy];
      for (let ix = 0; ix < CHLADNI_SIZE; ix++) {
        const psi = lutN[ix] * cmy - lutM[ix] * cny;
        const absPsi = Math.abs(psi);
        if (absPsi < 0.14) {
          const nodal = Math.pow(1 - absPsi / 0.14, 1.25);
          const alpha = Math.round(clamp(nodal * intensity * 145, 0, 210));
          data[ptr] = baseRgb[0];
          data[ptr + 1] = baseRgb[1];
          data[ptr + 2] = baseRgb[2];
          data[ptr + 3] = alpha;
        } else {
          data[ptr] = 0;
          data[ptr + 1] = 0;
          data[ptr + 2] = 0;
          data[ptr + 3] = 0;
        }
        ptr += 4;
      }
    }
    chladniState.ctx.putImageData(chladniState.imgData, 0, 0);
  }

  // ---------------------------------------------------------------------------
  // Web Audio Synth (Sub-bass thump for Beatmap mode) & File Analyser State
  // ---------------------------------------------------------------------------
  const audioState = {
    ctx: null,
    synthMuted: false,

    // File playback
    mediaEl: null,
    mediaSource: null,
    mediaUrl: null,
    analyser: null,
    freqData: null,
    timeData: null,
    prevMag: null,
    bandBins: null,

    // Causal normalizers matching dsp_core.py StreamingAnalyzer
    bandPeaks: { sub_bass: 1e-4, bass: 1e-4, mid: 1e-4, high: 1e-4 },
    rmsHist: [],
    onsetHist: [],
    beatTimes: [],
    lastBeatAudioT: -10,
    estimatedBpm: 0,
  };

  function ensureAudioContext() {
    if (!audioState.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        audioState.ctx = new AudioCtx();
      }
    }
    if (audioState.ctx && audioState.ctx.state === "suspended") {
      audioState.ctx.resume().catch(() => {});
    }
    return audioState.ctx;
  }

  function playSubBassThump(strength = 0.7, isDrop = false) {
    if (audioState.synthMuted) return;
    const ctx = ensureAudioContext();
    if (!ctx || ctx.state !== "running") return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "sine";
    osc.frequency.setValueAtTime(48, now);
    osc.frequency.exponentialRampToValueAtTime(30, now + 0.16);

    const peakGain = clamp(0.18 + strength * 0.16 + (isDrop ? 0.1 : 0), 0.12, 0.45);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (isDrop ? 0.25 : 0.2));

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.27);
  }

  // ---------------------------------------------------------------------------
  // DSP & Mode State
  // ---------------------------------------------------------------------------
  const state = {
    mode: "idle", // "idle" | "beatmap" | "file" | "bridge"
    beatmap: null,
    beatmapLoadError: null,
    beatmapStartPerf: 0,
    beatCursor: 0,
    timelineCursor: 0,

    ws: null,
    wsConnected: false,

    // Live telemetry [0..1]
    telemetry: {
      t: 0,
      duration: 0,
      rms: 0,
      heartbeat: 0,
      sub_bass: 0,
      bass: 0,
      mid: 0,
      high: 0,
      onset: 0,
      bpm: 0,
      section: "standby",
      trackName: "STANDBY",
    },

    // Beat timing for Sync Parry
    lastBeatPerfMs: -99999,
    lastBeatId: 0,
    lastParriedBeatId: -1,
    nextBeatPerfMs: Infinity,
    beatPulseFlash: 0,
    dropSurgeFlash: 0,

    // Rolling oscilloscope buffer
    oscHistory: [],
  };

  // ---------------------------------------------------------------------------
  // Mode 1: ZAKHELO Beatmap Loader & Player
  // ---------------------------------------------------------------------------
  async function loadZakheloBeatmap(silentOnFileProtocol = true) {
    if (window.location.protocol === "file:") {
      state.beatmapLoadError =
        "Running over file:// blocks JSON fetch. Start 'python -m http.server' in sonic-heartbeat/ or drop an audio file.";
      if (silentOnFileProtocol) {
        setStatus(state.beatmapLoadError, "warn");
      }
      return false;
    }

    try {
      const resp = await fetch(BEATMAP_URL, { cache: "no-store" });
      if (!resp.ok) {
        state.beatmapLoadError = `Beatmap not found (${resp.status}) at ${BEATMAP_URL}. Drop any audio file or connect Live Bridge.`;
        setStatus(state.beatmapLoadError, "warn");
        return false;
      }
      const data = await resp.json();
      if (!data || !Array.isArray(data.timeline) || !Array.isArray(data.beats)) {
        state.beatmapLoadError = "Invalid beatmap JSON schema.";
        setStatus(state.beatmapLoadError, "warn");
        return false;
      }
      state.beatmap = data;
      state.beatmapLoadError = null;
      setStatus(
        `ZAKHELO Beatmap ready (${data.bpm_groove} BPM, ${data.beats.length} beats). Click Play or drop your own track!`,
        "ok"
      );
      return true;
    } catch (_err) {
      state.beatmapLoadError =
        "Unable to load ../examples/zakhelo_beatmap.json. Serve via 'python -m http.server' or drop an audio file.";
      setStatus(state.beatmapLoadError, "warn");
      return false;
    }
  }

  function stopAllModes() {
    // Stop Beatmap
    dom.btnZakhelo.classList.remove("active");
    dom.btnZakheloText.textContent = "Play ZAKHELO Beatmap";

    // Stop Audio File
    if (audioState.mediaEl) {
      audioState.mediaEl.pause();
      audioState.mediaEl.src = "";
      audioState.mediaEl = null;
    }
    if (audioState.mediaSource) {
      try {
        audioState.mediaSource.disconnect();
      } catch (_e) {}
      audioState.mediaSource = null;
    }
    if (audioState.mediaUrl) {
      URL.revokeObjectURL(audioState.mediaUrl);
      audioState.mediaUrl = null;
    }

    // Stop WebSocket Bridge
    if (state.ws) {
      try {
        state.ws.onopen = null;
        state.ws.onmessage = null;
        state.ws.onerror = null;
        state.ws.onclose = null;
        state.ws.close();
      } catch (_e) {}
      state.ws = null;
    }
    state.wsConnected = false;
    dom.btnBridge.classList.remove("active");
    dom.btnBridgeText.textContent = "Connect Live Bridge";

    // Reset physics & chemistry state on mode switch
    resetBioPhysics();

    state.mode = "idle";
    state.nextBeatPerfMs = Infinity;
  }

  async function toggleZakheloMode() {
    if (state.mode === "beatmap") {
      stopAllModes();
      resetTelemetryToStandby();
      setStatus("ZAKHELO Beatmap stopped.", "info");
      return;
    }

    if (!state.beatmap) {
      const ok = await loadZakheloBeatmap(false);
      if (!ok) {
        setStatus(
          state.beatmapLoadError || "Beatmap unavailable. Drop an audio file to play!",
          "warn"
        );
        return;
      }
    }

    stopAllModes();
    ensureAudioContext();

    const bm = state.beatmap;
    state.mode = "beatmap";
    state.beatmapStartPerf = performance.now();
    state.beatCursor = 0;
    state.timelineCursor = 0;

    state.telemetry.trackName = bm.track_name || "ZAKHELO";
    state.telemetry.bpm = Number(bm.bpm_groove) || 70.31;
    state.telemetry.duration = Number(bm.duration_s) || 0;

    dom.btnZakhelo.classList.add("active");
    dom.btnZakheloText.textContent = "Stop ZAKHELO Beatmap";
    setStatus(
      `Playing ZAKHELO Beatmap (${state.telemetry.bpm.toFixed(2)} BPM) — Space / Click on beat to Parry!`,
      "live"
    );
  }

  function updateBeatmapFrame(nowPerf) {
    const bm = state.beatmap;
    if (!bm || !bm.duration_s) return;

    let elapsed = (nowPerf - state.beatmapStartPerf) / 1000;
    if (elapsed >= bm.duration_s) {
      elapsed = elapsed % bm.duration_s;
      state.beatmapStartPerf = nowPerf - elapsed * 1000;
      state.beatCursor = 0;
      state.timelineCursor = 0;
    }

    // Interpolate timeline[]
    const tl = bm.timeline;
    if (tl.length > 0) {
      while (
        state.timelineCursor + 1 < tl.length &&
        tl[state.timelineCursor + 1].t <= elapsed
      ) {
        state.timelineCursor++;
      }
      const f0 = tl[state.timelineCursor];
      const f1 = tl[Math.min(state.timelineCursor + 1, tl.length - 1)];
      const span = Math.max(1e-4, f1.t - f0.t);
      const alpha = f1 === f0 ? 0 : clamp((elapsed - f0.t) / span, 0, 1);

      state.telemetry.t = elapsed;
      state.telemetry.rms = lerp(f0.rms, f1.rms, alpha);
      state.telemetry.heartbeat = lerp(f0.heartbeat, f1.heartbeat, alpha);
      state.telemetry.sub_bass = lerp(f0.sub_bass, f1.sub_bass, alpha);
      state.telemetry.bass = lerp(f0.bass, f1.bass, alpha);
      state.telemetry.mid = lerp(f0.mid, f1.mid, alpha);
      state.telemetry.high = lerp(f0.high, f1.high, alpha);
      state.telemetry.onset = lerp(f0.onset, f1.onset, alpha);

      if (typeof f0.centroid_hz === "number") {
        state.telemetry.centroid_hz = lerp(f0.centroid_hz, f1.centroid_hz ?? f0.centroid_hz, alpha);
      }
      if (typeof f0.flatness === "number") {
        state.telemetry.flatness = lerp(f0.flatness, f1.flatness ?? f0.flatness, alpha);
      }
      if (typeof f0.pressure_pa === "number") {
        state.telemetry.pressure_pa = lerp(f0.pressure_pa, f1.pressure_pa ?? f0.pressure_pa, alpha);
      }
      if (typeof f0.temp_k === "number") {
        state.telemetry.temp_k = lerp(f0.temp_k, f1.temp_k ?? f0.temp_k, alpha);
      }
      if (typeof f0.reaction_rate === "number") {
        state.telemetry.reaction_rate = lerp(f0.reaction_rate, f1.reaction_rate ?? f0.reaction_rate, alpha);
      }
      if (typeof f0.adrenaline === "number") {
        state.telemetry.adrenaline = lerp(f0.adrenaline, f1.adrenaline ?? f0.adrenaline, alpha);
      }
      if (typeof f0.serotonin === "number") {
        state.telemetry.serotonin = lerp(f0.serotonin, f1.serotonin ?? f0.serotonin, alpha);
      }
    }

    // Trigger beats[]
    const beats = bm.beats;
    let beatTriggered = false;
    let beatDrop = false;
    while (state.beatCursor < beats.length && beats[state.beatCursor].t <= elapsed) {
      const b = beats[state.beatCursor];
      state.beatCursor++;
      beatTriggered = true;
      beatDrop = beatDrop || Boolean(b.is_drop);
      onBeatEvent(nowPerf, Number(b.strength) || 0.65, Boolean(b.is_drop), true);
    }

    // Look-ahead next beat timestamp for responsive <=140ms parry timing
    if (state.beatCursor < beats.length) {
      state.nextBeatPerfMs = nowPerf + (beats[state.beatCursor].t - elapsed) * 1000;
    } else if (beats.length > 0) {
      state.nextBeatPerfMs = nowPerf + (bm.duration_s - elapsed + beats[0].t) * 1000;
    } else {
      state.nextBeatPerfMs = Infinity;
    }

    // Track section
    let section = "buildup";
    if (Array.isArray(bm.sections)) {
      for (let i = 0; i < bm.sections.length; i++) {
        const s = bm.sections[i];
        if (elapsed >= s.start_s && elapsed < s.end_s) {
          section = s.label;
          break;
        }
      }
    }
    if (state.telemetry.heartbeat >= DROP_THRESHOLD) {
      section = "drop";
    }
    state.telemetry.section = section;

    pushOscSample(state.telemetry.heartbeat, beatTriggered, beatDrop);
  }

  // ---------------------------------------------------------------------------
  // Mode 2: Web Audio File Drop & Real-Time Pure-JS DSP
  // ---------------------------------------------------------------------------
  function buildBandBinRanges(sampleRate, fftSize) {
    const hzPerBin = sampleRate / fftSize;
    const range = (loHz, hiHz) => {
      const start = Math.max(1, Math.floor(loHz / hzPerBin));
      const end = Math.min(fftSize / 2 - 1, Math.ceil(hiHz / hzPerBin));
      return [start, Math.max(start, end)];
    };
    return {
      sub_bass: range(20, 60),
      bass: range(60, 150),
      mid: range(400, 2000),
      high: range(6000, 16000),
      lowFluxEnd: Math.min(fftSize / 2 - 1, Math.ceil(150 / hzPerBin)),
    };
  }

  function causalNormalizePeak(val, key, decay = 0.994) {
    const prev = audioState.bandPeaks[key] || 1e-4;
    const peak = Math.max(val, prev * decay, 1e-4);
    audioState.bandPeaks[key] = peak;
    return clamp(val / peak, 0, 1);
  }

  function causalNormalizeHist(val, hist, maxLen = 180) {
    hist.push(val);
    if (hist.length > maxLen) hist.shift();
    if (hist.length < 4) {
      const m = Math.max(...hist, 1e-6);
      return clamp(val / m, 0, 1);
    }
    const sorted = hist.slice().sort((a, b) => a - b);
    const p98 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.98))] + 1e-6;
    return clamp(val / p98, 0, 1);
  }

  function loadAudioFile(file) {
    if (!file) return;
    stopAllModes();

    const ctx = ensureAudioContext();
    if (!ctx) {
      setStatus("Web Audio API not supported in this browser.", "warn");
      return;
    }

    const url = URL.createObjectURL(file);
    const audio = new Audio();
    audio.src = url;
    audio.loop = true;
    audio.preload = "auto";

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0.42;

    const source = ctx.createMediaElementSource(audio);
    source.connect(analyser);
    analyser.connect(ctx.destination);

    audioState.mediaEl = audio;
    audioState.mediaSource = source;
    audioState.mediaUrl = url;
    audioState.analyser = analyser;
    audioState.freqData = new Float32Array(analyser.frequencyBinCount);
    audioState.timeData = new Float32Array(analyser.fftSize);
    audioState.prevMag = new Float32Array(analyser.frequencyBinCount);
    audioState.bandBins = buildBandBinRanges(ctx.sampleRate, analyser.fftSize);

    audioState.bandPeaks = { sub_bass: 1e-4, bass: 1e-4, mid: 1e-4, high: 1e-4 };
    audioState.rmsHist = [];
    audioState.onsetHist = [];
    audioState.beatTimes = [];
    audioState.lastBeatAudioT = -10;
    audioState.estimatedBpm = 0;

    state.mode = "file";
    state.telemetry.trackName = file.name.replace(/\.[^.]+$/, "");
    state.telemetry.bpm = 0;
    state.telemetry.section = "intro";

    audio.addEventListener("loadedmetadata", () => {
      state.telemetry.duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    });

    audio.play().then(
      () => {
        setStatus(`Live DSP Active: ${file.name}`, "live");
      },
      () => {
        setStatus(`Loaded ${file.name} — click arena to resume audio if blocked.`, "warn");
      }
    );
  }

  function bandRmsFromLinearMag(mag, startBin, endBin) {
    let sumSq = 0;
    let count = 0;
    for (let i = startBin; i <= endBin; i++) {
      const m = mag[i];
      sumSq += m * m;
      count++;
    }
    return count > 0 ? Math.sqrt(sumSq / count) : 0;
  }

  function updateAudioFileFrame(nowPerf) {
    const audio = audioState.mediaEl;
    const analyser = audioState.analyser;
    if (!audio || !analyser) return;

    const freqDb = audioState.freqData;
    const timeBuf = audioState.timeData;
    const prevMag = audioState.prevMag;
    const bins = audioState.bandBins;

    analyser.getFloatFrequencyData(freqDb);
    analyser.getFloatTimeDomainData(timeBuf);

    // Time-domain RMS
    let sq = 0;
    for (let i = 0; i < timeBuf.length; i++) {
      sq += timeBuf[i] * timeBuf[i];
    }
    const rmsRaw = Math.sqrt(sq / timeBuf.length);

    // Convert dB spectrum to linear magnitude + compute SuperFlux, Spectral Centroid & Wiener Flatness
    const mag = new Float32Array(freqDb.length);
    const hzPerBin = (audioState.ctx ? audioState.ctx.sampleRate : 48000) / analyser.fftSize;
    let fullFlux = 0;
    let lowFlux = 0;
    let powSum = 0;
    let weightedFreqSum = 0;
    let logPowSum = 0;
    let audBins = 0;
    for (let i = 1; i < freqDb.length; i++) {
      const db = freqDb[i];
      const m = db > -140 ? Math.pow(10, db / 20) : 0;
      mag[i] = m;
      const p = m * m;
      const freq = i * hzPerBin;
      if (freq >= 20 && freq <= 16000) {
        powSum += p;
        weightedFreqSum += freq * p;
        logPowSum += Math.log(p + 1e-12);
        audBins++;
      }
      const logM = Math.log1p(10.0 * m);
      const prevLogM = prevMag[i];
      const diff = logM - prevLogM;
      if (diff > 0) {
        fullFlux += diff;
        if (i <= bins.lowFluxEnd) {
          lowFlux += diff;
        }
      }
      prevMag[i] = logM;
    }

    const centroidHz = powSum > 1e-12 ? weightedFreqSum / powSum : 0;
    const arithMeanPow = audBins > 0 ? powSum / audBins + 1e-12 : 1e-12;
    const geomMeanPow = audBins > 0 ? Math.exp(logPowSum / audBins) : 0;
    const flatness = clamp(geomMeanPow / arithMeanPow, 0, 1);

    const subRaw = bandRmsFromLinearMag(mag, bins.sub_bass[0], bins.sub_bass[1]);
    const bassRaw = bandRmsFromLinearMag(mag, bins.bass[0], bins.bass[1]);
    const midRaw = bandRmsFromLinearMag(mag, bins.mid[0], bins.mid[1]);
    const highRaw = bandRmsFromLinearMag(mag, bins.high[0], bins.high[1]);

    const subN = causalNormalizePeak(subRaw, "sub_bass");
    const bassN = causalNormalizePeak(bassRaw, "bass");
    const midN = causalNormalizePeak(midRaw, "mid");
    const highN = causalNormalizePeak(highRaw, "high");

    const heartbeatN = clamp(0.55 * subN + 0.45 * bassN, 0, 1);
    const rmsN = causalNormalizeHist(rmsRaw, audioState.rmsHist);
    const onsetRaw = 0.6 * lowFlux + 0.4 * fullFlux;
    const onsetN = causalNormalizeHist(onsetRaw, audioState.onsetHist, 160);

    // Adaptive onset beat detection
    const recentSlice = audioState.onsetHist.slice(-12);
    const recentMean =
      recentSlice.length > 0
        ? recentSlice.reduce((a, b) => a + b, 0) / recentSlice.length
        : 0;
    const histMaxRef =
      audioState.onsetHist.length > 4
        ? audioState.onsetHist
            .slice()
            .sort((a, b) => a - b)[Math.floor(audioState.onsetHist.length * 0.98)] + 1e-6
        : 1;
    const recentMeanNorm = recentMean / histMaxRef;

    const audioT = audio.currentTime || nowPerf / 1000;
    if (audioT < audioState.lastBeatAudioT) {
      // Track looped
      audioState.lastBeatAudioT = audioT - 0.5;
    }

    let beat = false;
    if (
      onsetN >= Math.max(0.24, recentMeanNorm * 1.42) &&
      audioT - audioState.lastBeatAudioT >= 0.28
    ) {
      beat = true;
      audioState.lastBeatAudioT = audioT;
      audioState.beatTimes.push(nowPerf / 1000);
      if (audioState.beatTimes.length > 16) audioState.beatTimes.shift();

      if (audioState.beatTimes.length >= 3) {
        const ibis = [];
        for (let i = 1; i < audioState.beatTimes.length; i++) {
          const dt = audioState.beatTimes[i] - audioState.beatTimes[i - 1];
          if (dt >= 0.3 && dt <= 1.25) ibis.push(dt);
        }
        if (ibis.length > 0) {
          ibis.sort((a, b) => a - b);
          const medianIbi = ibis[Math.floor(ibis.length / 2)];
          audioState.estimatedBpm = 60 / medianIbi;
        }
      }
      onBeatEvent(nowPerf, onsetN, heartbeatN >= DROP_THRESHOLD, false);
    }

    if (audioState.estimatedBpm >= 45) {
      state.nextBeatPerfMs = state.lastBeatPerfMs + 60000 / audioState.estimatedBpm;
    } else {
      state.nextBeatPerfMs = Infinity;
    }

    state.telemetry.t = audio.currentTime || 0;
    state.telemetry.duration = Number.isFinite(audio.duration) ? audio.duration : 0;
    state.telemetry.rms = rmsN;
    state.telemetry.heartbeat = heartbeatN;
    state.telemetry.sub_bass = subN;
    state.telemetry.bass = bassN;
    state.telemetry.mid = midN;
    state.telemetry.high = highN;
    state.telemetry.onset = onsetN;
    state.telemetry.bpm = audioState.estimatedBpm;
    state.telemetry.centroid_hz = centroidHz;
    state.telemetry.flatness = flatness;
    state.telemetry.pressure_pa = acousticPressurePa(rmsN);
    state.telemetry.section =
      heartbeatN >= DROP_THRESHOLD
        ? "drop"
        : heartbeatN < 0.22
        ? "breakdown"
        : "buildup";

    pushOscSample(heartbeatN, beat, heartbeatN >= DROP_THRESHOLD);
  }

  // ---------------------------------------------------------------------------
  // Mode 3: Live Python WebSocket Bridge (ws://127.0.0.1:8765)
  // ---------------------------------------------------------------------------
  function toggleBridgeMode() {
    if (state.mode === "bridge") {
      stopAllModes();
      resetTelemetryToStandby();
      setStatus("Disconnected from Live Python Bridge.", "info");
      return;
    }

    stopAllModes();
    state.mode = "bridge";
    state.telemetry.trackName = "LIVE BRIDGE STREAM";
    state.telemetry.section = "live";
    state.telemetry.duration = 0;
    dom.btnBridge.classList.add("active");
    dom.btnBridgeText.textContent = "Connecting Bridge...";
    setStatus(`Connecting to ${WS_URL}...`, "info");

    try {
      const ws = new WebSocket(WS_URL);
      state.ws = ws;

      ws.onopen = () => {
        if (state.ws !== ws) return;
        state.wsConnected = true;
        dom.btnBridgeText.textContent = "Disconnect Bridge";
        setStatus(`Live Bridge connected (${WS_URL})`, "live");
      };

      ws.onmessage = (evt) => {
        if (state.ws !== ws) return;
        try {
          const frame = JSON.parse(evt.data);
          const nowPerf = performance.now();
          const hb = clamp(Number(frame.heartbeat) || 0, 0, 1);

          state.telemetry.t = Number(frame.t) || 0;
          state.telemetry.rms = clamp(Number(frame.rms) || 0, 0, 1);
          state.telemetry.heartbeat = hb;
          state.telemetry.sub_bass = clamp(Number(frame.sub_bass) || 0, 0, 1);
          state.telemetry.bass = clamp(Number(frame.bass) || 0, 0, 1);
          state.telemetry.mid = clamp(Number(frame.mid) || 0, 0, 1);
          state.telemetry.high = clamp(Number(frame.high) || 0, 0, 1);
          state.telemetry.onset = clamp(Number(frame.onset) || 0, 0, 1);
          state.telemetry.bpm = Number(frame.bpm) || 0;
          if (typeof frame.centroid_hz === "number") state.telemetry.centroid_hz = frame.centroid_hz;
          if (typeof frame.flatness === "number") state.telemetry.flatness = frame.flatness;
          if (typeof frame.pressure_pa === "number") state.telemetry.pressure_pa = frame.pressure_pa;
          if (typeof frame.temp_k === "number") state.telemetry.temp_k = frame.temp_k;
          if (typeof frame.reaction_rate === "number") state.telemetry.reaction_rate = frame.reaction_rate;
          if (typeof frame.adrenaline === "number") state.telemetry.adrenaline = frame.adrenaline;
          if (typeof frame.serotonin === "number") state.telemetry.serotonin = frame.serotonin;
          if (typeof frame.chladni_n === "number") state.telemetry.chladni_n = frame.chladni_n;
          if (typeof frame.chladni_m === "number") state.telemetry.chladni_m = frame.chladni_m;
          state.telemetry.section = hb >= DROP_THRESHOLD ? "drop" : "live";

          const isBeat = Boolean(frame.beat);
          if (isBeat) {
            onBeatEvent(nowPerf, state.telemetry.onset || hb, hb >= DROP_THRESHOLD, false);
          }
          if (state.telemetry.bpm >= 45) {
            state.nextBeatPerfMs = state.lastBeatPerfMs + 60000 / state.telemetry.bpm;
          }
          pushOscSample(hb, isBeat, hb >= DROP_THRESHOLD);
        } catch (_parseErr) {
          // Ignore malformed frame cleanly
        }
      };

      ws.onerror = () => {
        if (state.ws !== ws) return;
        setStatus(
          `Could not reach ${WS_URL}. Start 'python -m engine_py.realtime_bridge <audio>' first.`,
          "warn"
        );
      };

      ws.onclose = () => {
        if (state.ws !== ws) return;
        const wasConnected = state.wsConnected;
        stopAllModes();
        resetTelemetryToStandby();
        setStatus(
          wasConnected
            ? "Live Bridge connection closed."
            : `Bridge unreachable at ${WS_URL}. Start realtime_bridge.py or drop an audio file.`,
          "warn"
        );
      };
    } catch (_err) {
      stopAllModes();
      setStatus(`Failed to open WebSocket to ${WS_URL}.`, "warn");
    }
  }

  function resetTelemetryToStandby() {
    state.telemetry = {
      t: 0,
      duration: 0,
      rms: 0,
      heartbeat: 0,
      sub_bass: 0,
      bass: 0,
      mid: 0,
      high: 0,
      onset: 0,
      bpm: 0,
      centroid_hz: 0,
      flatness: 0,
      pressure_pa: 0,
      temp_k: AMBIENT_TEMP_K,
      phase: "CONDENSED",
      reaction_rate: 0,
      adrenaline: 0,
      serotonin: 0.35,
      chladni_n: 2,
      chladni_m: 3,
      section: "standby",
      trackName: "STANDBY",
    };
    resetBioPhysics();
  }

  function pushOscSample(hb, isBeat, isDrop) {
    state.oscHistory.push({ hb, isBeat, isDrop });
    if (state.oscHistory.length > 180) {
      state.oscHistory.shift();
    }
  }

  // ---------------------------------------------------------------------------
  // PULSE ARENA Mini-Game State & Mechanics
  // ---------------------------------------------------------------------------
  const game = {
    width: 800,
    height: 600,
    score: 0,
    combo: 1,
    maxCombo: 1,
    streak: 0,
    syncHits: 0,
    totalDashes: 0,
    hp: 100,
    maxHp: 100,
    isGameOver: false,

    controlMode: "keyboard", // "keyboard" | "mouse"
    keys: new Set(),
    mouse: { x: 0, y: 0, inside: false },

    player: {
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      radius: 11,
      dashCooldownUntil: 0,
      parryActiveUntil: 0,
      invulnUntil: 0,
      trail: [],
      initialized: false,
    },

    shake: 0,
    hitFlash: 0,
    shockwaves: [],
    orbs: [],
    shards: [],
    particles: [],
    popups: [],
  };

  function resetGameRun() {
    game.score = 0;
    game.combo = 1;
    game.maxCombo = 1;
    game.streak = 0;
    game.syncHits = 0;
    game.totalDashes = 0;
    game.hp = game.maxHp;
    game.isGameOver = false;

    game.player.x = game.width * 0.5 + Math.min(game.width, game.height) * 0.28;
    game.player.y = game.height * 0.5;
    game.player.vx = 0;
    game.player.vy = 0;
    game.player.trail = [];
    game.player.parryActiveUntil = 0;
    game.player.invulnUntil = 0;
    game.player.initialized = true;

    game.orbs = [];
    game.shards = [];
    game.particles = [];
    game.popups = [];
    game.shockwaves = [];
    game.shake = 0;
    game.hitFlash = 0;

    dom.gameOverOverlay.classList.add("hidden");
    updateHudDom();
  }

  function spawnParticles(x, y, color, count = 12, speed = 220) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.5;
      const spd = speed * (0.35 + Math.random() * 0.85);
      game.particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.45 + Math.random() * 0.25,
        maxLife: 0.7,
        size: 2 + Math.random() * 2.5,
        color,
      });
    }
  }

  function addPopup(x, y, text, color) {
    game.popups.push({
      x,
      y,
      text,
      color,
      life: 0.85,
      maxLife: 0.85,
    });
  }

  function onBeatEvent(nowPerf, strength, isDrop, playSynth) {
    state.lastBeatPerfMs = nowPerf;
    state.lastBeatId++;
    state.beatPulseFlash = 1.0;
    bioPhysics.beatPending = true;
    bioPhysics.beatStrengthPending = strength;

    if (playSynth) {
      playSubBassThump(strength, isDrop);
    }

    const cx = game.width * 0.5;
    const cy = game.height * 0.5;
    const minDim = Math.min(game.width, game.height);
    const coreR = minDim * 0.115 * (1 + state.telemetry.heartbeat * 0.65);

    const dropActive = isDrop || state.telemetry.heartbeat >= DROP_THRESHOLD;
    if (dropActive) {
      state.dropSurgeFlash = 1.0;
    }

    // Shockwave rings
    game.shockwaves.push({
      x: cx,
      y: cy,
      r: coreR,
      maxR: Math.max(game.width, game.height) * 0.65,
      speed: dropActive ? 430 : 310,
      alpha: dropActive ? 0.95 : 0.7,
      color: dropActive ? COLORS.crimson : COLORS.gold,
      lineWidth: dropActive ? 4 : 2.2,
    });

    if (dropActive) {
      game.shockwaves.push({
        x: cx,
        y: cy,
        r: coreR * 0.88,
        maxR: Math.max(game.width, game.height) * 0.56,
        speed: 350,
        alpha: 0.75,
        color: COLORS.cyan,
        lineWidth: 2,
      });
    }

    // Proportional Canvas Screen Shake
    const shakeBoost = dropActive
      ? 11 + state.telemetry.heartbeat * 10
      : 4 + strength * 6;
    game.shake = Math.min(22, Math.max(game.shake, shakeBoost));

    if (game.isGameOver) return;

    // Spawn Cyan Energy Orb on beats
    if (game.orbs.length < 14) {
      const ang = Math.random() * Math.PI * 2;
      const dist = minDim * (0.23 + Math.random() * 0.19);
      game.orbs.push({
        x: clamp(cx + Math.cos(ang) * dist, 30, game.width - 30),
        y: clamp(cy + Math.sin(ang) * dist, 30, game.height - 30),
        vx: (Math.random() - 0.5) * 24,
        vy: (Math.random() - 0.5) * 24,
        r: 8,
        life: 10.0,
        pulse: Math.random() * Math.PI * 2,
      });
    }

    // Spawn Red Hazard Shards during drops or strong beats
    if (dropActive || strength >= 0.56) {
      const shardCount = dropActive ? 2 + (state.telemetry.heartbeat >= 0.85 ? 1 : 0) : 1;
      for (let i = 0; i < shardCount; i++) {
        if (game.shards.length >= 26) break;
        const fromCore = i % 2 === 0;
        if (fromCore) {
          // Aim slightly around player angle or random radial burst
          const baseAng =
            i === 0
              ? Math.atan2(game.player.y - cy, game.player.x - cx) +
                (Math.random() - 0.5) * 0.45
              : Math.random() * Math.PI * 2;
          const speed = (dropActive ? 195 : 150) + strength * 65;
          game.shards.push({
            x: cx + Math.cos(baseAng) * (coreR + 6),
            y: cy + Math.sin(baseAng) * (coreR + 6),
            vx: Math.cos(baseAng) * speed,
            vy: Math.sin(baseAng) * speed,
            r: 10,
            age: 0,
            telegraph: 0.16,
            life: 6.5,
          });
        } else {
          // Spawn from arena edge toward interior
          const edgeAng = Math.random() * Math.PI * 2;
          const sx = cx + Math.cos(edgeAng) * (minDim * 0.56);
          const sy = cy + Math.sin(edgeAng) * (minDim * 0.56);
          const aimAng = Math.atan2(game.player.y - sy, game.player.x - sx) + (Math.random() - 0.5) * 0.3;
          const speed = 165 + strength * 60;
          game.shards.push({
            x: clamp(sx, 14, game.width - 14),
            y: clamp(sy, 14, game.height - 14),
            vx: Math.cos(aimAng) * speed,
            vy: Math.sin(aimAng) * speed,
            r: 10,
            age: 0,
            telegraph: 0.25,
            life: 6.5,
          });
        }
      }
    }
  }

  function isWithinBeatSyncWindow(nowPerf) {
    const sinceLast = nowPerf - state.lastBeatPerfMs;
    const untilNext = state.nextBeatPerfMs - nowPerf;
    if (sinceLast <= BEAT_SYNC_WINDOW_MS && state.lastParriedBeatId !== state.lastBeatId) {
      return { synced: true, beatId: state.lastBeatId, deltaMs: sinceLast };
    }
    if (untilNext >= 0 && untilNext <= BEAT_SYNC_WINDOW_MS) {
      return { synced: true, beatId: state.lastBeatId + 1, deltaMs: untilNext };
    }
    return { synced: false, beatId: -1, deltaMs: Math.min(sinceLast, Math.abs(untilNext)) };
  }

  function triggerBeatDash() {
    if (game.isGameOver) return;
    const nowPerf = performance.now();
    if (nowPerf < game.player.dashCooldownUntil) return;

    const p = game.player;
    const cx = game.width * 0.5;
    const cy = game.height * 0.5;

    // Determine dash direction
    let dx = 0;
    let dy = 0;
    if (game.keys.has("KeyW") || game.keys.has("ArrowUp")) dy -= 1;
    if (game.keys.has("KeyS") || game.keys.has("ArrowDown")) dy += 1;
    if (game.keys.has("KeyA") || game.keys.has("ArrowLeft")) dx -= 1;
    if (game.keys.has("KeyD") || game.keys.has("ArrowRight")) dx += 1;

    if (dx === 0 && dy === 0) {
      if (game.mouse.inside) {
        dx = game.mouse.x - p.x;
        dy = game.mouse.y - p.y;
      } else {
        // Tangent orbit dash
        dx = -(p.y - cy);
        dy = p.x - cx;
      }
    }
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;

    const syncCheck = isWithinBeatSyncWindow(nowPerf);
    game.totalDashes++;

    if (syncCheck.synced && state.mode !== "idle") {
      state.lastParriedBeatId = syncCheck.beatId;
      game.syncHits++;
      game.streak++;
      game.combo = Math.min(8, 1 + game.streak);
      game.maxCombo = Math.max(game.maxCombo, game.combo);

      p.vx = dx * 640;
      p.vy = dy * 640;
      p.parryActiveUntil = nowPerf + 240;
      p.invulnUntil = Math.max(p.invulnUntil, nowPerf + 260);
      p.dashCooldownUntil = nowPerf + (bioPhysics.reactionRate >= 0.45 ? 140 : 180);

      // Exothermic parry spike heats the arena plasma
      bioPhysics.parryHeatK = Math.min(260, bioPhysics.parryHeatK + 42);

      // Parry ring shockwave
      const parryMaxR = 135 + bioPhysics.reactionRate * 50;
      game.shockwaves.push({
        x: p.x,
        y: p.y,
        r: p.radius,
        maxR: parryMaxR,
        speed: 540,
        alpha: 0.95,
        color: COLORS.gold,
        lineWidth: 3,
      });

      // Clear nearby enemy shards (Arrhenius overdrive expands parry radius)
      const parryRadius = 130 + bioPhysics.reactionRate * 45;
      let cleared = 0;
      for (let i = game.shards.length - 1; i >= 0; i--) {
        const s = game.shards[i];
        if (Math.hypot(s.x - p.x, s.y - p.y) <= parryRadius) {
          spawnParticles(s.x, s.y, COLORS.gold, 10, 240);
          game.shards.splice(i, 1);
          cleared++;
        }
      }

      if (cleared > 0) {
        const bonus = cleared * 150 * game.combo;
        game.score += bonus;
        addPopup(p.x, p.y - 26, `PARRY +${bonus}`, COLORS.cyan);
      }

      spawnParticles(p.x, p.y, COLORS.gold, 14, 210);
      addPopup(p.x, p.y - 12, `PERFECT SYNC x${game.combo}`, COLORS.gold);
    } else {
      // Tactical dash (off-beat if audio active)
      p.vx = dx * 470;
      p.vy = dy * 470;
      p.dashCooldownUntil = nowPerf + 320;
      if (state.mode !== "idle") {
        game.streak = 0;
        game.combo = 1;
        addPopup(p.x, p.y - 12, "OFF BEAT", COLORS.muted);
      } else {
        spawnParticles(p.x, p.y, COLORS.cyan, 8, 160);
      }
    }

    updateHudDom();
  }

  function stepBioPhysics(dt) {
    const tel = state.telemetry;
    const hb = clamp(tel.heartbeat || 0, 0, 1);
    const rms = clamp(tel.rms || 0, 0, 1);
    const sub = clamp(tel.sub_bass || 0, 0, 1);
    const isBeat = bioPhysics.beatPending;

    // 1. Damped Driven Harmonic Oscillator: m*x'' + c*x' + k*x = F_acoustic(t)
    const driveForce = hb * 210.0 + (isBeat ? 95.0 : 0.0);
    const accel =
      (driveForce - DAMPING_C * bioPhysics.springVel - SPRING_K * bioPhysics.springDisp) /
      SPRING_MASS;
    bioPhysics.springVel += accel * dt;
    bioPhysics.springDisp = clamp(bioPhysics.springDisp + bioPhysics.springVel * dt, -0.5, 1.5);

    // 2. Thermodynamics & Arrhenius Chemistry (prefer upstream v1.1 values if streamed, else integrate)
    bioPhysics.parryHeatK = Math.max(0, bioPhysics.parryHeatK - dt * 28.0);
    if (typeof tel.temp_k === "number" && tel.temp_k > 0 && (state.mode === "beatmap" || state.mode === "bridge")) {
      bioPhysics.tempK = clamp(tel.temp_k + bioPhysics.parryHeatK, AMBIENT_TEMP_K, 1450.0);
    } else {
      let dHeat = HEATING_GAIN * (0.65 * hb * hb + 0.35 * rms * rms);
      if (isBeat) dHeat += 180.0 * hb;
      const dCool = COOLING_COEFF * (bioPhysics.tempK - AMBIENT_TEMP_K);
      bioPhysics.tempK = clamp(bioPhysics.tempK + (dHeat - dCool) * dt + bioPhysics.parryHeatK * dt * 0.8, AMBIENT_TEMP_K, 1450.0);
    }

    bioPhysics.phase = classifyMatterPhase(bioPhysics.tempK);
    bioPhysics.reactionRate =
      typeof tel.reaction_rate === "number" && (state.mode === "beatmap" || state.mode === "bridge") && bioPhysics.parryHeatK < 5
        ? clamp(tel.reaction_rate, 0, 1)
        : arrheniusRateNormalized(bioPhysics.tempK);

    // 3. Neurochemistry (Adrenaline & Serotonin)
    if (typeof tel.adrenaline === "number" && (state.mode === "beatmap" || state.mode === "bridge")) {
      bioPhysics.adrenaline = clamp(tel.adrenaline, 0, 1);
    } else {
      const targetAdr = Math.min(1.0, 0.75 * hb + (isBeat ? 0.25 : 0.0));
      const rateAdr = targetAdr > bioPhysics.adrenaline ? 3.8 : 0.65;
      bioPhysics.adrenaline = clamp(bioPhysics.adrenaline + (targetAdr - bioPhysics.adrenaline) * Math.min(1, rateAdr * dt), 0, 1);
    }

    if (typeof tel.serotonin === "number" && (state.mode === "beatmap" || state.mode === "bridge")) {
      bioPhysics.serotonin = clamp(tel.serotonin, 0, 1);
    } else {
      const tonalPurity = 1.0 - clamp(tel.flatness || 0, 0, 1);
      const calmFactor = Math.max(0, 1.0 - hb * 1.8) * (0.4 + 0.6 * tonalPurity);
      bioPhysics.serotonin = clamp(bioPhysics.serotonin + (calmFactor - bioPhysics.serotonin) * Math.min(1, 0.9 * dt), 0, 1);
    }

    // 4. Acoustic Pressure, Centroid & Chladni Mode Numbers
    bioPhysics.centroidHz = typeof tel.centroid_hz === "number" && tel.centroid_hz > 0
      ? tel.centroid_hz
      : 160 + (tel.mid || 0) * 1400 + (tel.high || 0) * 2800;
    bioPhysics.pressurePa = typeof tel.pressure_pa === "number" && tel.pressure_pa > 0
      ? tel.pressure_pa
      : state.mode === "idle" ? 0 : acousticPressurePa(rms);

    const [cn, cm] = cymaticModes(bioPhysics.centroidHz, sub);
    bioPhysics.chladniN = tel.chladni_n || cn;
    bioPhysics.chladniM = tel.chladni_m || cm;

    bioPhysics.beatPending = false;
    bioPhysics.beatStrengthPending = 0;
  }

  function stepGame(dt, nowPerf) {
    stepBioPhysics(dt);

    const w = game.width;
    const h = game.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const coreScale = clamp(1.0 + state.telemetry.heartbeat * 0.45 + bioPhysics.springDisp * 0.28, 0.85, 1.95);
    const coreR = minDim * 0.115 * coreScale;

    if (!game.player.initialized) {
      resetGameRun();
    }

    // Decay visual flashes & shake
    state.beatPulseFlash = Math.max(0, state.beatPulseFlash - dt * 4.5);
    state.dropSurgeFlash = Math.max(0, state.dropSurgeFlash - dt * 2.4);
    game.shake = Math.max(0, game.shake - dt * 36);
    game.hitFlash = Math.max(0, game.hitFlash - dt * 3.5);

    // Serotonin parasympathetic shield regen during calm breakdowns / low heartbeat
    if (
      !game.isGameOver &&
      state.mode !== "idle" &&
      (state.telemetry.section === "breakdown" || state.telemetry.heartbeat < 0.25) &&
      game.hp < game.maxHp
    ) {
      game.hp = Math.min(game.maxHp, game.hp + dt * (2.0 + 3.0 * bioPhysics.serotonin));
    }

    // Update shockwaves & apply cylindrical 1/sqrt(r) wavefront radiation impulse
    for (let i = game.shockwaves.length - 1; i >= 0; i--) {
      const sw = game.shockwaves[i];
      const prevR = sw.r;
      sw.r += sw.speed * dt;
      sw.alpha = clamp(1 - sw.r / sw.maxR, 0, 1);

      if (sw.x === cx && sw.y === cy) {
        const waveAmp = 55.0 / Math.sqrt(Math.max(30, sw.r));
        for (let k = 0; k < game.particles.length; k++) {
          const pt = game.particles[k];
          const pd = Math.hypot(pt.x - cx, pt.y - cy);
          if (pd >= prevR && pd <= sw.r && pd > 1) {
            pt.vx += ((pt.x - cx) / pd) * waveAmp * 26;
            pt.vy += ((pt.y - cy) / pd) * waveAmp * 26;
          }
        }
      }

      if (sw.r >= sw.maxR) {
        game.shockwaves.splice(i, 1);
      }
    }

    // Update particles
    for (let i = game.particles.length - 1; i >= 0; i--) {
      const pt = game.particles[i];
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 0.94;
      pt.vy *= 0.94;
      pt.life -= dt;
      if (pt.life <= 0) game.particles.splice(i, 1);
    }

    // Update popups
    for (let i = game.popups.length - 1; i >= 0; i--) {
      const pop = game.popups[i];
      pop.y -= 36 * dt;
      pop.life -= dt;
      if (pop.life <= 0) game.popups.splice(i, 1);
    }

    if (game.isGameOver) return;

    // Player movement
    const p = game.player;
    if (game.controlMode === "mouse" && game.mouse.inside) {
      const dx = game.mouse.x - p.x;
      const dy = game.mouse.y - p.y;
      p.vx = lerp(p.vx, dx * 9.5, Math.min(1, dt * 14));
      p.vy = lerp(p.vy, dy * 9.5, Math.min(1, dt * 14));
    } else {
      let ax = 0;
      let ay = 0;
      if (game.keys.has("KeyW") || game.keys.has("ArrowUp")) ay -= 1;
      if (game.keys.has("KeyS") || game.keys.has("ArrowDown")) ay += 1;
      if (game.keys.has("KeyA") || game.keys.has("ArrowLeft")) ax -= 1;
      if (game.keys.has("KeyD") || game.keys.has("ArrowRight")) ax += 1;

      if (ax !== 0 || ay !== 0) {
        const len = Math.hypot(ax, ay);
        const accel = 1650 * (1 + bioPhysics.adrenaline * 0.35);
        p.vx += (ax / len) * accel * dt;
        p.vy += (ay / len) * accel * dt;
      }
      const damp = Math.pow(0.0015, dt);
      p.vx *= damp;
      p.vy *= damp;
    }

    p.x += p.vx * dt;
    p.y += p.vy * dt;

    // Clamp to arena bounds
    const margin = p.radius + 8;
    p.x = clamp(p.x, margin, w - margin);
    p.y = clamp(p.y, margin, h - margin);

    // Keep outside expanding Heart Core
    const distFromCore = Math.hypot(p.x - cx, p.y - cy);
    const minCoreDist = coreR + p.radius + 4;
    if (distFromCore < minCoreDist) {
      const ang = distFromCore > 0.01 ? Math.atan2(p.y - cy, p.x - cx) : 0;
      p.x = cx + Math.cos(ang) * minCoreDist;
      p.y = cy + Math.sin(ang) * minCoreDist;
    }

    p.trail.push({ x: p.x, y: p.y });
    if (p.trail.length > 14) p.trail.shift();

    // Update & collect Cyan Energy Orbs
    for (let i = game.orbs.length - 1; i >= 0; i--) {
      const orb = game.orbs[i];
      orb.x += orb.vx * dt;
      orb.y += orb.vy * dt;
      orb.life -= dt;
      orb.pulse += dt * 5;

      // Gentle bounce off edges
      if (orb.x < 24 || orb.x > w - 24) orb.vx *= -1;
      if (orb.y < 24 || orb.y > h - 24) orb.vy *= -1;

      const d = Math.hypot(orb.x - p.x, orb.y - p.y);
      const magnetRadius = 62 + bioPhysics.reactionRate * 95;
      if (d < magnetRadius && d > 1) {
        // Inverse-square magnetic pull boosted by Arrhenius reaction rate
        const pull = (220 + bioPhysics.reactionRate * 380) * clamp(60 / Math.max(25, d), 0.35, 2.2);
        orb.x += ((p.x - orb.x) / d) * pull * dt;
        orb.y += ((p.y - orb.y) / d) * pull * dt;
      }

      if (d <= p.radius + orb.r + 4) {
        const pts = 100 * game.combo;
        game.score += pts;
        spawnParticles(orb.x, orb.y, COLORS.cyan, 10, 180);
        addPopup(orb.x, orb.y - 10, `+${pts}`, COLORS.cyan);
        game.orbs.splice(i, 1);
      } else if (orb.life <= 0) {
        game.orbs.splice(i, 1);
      }
    }

    // Update & collide Red Hazard Shards
    const isParrying = nowPerf < p.parryActiveUntil;
    const isInvuln = nowPerf < p.invulnUntil;

    for (let i = game.shards.length - 1; i >= 0; i--) {
      const s = game.shards[i];
      s.age += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.life -= dt;

      if (s.x < -30 || s.x > w + 30 || s.y < -30 || s.y > h + 30 || s.life <= 0) {
        game.shards.splice(i, 1);
        continue;
      }

      if (s.age < s.telegraph) continue;

      const d = Math.hypot(s.x - p.x, s.y - p.y);
      if (isParrying && d <= 125) {
        const pts = 150 * game.combo;
        game.score += pts;
        spawnParticles(s.x, s.y, COLORS.gold, 10, 230);
        addPopup(s.x, s.y - 8, `PARRY +${pts}`, COLORS.gold);
        game.shards.splice(i, 1);
        continue;
      }

      if (!isInvuln && d <= p.radius + s.r - 2) {
        game.hp = Math.max(0, game.hp - 20);
        game.streak = 0;
        game.combo = 1;
        game.hitFlash = 1.0;
        game.shake = Math.max(game.shake, 14);
        p.invulnUntil = nowPerf + 850;
        spawnParticles(p.x, p.y, COLORS.crimson, 16, 250);
        addPopup(p.x, p.y - 14, "-20 SHIELD", COLORS.crimson);
        game.shards.splice(i, 1);

        if (game.hp <= 0) {
          triggerGameOver();
          break;
        }
      }
    }
  }

  function triggerGameOver() {
    game.isGameOver = true;
    const acc =
      game.totalDashes > 0
        ? Math.round((game.syncHits / game.totalDashes) * 100)
        : 100;
    dom.finalScore.textContent = String(game.score);
    dom.finalCombo.textContent = `x${game.maxCombo}`;
    dom.finalAccuracy.textContent = `${acc}%`;
    dom.gameOverOverlay.classList.remove("hidden");
  }

  // ---------------------------------------------------------------------------
  // Rendering: Arena Canvas & Oscilloscope Canvas
  // ---------------------------------------------------------------------------
  function resizeCanvases() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    const rect = dom.canvasContainer.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      game.width = rect.width;
      game.height = rect.height;
      dom.arenaCanvas.width = Math.floor(rect.width * dpr);
      dom.arenaCanvas.height = Math.floor(rect.height * dpr);
      arenaCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    const oscRect = dom.oscCanvas.parentElement.getBoundingClientRect();
    if (oscRect.width > 0 && oscRect.height > 0) {
      dom.oscCanvas.width = Math.floor(oscRect.width * dpr);
      dom.oscCanvas.height = Math.floor(oscRect.height * dpr);
      oscCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  function renderArena(nowPerf) {
    const ctx = arenaCtx;
    const w = game.width;
    const h = game.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const minDim = Math.min(w, h);
    const hb = state.telemetry.heartbeat;
    const sub = state.telemetry.sub_bass;
    const isDrop = hb >= DROP_THRESHOLD || state.telemetry.section === "drop";

    ctx.save();
    ctx.clearRect(0, 0, w, h);

    // Apply proportional screen shake
    if (game.shake > 0.2) {
      const sx = (Math.random() - 0.5) * game.shake;
      const sy = (Math.random() - 0.5) * game.shake;
      ctx.translate(sx, sy);
    }

    // 2D Chladni Standing-Wave Cymatics Background
    const palette = getThermalPalette(bioPhysics.tempK, bioPhysics.reactionRate);
    updateChladniCanvas(
      bioPhysics.chladniN,
      bioPhysics.chladniM,
      Math.max(hb, sub),
      bioPhysics.reactionRate,
      palette
    );
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.globalAlpha = 0.65;
    ctx.drawImage(chladniState.canvas, 0, 0, w, h);
    ctx.restore();

    // Subtle cyber grid
    ctx.strokeStyle = isDrop
      ? "rgba(244, 63, 94, 0.08)"
      : "rgba(34, 211, 238, 0.055)";
    ctx.lineWidth = 1;
    const gridStep = 44;
    ctx.beginPath();
    for (let gx = cx % gridStep; gx < w; gx += gridStep) {
      ctx.moveTo(gx, 0);
      ctx.lineTo(gx, h);
    }
    for (let gy = cy % gridStep; gy < h; gy += gridStep) {
      ctx.moveTo(0, gy);
      ctx.lineTo(w, gy);
    }
    ctx.stroke();

    // Crimson Drop Surge vignette
    if (isDrop || state.dropSurgeFlash > 0.05) {
      const vigAlpha = Math.max(isDrop ? 0.24 : 0, state.dropSurgeFlash * 0.3);
      const grad = ctx.createRadialGradient(cx, cy, minDim * 0.18, cx, cy, Math.max(w, h) * 0.62);
      grad.addColorStop(0, "rgba(244, 63, 94, 0)");
      grad.addColorStop(1, `rgba(244, 63, 94, ${vigAlpha.toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }

    // Shockwave Rings
    for (let i = 0; i < game.shockwaves.length; i++) {
      const sw = game.shockwaves[i];
      ctx.save();
      ctx.globalAlpha = sw.alpha;
      ctx.strokeStyle = sw.color;
      ctx.lineWidth = sw.lineWidth;
      ctx.beginPath();
      ctx.arc(sw.x, sw.y, sw.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Central Beating Heart Core (Harmonic Spring-Damper + Wien Thermal Plasma Shift)
    const coreScale = clamp(1.0 + hb * 0.45 + bioPhysics.springDisp * 0.28, 0.85, 1.95);
    const coreR = minDim * 0.115 * coreScale;

    // Outer bloom halo
    const halo = ctx.createRadialGradient(cx, cy, coreR * 0.2, cx, cy, coreR * 2.1);
    halo.addColorStop(0, rgbStr(palette.haloRgb, isDrop ? 0.68 : 0.42));
    halo.addColorStop(0.55, "rgba(34, 211, 238, 0.14)");
    halo.addColorStop(1, "rgba(10, 12, 18, 0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR * 2.1, 0, Math.PI * 2);
    ctx.fill();

    // Rotating sub-bass cyber reticle ring
    const rot = nowPerf * 0.0009;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rot);
    ctx.strokeStyle = `rgba(34, 211, 238, ${0.35 + sub * 0.55})`;
    ctx.lineWidth = 2;
    ctx.setLineDash([12, 8]);
    ctx.beginPath();
    ctx.arc(0, 0, coreR * 1.24, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    // Heart Core sphere (blackbody shifted)
    const coreGrad = ctx.createRadialGradient(cx, cy, 2, cx, cy, coreR);
    coreGrad.addColorStop(0, rgbStr(palette.innerRgb, 1));
    coreGrad.addColorStop(0.45, rgbStr(palette.midRgb, 1));
    coreGrad.addColorStop(1, rgbStr(palette.outerRgb, 0.88));
    ctx.fillStyle = coreGrad;
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = state.beatPulseFlash > 0.2 ? COLORS.gold : "rgba(255, 228, 230, 0.7)";
    ctx.lineWidth = 2 + state.beatPulseFlash * 2;
    ctx.stroke();

    // Cyan Energy Orbs
    for (let i = 0; i < game.orbs.length; i++) {
      const orb = game.orbs[i];
      const glowR = orb.r + 5 + Math.sin(orb.pulse) * 2;
      ctx.fillStyle = "rgba(34, 211, 238, 0.25)";
      ctx.beginPath();
      ctx.arc(orb.x, orb.y, glowR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = COLORS.cyan;
      ctx.beginPath();
      ctx.arc(orb.x, orb.y, orb.r, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#ecfeff";
      ctx.beginPath();
      ctx.arc(orb.x, orb.y, orb.r * 0.42, 0, Math.PI * 2);
      ctx.fill();
    }

    // Red Hazard Shards
    for (let i = 0; i < game.shards.length; i++) {
      const s = game.shards[i];
      const ang = Math.atan2(s.vy, s.vx);
      const telegraphing = s.age < s.telegraph;

      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(ang);
      ctx.globalAlpha = telegraphing ? 0.45 : 1;

      ctx.fillStyle = COLORS.crimson;
      ctx.shadowColor = COLORS.crimson;
      ctx.shadowBlur = telegraphing ? 4 : 12;
      ctx.beginPath();
      ctx.moveTo(s.r * 1.35, 0);
      ctx.lineTo(-s.r * 0.85, s.r * 0.78);
      ctx.lineTo(-s.r * 0.4, 0);
      ctx.lineTo(-s.r * 0.85, -s.r * 0.78);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = "#ffe4e6";
      ctx.beginPath();
      ctx.arc(0, 0, 2.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Player Neon Orb & Trail
    const p = game.player;
    const syncWindow = isWithinBeatSyncWindow(nowPerf);
    const isParrying = nowPerf < p.parryActiveUntil;
    const isInvuln = nowPerf < p.invulnUntil;

    if (p.trail.length > 1) {
      for (let i = 1; i < p.trail.length; i++) {
        const t0 = p.trail[i - 1];
        const t1 = p.trail[i];
        const frac = i / p.trail.length;
        ctx.strokeStyle = isParrying
          ? `rgba(250, 204, 21, ${frac * 0.7})`
          : `rgba(34, 211, 238, ${frac * 0.48})`;
        ctx.lineWidth = p.radius * frac * 1.1;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(t0.x, t0.y);
        ctx.lineTo(t1.x, t1.y);
        ctx.stroke();
      }
    }

    // Beat Sync visual cue ring around player when <= 140ms window is active
    if (syncWindow.synced && state.mode !== "idle") {
      ctx.strokeStyle = COLORS.gold;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius + 9, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Active Parry dome
    if (isParrying) {
      ctx.fillStyle = "rgba(250, 204, 21, 0.12)";
      ctx.strokeStyle = COLORS.gold;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 44, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Player body
    ctx.save();
    if (isInvuln && !isParrying && Math.floor(nowPerf / 60) % 2 === 0) {
      ctx.globalAlpha = 0.45;
    }
    ctx.shadowColor = isParrying ? COLORS.gold : COLORS.cyan;
    ctx.shadowBlur = 16;
    ctx.fillStyle = isParrying ? COLORS.gold : COLORS.cyan;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.radius * 0.45, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Particles
    for (let i = 0; i < game.particles.length; i++) {
      const pt = game.particles[i];
      ctx.save();
      ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Floating Popups
    ctx.font = "700 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    ctx.textAlign = "center";
    for (let i = 0; i < game.popups.length; i++) {
      const pop = game.popups[i];
      ctx.save();
      ctx.globalAlpha = clamp(pop.life / pop.maxLife, 0, 1);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, pop.x, pop.y);
      ctx.restore();
    }

    // Damage hit flash
    if (game.hitFlash > 0.02) {
      ctx.fillStyle = `rgba(244, 63, 94, ${(game.hitFlash * 0.28).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }

    // Idle standby prompt inside canvas
    if (state.mode === "idle") {
      ctx.fillStyle = "rgba(226, 232, 240, 0.72)";
      ctx.font = "600 13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
      ctx.textAlign = "center";
      ctx.fillText(
        "SELECT A MODE OR DROP AN AUDIO FILE TO IGNITE PULSE ARENA",
        cx,
        h - 24
      );
    }

    ctx.restore();
  }

  function renderOscilloscope() {
    const ctx = oscCtx;
    const rect = dom.oscCanvas.parentElement.getBoundingClientRect();
    const w = rect.width;
    const h = rect.height;
    if (w <= 0 || h <= 0) return;

    ctx.clearRect(0, 0, w, h);

    // Subtle horizontal grid
    ctx.strokeStyle = "rgba(148, 163, 184, 0.1)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.5);
    ctx.lineTo(w, h * 0.5);
    ctx.stroke();

    // 70% Drop Surge threshold line
    const dropY = h * (1 - DROP_THRESHOLD);
    ctx.save();
    ctx.strokeStyle = "rgba(244, 63, 94, 0.45)";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, dropY);
    ctx.lineTo(w, dropY);
    ctx.stroke();
    ctx.restore();

    const hist = state.oscHistory;
    if (hist.length < 2) return;

    const stepX = w / 179;
    const startIdx = Math.max(0, 180 - hist.length);

    // Gold vertical beat markers
    for (let i = 0; i < hist.length; i++) {
      if (hist[i].isBeat) {
        const x = (startIdx + i) * stepX;
        ctx.strokeStyle = hist[i].isDrop
          ? "rgba(244, 63, 94, 0.75)"
          : "rgba(250, 204, 21, 0.65)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(x, 4);
        ctx.lineTo(x, h - 4);
        ctx.stroke();
      }
    }

    // Heartbeat waveform
    ctx.beginPath();
    for (let i = 0; i < hist.length; i++) {
      const x = (startIdx + i) * stepX;
      const y = h - 6 - clamp(hist[i].hb, 0, 1) * (h - 14);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = COLORS.crimson;
    ctx.lineWidth = 2;
    ctx.stroke();

    // Subtle underfill
    const lastX = (startIdx + hist.length - 1) * stepX;
    const firstX = startIdx * stepX;
    ctx.lineTo(lastX, h);
    ctx.lineTo(firstX, h);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "rgba(244, 63, 94, 0.28)");
    grad.addColorStop(1, "rgba(244, 63, 94, 0)");
    ctx.fillStyle = grad;
    ctx.fill();
  }

  // ---------------------------------------------------------------------------
  // DOM Updates
  // ---------------------------------------------------------------------------
  function updateHudDom() {
    dom.hudScore.textContent = String(game.score).padStart(6, "0");
    dom.hudCombo.textContent = `x${game.combo}`;
    const acc =
      game.totalDashes > 0
        ? Math.round((game.syncHits / game.totalDashes) * 100)
        : 100;
    dom.hudAccuracy.textContent = `${acc}%`;
    const hpRounded = Math.round(game.hp);
    dom.hudHpText.textContent = `${hpRounded} / ${game.maxHp}`;
    dom.hudHpBar.style.width = `${clamp((game.hp / game.maxHp) * 100, 0, 100)}%`;
  }

  function updateTelemetryDom() {
    const tel = state.telemetry;
    dom.telTrackName.textContent = tel.trackName;
    dom.telBpm.textContent = tel.bpm > 0 ? tel.bpm.toFixed(2) : "--.--";
    dom.telHeartbeatPct.textContent = `${Math.round(tel.heartbeat * 100)}%`;
    dom.telRmsPct.textContent = `${Math.round(tel.rms * 100)}%`;
    dom.telTime.textContent = formatTime(tel.t);
    dom.telDuration.textContent =
      tel.duration > 0 ? `/ ${formatTime(tel.duration)}` : "/ LIVE";

    const setMeter = (barEl, valEl, val) => {
      const pct = Math.round(clamp(val, 0, 1) * 100);
      barEl.style.width = `${pct}%`;
      valEl.textContent = `${pct}%`;
    };

    setMeter(dom.meterSub, dom.valSub, tel.sub_bass);
    setMeter(dom.meterBass, dom.valBass, tel.bass);
    setMeter(dom.meterMid, dom.valMid, tel.mid);
    setMeter(dom.meterHigh, dom.valHigh, tel.high);
    setMeter(dom.meterHeartbeat, dom.valHeartbeat, tel.heartbeat);

    const sec = (tel.section || "standby").toLowerCase();
    dom.telSectionBadge.textContent = sec.toUpperCase();
    dom.telSectionBadge.className = `section-badge badge-${sec}`;

    // Physics & Chemistry Telemetry Card
    dom.phyTemp.textContent = `${Math.round(bioPhysics.tempK)} K`;
    dom.phyPressure.textContent = `${bioPhysics.pressurePa.toFixed(2)} Pa`;
    dom.phyCentroid.textContent = `${Math.round(bioPhysics.centroidHz)} Hz`;
    dom.phyChladni.textContent = `${bioPhysics.chladniN},${bioPhysics.chladniM}`;

    const phase = (bioPhysics.phase || "CONDENSED").toLowerCase();
    dom.phyPhaseBadge.textContent = bioPhysics.phase || "CONDENSED";
    dom.phyPhaseBadge.className = `phase-badge phase-${phase}`;

    setMeter(dom.meterArrhenius, dom.valArrhenius, bioPhysics.reactionRate);
    setMeter(dom.meterAdrenaline, dom.valAdrenaline, bioPhysics.adrenaline);
    setMeter(dom.meterSerotonin, dom.valSerotonin, bioPhysics.serotonin);
  }

  // ---------------------------------------------------------------------------
  // Main Loop
  // ---------------------------------------------------------------------------
  let lastFramePerf = performance.now();

  function tick(nowPerf) {
    const dt = Math.min(0.05, Math.max(0.001, (nowPerf - lastFramePerf) / 1000));
    lastFramePerf = nowPerf;

    if (state.mode === "beatmap") {
      updateBeatmapFrame(nowPerf);
    } else if (state.mode === "file") {
      updateAudioFileFrame(nowPerf);
    } else if (state.mode === "idle") {
      // Gentle ambient idle pulse
      const ambient = 0.08 + Math.sin(nowPerf * 0.0025) * 0.04;
      state.telemetry.heartbeat = ambient;
      pushOscSample(ambient, false, false);
    }

    stepGame(dt, nowPerf);
    renderArena(nowPerf);
    renderOscilloscope();
    updateTelemetryDom();
    updateHudDom();

    requestAnimationFrame(tick);
  }

  // ---------------------------------------------------------------------------
  // Event Listeners
  // ---------------------------------------------------------------------------
  dom.btnZakhelo.addEventListener("click", () => {
    toggleZakheloMode();
  });

  dom.btnBridge.addEventListener("click", () => {
    toggleBridgeMode();
  });

  dom.audioFileInput.addEventListener("change", (e) => {
    const file = e.target.files && e.target.files[0];
    if (file) {
      loadAudioFile(file);
    }
    e.target.value = "";
  });

  dom.btnControlMode.addEventListener("click", () => {
    if (game.controlMode === "keyboard") {
      game.controlMode = "mouse";
      dom.btnControlMode.textContent = "Input: Mouse Follow";
      dom.btnControlMode.classList.add("active");
    } else {
      game.controlMode = "keyboard";
      dom.btnControlMode.textContent = "Input: WASD / Arrows";
      dom.btnControlMode.classList.remove("active");
    }
  });

  dom.btnAudioMute.addEventListener("click", () => {
    audioState.synthMuted = !audioState.synthMuted;
    dom.btnAudioMute.textContent = audioState.synthMuted ? "Synth: OFF" : "Synth: ON";
    dom.btnAudioMute.classList.toggle("active", !audioState.synthMuted);
  });

  dom.btnResetGame.addEventListener("click", resetGameRun);
  dom.btnRestartRun.addEventListener("click", resetGameRun);

  // Keyboard Controls
  window.addEventListener("keydown", (e) => {
    if (
      ["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)
    ) {
      e.preventDefault();
    }
    game.keys.add(e.code);

    if (e.code === "Space" && !e.repeat) {
      triggerBeatDash();
    } else if (e.code === "KeyR" && !e.repeat) {
      resetGameRun();
    }
  });

  window.addEventListener("keyup", (e) => {
    game.keys.delete(e.code);
  });

  // Arena Mouse / Click Controls
  dom.arenaCanvas.addEventListener("mousemove", (e) => {
    const rect = dom.arenaCanvas.getBoundingClientRect();
    game.mouse.x = e.clientX - rect.left;
    game.mouse.y = e.clientY - rect.top;
    game.mouse.inside = true;
  });

  dom.arenaCanvas.addEventListener("mouseleave", () => {
    game.mouse.inside = false;
  });

  dom.arenaCanvas.addEventListener("mousedown", (e) => {
    if (e.button !== 0) return;
    if (state.mode === "file" && audioState.mediaEl && audioState.mediaEl.paused) {
      ensureAudioContext();
      audioState.mediaEl.play().catch(() => {});
    }
    triggerBeatDash();
  });

  // Page-wide Drag-and-Drop for Audio Files
  let dragDepth = 0;
  window.addEventListener("dragenter", (e) => {
    e.preventDefault();
    dragDepth++;
    dom.dragOverlay.classList.remove("hidden");
  });

  window.addEventListener("dragover", (e) => {
    e.preventDefault();
  });

  window.addEventListener("dragleave", (e) => {
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      dom.dragOverlay.classList.add("hidden");
    }
  });

  window.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    dom.dragOverlay.classList.add("hidden");
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) {
      loadAudioFile(file);
    }
  });

  window.addEventListener("resize", resizeCanvases);

  // ---------------------------------------------------------------------------
  // Bootstrap
  // ---------------------------------------------------------------------------
  resizeCanvases();
  resetGameRun();
  dom.btnAudioMute.classList.add("active");
  loadZakheloBeatmap(true);
  requestAnimationFrame(tick);
})();
