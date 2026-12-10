"""Physics, thermodynamics, neurochemistry, and cymatics simulation for Sonic Heartbeat."""

from __future__ import annotations

from dataclasses import dataclass, asdict
import math
from typing import Any

# Physical constants
AMBIENT_TEMP_K = 293.15
GAS_CONSTANT_R = 8.314462618
REF_PRESSURE_PA = 20e-6  # 20 uPa human hearing threshold (0 dB SPL)
ACTIVATION_ENERGY_J_MOL = 14500.0


@dataclass(slots=True)
class BioPhysicsState:
    """Real-time physical, thermodynamic, and neurochemical state derived from audio."""

    pressure_pa: float
    spl_db: float
    spring_disp: float
    spring_vel: float
    temp_k: float
    phase: str
    reaction_rate: float
    adrenaline: float
    serotonin: float
    chladni_n: int
    chladni_m: int

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        for key, val in d.items():
            if isinstance(val, float):
                d[key] = round(val, 4)
        return d


def classify_matter_phase(temp_k: float) -> str:
    """Map thermodynamic arena temperature (Kelvin) to matter/plasma phase."""
    if temp_k < 350.0:
        return "CONDENSED"
    if temp_k < 650.0:
        return "KINETIC"
    if temp_k < 1100.0:
        return "IONIZED"
    return "SUPERNOVA"


def arrhenius_rate_normalized(temp_k: float) -> float:
    """
    Compute normalized Arrhenius chemical reaction multiplier k = A * exp(-Ea / (R*T)),
    scaled relative to ambient 293.15 K into [0.0, 1.0].
    """
    t_safe = max(200.0, temp_k)
    k_raw = math.exp(-ACTIVATION_ENERGY_J_MOL / (GAS_CONSTANT_R * t_safe))
    k_amb = math.exp(-ACTIVATION_ENERGY_J_MOL / (GAS_CONSTANT_R * AMBIENT_TEMP_K))
    k_max = math.exp(-ACTIVATION_ENERGY_J_MOL / (GAS_CONSTANT_R * 1350.0))
    if k_max <= k_amb:
        return 0.0
    norm = (k_raw - k_amb) / (k_max - k_amb)
    return max(0.0, min(1.0, norm))


def acoustic_pressure_pa(rms_norm: float, rms_dbfs: float = -8.93) -> tuple[float, float]:
    """
    Convert normalized RMS energy into calibrated SPL (dB) and acoustic sound pressure (Pa),
    anchored at a realistic 94 dB SPL (1 Pa) club/monitoring reference when rms_norm = 1.0.
    """
    clamped = max(1e-5, min(1.0, rms_norm))
    spl_db = 94.0 + 20.0 * math.log10(clamped) + max(-12.0, min(6.0, rms_dbfs + 9.0))
    pressure_pa = REF_PRESSURE_PA * (10.0 ** (spl_db / 20.0))
    return float(pressure_pa), float(spl_db)


def cymatic_modes(centroid_hz: float, sub_bass: float) -> tuple[int, int]:
    """Map spectral centroid (Hz) and sub-bass energy to 2D Chladni standing-wave modes (n, m)."""
    n = 2 + int(max(0.0, min(1.0, sub_bass)) * 4.0)
    m_base = 3 + int(max(0.0, min(1.0, (centroid_hz - 120.0) / 2400.0)) * 6.0)
    m = m_base if m_base != n else m_base + 1
    return n, m


class BioPhysicsEngine:
    """
    Stateful physics + thermodynamics + neurochemistry integrator driven at audio frame rate.
    """

    def __init__(
        self,
        spring_k: float = 180.0,
        damping_c: float = 16.0,
        mass_m: float = 1.0,
        cooling_coeff: float = 0.28,
        heating_gain: float = 420.0,
    ) -> None:
        self.spring_k = spring_k
        self.damping_c = damping_c
        self.mass_m = mass_m
        self.cooling_coeff = cooling_coeff
        self.heating_gain = heating_gain

        self.spring_disp = 0.0
        self.spring_vel = 0.0
        self.temp_k = AMBIENT_TEMP_K
        self.adrenaline = 0.0
        self.serotonin = 0.35

    def step(
        self,
        dt: float,
        rms: float,
        heartbeat: float,
        sub_bass: float,
        centroid_hz: float,
        flatness: float,
        beat: bool,
    ) -> BioPhysicsState:
        """Advance damped oscillator, Newton cooling/heating, Arrhenius kinetics, and neurochemistry."""
        dt = max(1e-4, min(0.1, dt))

        # 1. Damped driven harmonic oscillator: m*x'' + c*x' + k*x = F_acoustic(t)
        drive_force = (heartbeat * 210.0) + (95.0 if beat else 0.0)
        accel = (drive_force - self.damping_c * self.spring_vel - self.spring_k * self.spring_disp) / self.mass_m
        self.spring_vel += accel * dt
        self.spring_disp = max(-0.5, min(1.5, self.spring_disp + self.spring_vel * dt))

        # 2. Thermodynamics: Joule/acoustic dissipation heating vs Newton's law of cooling
        d_heat = self.heating_gain * (0.65 * (heartbeat ** 2) + 0.35 * (rms ** 2))
        if beat:
            d_heat += 180.0 * heartbeat
        d_cool = self.cooling_coeff * (self.temp_k - AMBIENT_TEMP_K)
        self.temp_k = max(AMBIENT_TEMP_K, min(1450.0, self.temp_k + (d_heat - d_cool) * dt))

        phase = classify_matter_phase(self.temp_k)
        rxn_rate = arrhenius_rate_normalized(self.temp_k)

        # 3. Neurochemistry: sympathetic adrenaline surge vs parasympathetic serotonin recovery
        tonal_purity = 1.0 - max(0.0, min(1.0, flatness))
        target_adr = min(1.0, 0.75 * heartbeat + (0.25 if beat else 0.0))
        rate_adr = 3.8 if target_adr > self.adrenaline else 0.65
        self.adrenaline += (target_adr - self.adrenaline) * min(1.0, rate_adr * dt)

        # Serotonin rises during calm melodic breakdowns (low heartbeat, tonal clarity)
        calm_factor = max(0.0, 1.0 - heartbeat * 1.8) * (0.4 + 0.6 * tonal_purity)
        self.serotonin += (calm_factor - self.serotonin) * min(1.0, 0.9 * dt)
        self.serotonin = max(0.0, min(1.0, self.serotonin))

        pressure_pa, spl_db = acoustic_pressure_pa(rms)
        n_mode, m_mode = cymatic_modes(centroid_hz, sub_bass)

        return BioPhysicsState(
            pressure_pa=pressure_pa,
            spl_db=spl_db,
            spring_disp=self.spring_disp,
            spring_vel=self.spring_vel,
            temp_k=self.temp_k,
            phase=phase,
            reaction_rate=rxn_rate,
            adrenaline=self.adrenaline,
            serotonin=self.serotonin,
            chladni_n=n_mode,
            chladni_m=m_mode,
        )
