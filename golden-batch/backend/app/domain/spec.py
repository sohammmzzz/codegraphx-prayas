"""Product definition — the single source of truth for every variable in the system.

Product: Paracetamol (acetaminophen) 500 mg immediate-release tablets, 650 mg tablet weight.

Process (ISA-88 view):

    Stage 1  — Granulation train, run three times per batch (sub-lots A, B, C)
               Dispensing -> High-shear wet granulation -> Fluid-bed drying -> Milling
    Stage 2  — The three dried, milled sub-lots are combined under ONE batch number
               Final (lubrication) blending -> Rotary tablet compression -> QC release testing

The Quality-by-Design (ICH Q8) vocabulary is used throughout:

    CMA  critical material attributes  (raw-material quality parameters)
    CPP  critical process parameters   (the 10 tunable setpoints)
    IPC  in-process controls           (sub-lot granule tests, blend uniformity ...)
    CQA  critical quality attributes   (finished-batch QC release tests)
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Literal, Optional

PRODUCT = {
    "name": "Paracetamol 500 mg Tablets",
    "code": "PCM-500",
    "dosage_form": "Immediate-release uncoated tablet",
    "tablet_weight_mg": 650.0,
    "api_per_tablet_mg": 500.0,
    "line": "Oral Solids Line 2",
    "site": "Demo Plant",
    "sublot_dry_mass_kg": 150.0,
    "sublots_per_batch": 3,
    "press_stations": 55,
}

SUBLOT_IDS = ("A", "B", "C")

DesirabilityKind = Literal["target", "max", "min"]


@dataclass(frozen=True)
class Parameter:
    """A tunable critical process parameter (setpoint)."""

    key: str
    label: str
    unit: str
    stage: Literal["S1", "S2"]
    unit_op: str
    min: float
    max: float
    nominal: float  # current master-batch-record setpoint
    step: float
    decimals: int
    description: str

    @property
    def span(self) -> float:
        return self.max - self.min


@dataclass(frozen=True)
class MaterialAttribute:
    """A raw-material quality parameter from the supplier CoA / incoming QC."""

    key: str
    label: str
    unit: str
    material: str
    stage: Literal["S1", "S2"]
    spec_min: float
    spec_max: float
    decimals: int
    description: str


@dataclass(frozen=True)
class QualityAttribute:
    """An in-process or release test with spec limits and a desirability mapping."""

    key: str
    label: str
    unit: str
    kind: DesirabilityKind
    target: float
    lsl: Optional[float]
    usl: Optional[float]
    # desirability anchors: d=0 at `d_low` (or below) / `d_high` (or above), d=1 at target
    d_low: Optional[float]
    d_high: Optional[float]
    weight: float
    decimals: int
    method: str
    description: str = ""


@dataclass(frozen=True)
class Signal:
    key: str
    label: str
    unit: str
    lo: float
    hi: float
    decimals: int = 1


@dataclass(frozen=True)
class PhaseDef:
    key: str
    label: str
    unit: str  # equipment unit id
    stage: Literal["S1", "S2"]
    dt_min: float  # sample period in minutes
    signals: tuple[Signal, ...] = field(default_factory=tuple)


# --------------------------------------------------------------------------------------
# 10 tunable critical process parameters
# --------------------------------------------------------------------------------------
PARAMETERS: tuple[Parameter, ...] = (
    # Stage 1 — applied to every granulation sub-lot
    Parameter("binder_liquid", "Binder liquid amount", "% w/w", "S1", "GRAN", 18.0, 30.0, 26.0, 0.1, 1,
              "Povidone binder solution added per kg dry blend. Controls liquid saturation and granule growth."),
    Parameter("spray_rate", "Binder spray rate", "kg/min", "S1", "GRAN", 1.5, 4.5, 3.4, 0.05, 2,
              "Rate of binder addition. High rates relative to impeller shear cause local over-wetting."),
    Parameter("impeller_speed", "Impeller speed", "rpm", "S1", "GRAN", 80.0, 220.0, 140.0, 1.0, 0,
              "Main impeller speed of the high-shear granulator — mixing energy and densification."),
    Parameter("wet_massing_time", "Wet massing time", "min", "S1", "GRAN", 1.0, 8.0, 5.0, 0.1, 1,
              "Kneading time after binder addition; drives granule consolidation."),
    Parameter("inlet_air_temp", "Dryer inlet air temp", "°C", "S1", "FBD", 50.0, 80.0, 66.0, 0.5, 1,
              "Fluid-bed dryer inlet air temperature. Faster drying vs thermal degradation (4-aminophenol)."),
    Parameter("airflow", "Fluidisation airflow", "m³/h", "S1", "FBD", 600.0, 1400.0, 950.0, 10.0, 0,
              "Process air volume. Drying rate vs granule attrition (fines)."),
    # Stage 2 — applied once to the combined batch
    Parameter("blend_time", "Lubrication blend time", "min", "S2", "BLEND", 2.0, 12.0, 6.5, 0.1, 1,
              "Mixing time after magnesium stearate addition. Over-lubrication softens tablets and slows dissolution."),
    Parameter("blender_speed", "Blender speed", "rpm", "S2", "BLEND", 6.0, 18.0, 12.0, 0.5, 1,
              "Bin-blender rotation speed. Revolutions = time x speed."),
    Parameter("compression_force", "Main compression force", "kN", "S2", "PRESS", 8.0, 24.0, 17.0, 0.1, 1,
              "Main compression force of the rotary press. Hardness vs disintegration/dissolution and capping."),
    Parameter("turret_speed", "Turret speed", "rpm", "S2", "PRESS", 20.0, 70.0, 50.0, 1.0, 0,
              "Press turret speed — throughput vs dwell time, weight variation and capping."),
)

PARAM_BY_KEY = {p.key: p for p in PARAMETERS}
S1_PARAMS = tuple(p.key for p in PARAMETERS if p.stage == "S1")
S2_PARAMS = tuple(p.key for p in PARAMETERS if p.stage == "S2")
PARAM_KEYS = S1_PARAMS + S2_PARAMS

# --------------------------------------------------------------------------------------
# Raw material quality parameters (CMAs)
# --------------------------------------------------------------------------------------
MATERIAL_ATTRIBUTES: tuple[MaterialAttribute, ...] = (
    MaterialAttribute("api_d50", "API particle size D50", "µm", "Paracetamol (API)", "S1", 20.0, 100.0, 1,
                      "Median particle size of the drug substance (laser diffraction)."),
    MaterialAttribute("api_moisture", "API water content", "%", "Paracetamol (API)", "S1", 0.0, 0.8, 2,
                      "Karl-Fischer water of the drug substance."),
    MaterialAttribute("api_assay", "API assay", "%", "Paracetamol (API)", "S1", 99.0, 101.0, 2,
                      "Purity of the drug substance on dried basis (HPLC)."),
    MaterialAttribute("api_bulk_density", "API bulk density", "g/mL", "Paracetamol (API)", "S1", 0.20, 0.50, 3,
                      "Poured bulk density of the drug substance."),
    MaterialAttribute("mcc_moisture", "MCC loss on drying", "%", "Microcrystalline cellulose", "S1", 2.0, 7.0, 2,
                      "Moisture of the filler. Wet MCC absorbs less binder liquid."),
    MaterialAttribute("pvp_k_value", "Povidone K-value", "", "Povidone K30 (binder)", "S1", 27.0, 32.4, 1,
                      "Viscosity grade of the binder — higher K gives stronger, slower-disintegrating granules."),
    MaterialAttribute("mgst_ssa", "Mg stearate surface area", "m²/g", "Magnesium stearate (lubricant)", "S2", 4.0,
                      14.0, 1, "Specific surface area of the lubricant. High SSA lubricates (and over-lubricates) faster."),
)
MATERIAL_BY_KEY = {m.key: m for m in MATERIAL_ATTRIBUTES}
S1_MATERIALS = tuple(m.key for m in MATERIAL_ATTRIBUTES if m.stage == "S1")
S2_MATERIALS = tuple(m.key for m in MATERIAL_ATTRIBUTES if m.stage == "S2")

ENVIRONMENT = (
    MaterialAttribute("ambient_rh", "Process air humidity", "%RH", "Environment", "S1", 20.0, 85.0, 1,
                      "Relative humidity of the inlet process air (seasonal; monsoon peaks)."),
)

# --------------------------------------------------------------------------------------
# In-process controls (per granulation sub-lot)
# --------------------------------------------------------------------------------------
SUBLOT_IPC: tuple[QualityAttribute, ...] = (
    QualityAttribute("granule_lod", "Granule LOD", "%", "target", 1.9, 1.0, 3.0, 1.0, 3.0, 1, 2,
                     "Halogen moisture analyser"),
    QualityAttribute("granule_d50", "Granule size D50", "µm", "target", 300.0, 150.0, 600.0, 150.0, 600.0, 1, 0,
                     "Sieve analysis"),
    QualityAttribute("fines_pct", "Fines < 75 µm", "%", "min", 8.0, None, 25.0, None, 25.0, 1, 1, "Sieve analysis"),
    QualityAttribute("bulk_density", "Granule bulk density", "g/mL", "target", 0.50, 0.40, 0.65, 0.40, 0.65, 1, 3,
                     "Poured density"),
    QualityAttribute("granule_api_rsd", "Granule API RSD", "%", "min", 1.0, None, 5.0, None, 5.0, 1, 2,
                     "NIR content mapping of sieve fractions"),
    QualityAttribute("drying_time", "Drying time", "min", "min", 30.0, None, 70.0, None, 70.0, 1, 1,
                     "Batch record (endpoint: bed temperature 40 °C)"),
    QualityAttribute("sublot_yield", "Sub-lot yield", "%", "max", 99.0, 94.0, None, 94.0, None, 1, 2,
                     "Reconciliation"),
)
SUBLOT_IPC_KEYS = tuple(q.key for q in SUBLOT_IPC)

# --------------------------------------------------------------------------------------
# Critical quality attributes — finished batch release tests
# --------------------------------------------------------------------------------------
CQAS: tuple[QualityAttribute, ...] = (
    QualityAttribute("assay", "Assay", "% LC", "target", 100.0, 95.0, 105.0, 95.0, 105.0, 2.0, 2,
                     "HPLC, % of label claim", "Drug content per tablet."),
    QualityAttribute("dissolution", "Dissolution Q30", "%", "max", 98.0, 80.0, None, 80.0, None, 2.0, 1,
                     "USP <711> paddle 50 rpm, pH 5.8, 30 min", "Drug released at 30 minutes (Q = 80%)."),
    QualityAttribute("hardness", "Hardness", "kP", "target", 11.0, 8.0, 14.0, 8.0, 14.0, 1.0, 2,
                     "Tablet hardness tester, n=10", "Breaking force."),
    QualityAttribute("friability", "Friability", "%", "min", 0.2, None, 1.0, None, 1.0, 1.0, 2,
                     "USP <1216>, 100 rotations", "Weight loss on tumbling."),
    QualityAttribute("content_uniformity", "Content uniformity AV", "", "min", 3.0, None, 15.0, None, 15.0, 2.0, 2,
                     "USP <905>, n=10", "Acceptance value — dose uniformity."),
    QualityAttribute("disintegration", "Disintegration time", "min", "min", 3.0, None, 15.0, None, 15.0, 1.0, 2,
                     "USP <701>, water 37 °C", "Time for all 6 tablets to disintegrate."),
    QualityAttribute("water_content", "Water content", "%", "target", 2.0, 1.0, 3.0, 1.0, 3.0, 1.0, 2,
                     "Karl-Fischer", "Residual moisture in tablets."),
    QualityAttribute("impurity_4ap", "4-Aminophenol", "%", "min", 0.02, None, 0.10, None, 0.10, 1.5, 3,
                     "HPLC related substances", "Hydrolytic/thermal degradant of paracetamol."),
)
CQA_BY_KEY = {q.key: q for q in CQAS}
CQA_KEYS = tuple(q.key for q in CQAS)

# Operational KPIs that complete the Golden Batch Index
KPIS: tuple[QualityAttribute, ...] = (
    QualityAttribute("batch_yield", "Batch yield", "%", "max", 99.0, None, None, 92.0, None, 1.0, 2,
                     "Reconciliation", "Tablets produced vs theoretical."),
    QualityAttribute("cycle_time", "Cycle time", "h", "min", 7.0, None, None, None, 12.0, 1.0, 2,
                     "Batch record", "Dispensing start to end of compression."),
)
KPI_BY_KEY = {q.key: q for q in KPIS}

# Stage-2 in-process results recorded on the batch
BATCH_IPC = (
    Signal("blend_rsd", "Blend uniformity RSD", "%", 0, 6, 2),
    Signal("tablet_weight_rsd", "Tablet weight RSD", "%", 0, 3, 2),
    Signal("ejection_force", "Mean ejection force", "N", 0, 1200, 0),
    Signal("capping_pct", "Capping defects", "%", 0, 10, 2),
    Signal("compression_time", "Compression time", "min", 0, 600, 0),
    Signal("tablets_produced", "Tablets produced", "k", 0, 800, 0),
)

# IIoT summary features of a sub-lot (inputs of the virtual-metrology soft sensor)
IIOT_FEATURES: tuple[str, ...] = (
    "gran_power_end", "gran_power_peak_slope", "gran_temp_rise", "gran_spray_rate_mean", "gran_impeller_mean",
    "gran_liquid_total", "dry_time", "dry_nir_final", "dry_bed_plateau", "dry_exhaust_rh_peak",
    "dry_inlet_mean", "dry_dp_final", "mill_load_mean",
)

QUALITY_WEIGHT = 0.8  # share of the Golden Batch Index driven by CQAs (rest: yield & cycle time)

# --------------------------------------------------------------------------------------
# IIoT signals per phase
# --------------------------------------------------------------------------------------
PHASES: tuple[PhaseDef, ...] = (
    PhaseDef("granulation", "High-shear granulation", "GRAN", "S1", 10 / 60, (
        Signal("impeller_speed", "Impeller speed", "rpm", 0, 240, 0),
        Signal("chopper_speed", "Chopper speed", "rpm", 0, 1800, 0),
        Signal("spray_rate", "Spray rate", "kg/min", 0, 5, 2),
        Signal("liquid_added", "Liquid added", "kg", 0, 50, 1),
        Signal("impeller_power", "Impeller power", "kW", 0, 30, 2),
        Signal("impeller_torque", "Impeller torque", "N·m", 0, 1600, 0),
        Signal("product_temp", "Product temperature", "°C", 15, 40, 1),
    )),
    PhaseDef("drying", "Fluid-bed drying", "FBD", "S1", 0.5, (
        Signal("inlet_air_temp", "Inlet air temp", "°C", 15, 90, 1),
        Signal("airflow", "Airflow", "m³/h", 0, 1500, 0),
        Signal("bed_temp", "Product bed temp", "°C", 15, 60, 1),
        Signal("exhaust_temp", "Exhaust air temp", "°C", 15, 60, 1),
        Signal("exhaust_rh", "Exhaust humidity", "%RH", 0, 100, 1),
        Signal("nir_moisture", "NIR moisture", "%", 0, 25, 2),
        Signal("filter_dp", "Filter ΔP", "mbar", 0, 40, 1),
    )),
    PhaseDef("milling", "Cone milling", "MILL", "S1", 0.5, (
        Signal("mill_speed", "Mill speed", "rpm", 0, 1600, 0),
        Signal("mill_load", "Mill motor load", "%", 0, 100, 1),
    )),
    PhaseDef("blending", "Lubrication blending", "BLEND", "S2", 5 / 60, (
        Signal("blender_speed", "Blender speed", "rpm", 0, 20, 1),
        Signal("revolutions", "Revolutions", "rev", 0, 220, 0),
        Signal("nir_blend_rsd", "NIR blend RSD", "%", 0, 15, 2),
    )),
    PhaseDef("compression", "Tablet compression", "PRESS", "S2", 2.0, (
        Signal("turret_speed", "Turret speed", "rpm", 0, 75, 0),
        Signal("main_force", "Main compression force", "kN", 0, 26, 2),
        Signal("precompression_force", "Pre-compression force", "kN", 0, 6, 2),
        Signal("tablet_weight", "Tablet weight", "mg", 620, 680, 1),
        Signal("ejection_force", "Ejection force", "N", 0, 1200, 0),
        Signal("ipc_hardness", "IPC hardness", "kP", 4, 18, 2),
        Signal("vibration", "Press vibration", "mm/s", 0, 8, 2),
        Signal("tablets_produced", "Tablets produced", "k", 0, 800, 1),
    )),
)
PHASE_BY_KEY = {p.key: p for p in PHASES}

UNITS = {
    "RM": "Raw material store & dispensing",
    "GRAN": "High-shear granulator",
    "FBD": "Fluid-bed dryer",
    "MILL": "Cone mill",
    "BLEND": "Bin blender",
    "PRESS": "Rotary tablet press",
    "QC": "QC laboratory",
}


def meta() -> dict:
    """Serializable product metadata for the API/frontend."""
    return {
        "product": PRODUCT,
        "sublots": list(SUBLOT_IDS),
        "parameters": [asdict(p) | {"span": p.span} for p in PARAMETERS],
        "materials": [asdict(m) for m in MATERIAL_ATTRIBUTES],
        "environment": [asdict(m) for m in ENVIRONMENT],
        "sublot_ipc": [asdict(q) for q in SUBLOT_IPC],
        "cqas": [asdict(q) for q in CQAS],
        "kpis": [asdict(q) for q in KPIS],
        "batch_ipc": [asdict(s) for s in BATCH_IPC],
        "phases": [asdict(p) for p in PHASES],
        "units": UNITS,
        "quality_weight": QUALITY_WEIGHT,
    }
