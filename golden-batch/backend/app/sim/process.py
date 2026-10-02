"""Ground-truth process model ("digital twin") of the tablet line.

This is the *hidden physics* the plant obeys. The analytics/ML layer never imports it —
it only sees the data the plant records (raw material CoAs, setpoints, IIoT signals,
IPC and QC results). The simulator is used to

  * generate the historical batch database the golden-batch analysis is mined from,
  * drive the live control-room simulation, and
  * validate recommendations in closed loop (what *would* have happened).

The equations are semi-empirical and inspired by well known pharmaceutical
relationships — liquid-saturation driven granule growth, falling-rate drying,
first-order thermal degradation, Ryshkewitch-type tablet strength, lubricant
over-mixing (magnesium stearate film formation), USP <905> acceptance value — but the
coefficients are invented for a convincing demo, not fitted to a real product.

Common random numbers: every step draws its noise from an RNG seeded by
(seed, step-name) *before* using any parameter, so re-running a batch with different
setpoints but the same seed reproduces the same "luck" — required for a fair
counterfactual "what if we had followed the advisor" comparison.
"""
from __future__ import annotations

import math
import zlib
from typing import Iterable

import numpy as np

from ..domain.spec import PRODUCT, SUBLOT_IDS

SUBLOT_MASS = PRODUCT["sublot_dry_mass_kg"]
TABLET_MG = PRODUCT["tablet_weight_mg"]
STATIONS = PRODUCT["press_stations"]
EXTRAGRANULAR_FRACTION = 0.025  # Mg stearate + extragranular disintegrant added in the blender

DISPENSE_MIN = 20.0
DRY_MIX_MIN = 2.0
DISCHARGE_MIN = 1.0
COOLDOWN_MIN = 3.0
MILL_MIN = 8.0
BLEND_OVERHEAD_MIN = 2.0
PRESS_SETUP_MIN = 6.0
BED_ENDPOINT_C = 40.0


def stable_rng(seed: int, tag: str) -> np.random.Generator:
    return np.random.default_rng([int(seed) & 0xFFFFFFFF, zlib.crc32(tag.encode())])


def _sigmoid(x: float) -> float:
    return 1.0 / (1.0 + math.exp(-x))


def _f(x) -> float:
    return float(round(float(x), 6))


# --------------------------------------------------------------------------------------
# Stage 1 — granulation train (one sub-lot)
# --------------------------------------------------------------------------------------
def granulate(rm: dict, p: dict, env: dict, seed: int) -> dict:
    """High-shear wet granulation. `p` holds *actual* (as-executed) parameter values."""
    z = stable_rng(seed, "granulate").normal(size=6)
    L, S, N, W = p["binder_liquid"], p["spray_rate"], p["impeller_speed"], p["wet_massing_time"]

    # wetter fillers/API absorb less binder liquid -> behave as if more liquid was added
    l_eff = L + 0.9 * (rm["mcc_moisture"] - 4.5) + 1.5 * (rm["api_moisture"] - 0.30)
    sat = (l_eff - 16.0) / 10.0  # liquid saturation proxy, ~0.8 at the sweet spot
    liquid_kg = L / 100.0 * SUBLOT_MASS
    t_spray = liquid_kg / S
    energy = (N / 150.0) ** 1.5 * (W + 0.5 * t_spray) / 10.0  # specific mixing energy, ~1 golden
    maldist = (S / 3.0) / (N / 150.0)  # binder-to-shear ratio, >1 = local over-wetting

    growth = (1.0 + 1.8 * (sat - 0.8) + 0.30 * math.log(energy) + 0.08 * (rm["pvp_k_value"] - 29.5)
              + 6.0 * max(0.0, sat - 0.95) ** 2 + 0.035 * z[0])
    d50_wet = 300.0 * math.exp(0.55 * (growth - 1.0)) * (1.0 + 0.12 * max(0.0, maldist - 1.0)) * (1 + 0.025 * z[1])
    lumps_raw = 3.0 * math.exp(2.0 * (growth - 1.3)) + 4.0 * max(0.0, maldist - 1.2) + 0.3 * abs(z[2])
    lumps = 25.0 * (1.0 - math.exp(-lumps_raw / 25.0))  # saturates: oversized material is sieved off
    density = (0.50 + 0.4 * (rm["api_bulk_density"] - 0.34) + 0.06 * math.log(energy)
               + 0.03 * (growth - 1.0) + 0.006 * z[3])
    hetero = (0.6 * max(0.0, maldist - 1.0) ** 1.5 + 0.25 * max(0.0, 1.0 - energy)
              + 0.012 * abs(rm["api_d50"] - 50.0) + 0.03 * abs(z[4]))

    # impeller power profile levels (used by the IIoT generator; endpoint power ~ granule growth)
    p_base = 4.0 * (N / 150.0) ** 1.6
    p_wet = 9.0 * (N / 150.0) ** 1.6 * (0.55 + 0.45 * growth) * (1 + 0.02 * z[5])
    duration = DRY_MIX_MIN + t_spray + W + DISCHARGE_MIN
    return {
        "l_eff": _f(l_eff), "saturation": _f(sat), "liquid_kg": _f(liquid_kg), "t_spray": _f(t_spray),
        "energy": _f(energy), "maldist": _f(maldist), "growth": _f(growth), "d50_wet": _f(d50_wet),
        "lumps_pct": _f(lumps), "density": _f(density), "hetero": _f(max(0.0, hetero)),
        "power_base": _f(p_base), "power_wet": _f(p_wet), "duration": _f(duration),
    }


def dry(gran: dict, rm: dict, p: dict, env: dict, seed: int) -> dict:
    """Fluid-bed drying to a bed-temperature endpoint."""
    z = stable_rng(seed, "dry").normal(size=4)
    Ti, Q, rh = p["inlet_air_temp"], p["airflow"], env["ambient_rh"]
    m0 = 0.85 * gran["l_eff"]  # moisture at the start of drying, % w/w
    d50 = gran["d50_wet"]

    lod = (1.85 + 0.035 * (gran["l_eff"] - 24.0) - 0.05 * (Ti - 62.0) - 0.0012 * (Q - 1000.0)
           + 0.022 * (rh - 45.0) + 0.0018 * (d50 - 300.0) + 0.07 * z[0])
    lod = max(0.6, lod)
    t_dry = (38.0 * (m0 / 20.4) * ((62.0 - 27.0) / max(Ti - 27.0, 5.0)) ** 1.1 * (1000.0 / Q) ** 0.7
             * (1 + 0.008 * (rh - 45.0)) * (d50 / 300.0) ** 0.3 * (1 + 0.02 * z[1]))
    api_imp = 0.006 + 0.008 * (100.2 - rm["api_assay"])  # degradant already present in the API
    imp = api_imp + 0.010 * math.exp(0.15 * (Ti - 62.0)) * (t_dry / 38.0) * (m0 / 20.4) ** 1.5 * (1 + 0.08 * z[2])
    attrition = 1.0 - 0.00008 * (Q - 1000.0)
    wet_bulb = 24.0 + 0.06 * (Ti - 25.0) + 0.05 * (rh - 45.0)
    return {
        "m0": _f(m0), "lod": _f(lod), "t_dry": _f(t_dry), "impurity": _f(imp), "attrition": _f(attrition),
        "wet_bulb": _f(wet_bulb), "duration": _f(t_dry + COOLDOWN_MIN),
    }


def mill(gran: dict, dried: dict, p: dict, rm: dict, seed: int) -> dict:
    """Cone milling + true granule properties of the finished sub-lot."""
    z = stable_rng(seed, "mill").normal(size=4)
    d50 = gran["d50_wet"] * dried["attrition"]
    d50_milled = d50 if d50 < 420.0 else 420.0 + 0.3 * (d50 - 420.0)
    fines = (12.0 * math.exp(-0.9 * (gran["growth"] - 1.0)) + 0.004 * (p["airflow"] - 1000.0)
             + 0.05 * (55.0 - rm["api_d50"]) + 0.3 * gran["lumps_pct"] + 0.4 * z[0])
    fines = float(np.clip(fines, 2.0, 40.0))
    yield_pct = 99.3 - 0.55 * gran["lumps_pct"] - 0.05 * max(0.0, fines - 10.0) - 0.25 * abs(z[1])
    yield_pct = float(np.clip(yield_pct, 80.0, 99.5))
    load = 35.0 + 0.06 * (gran["d50_wet"] - 300.0) + 60.0 * (gran["density"] - 0.50) + 1.5 * gran["lumps_pct"] + z[2]
    return {
        "d50": _f(d50_milled), "fines": _f(fines), "yield": _f(yield_pct), "mill_load": _f(float(np.clip(load, 5, 95))),
        "duration": MILL_MIN,
    }


def sublot_truth(gran: dict, dried: dict, milled: dict) -> dict:
    """True (noise-free) granule attributes that physically drive Stage 2."""
    return {
        "lod": dried["lod"], "d50": milled["d50"], "fines": milled["fines"], "density": gran["density"],
        "hetero": gran["hetero"], "impurity": dried["impurity"], "yield": milled["yield"],
        "t_dry": dried["t_dry"],
    }


def measure_ipc(truth: dict, dried: dict, seed: int) -> dict:
    """Lab IPC results for a sub-lot (true value + measurement error)."""
    z = stable_rng(seed, "ipc").normal(size=6)
    return {
        "granule_lod": _f(truth["lod"] + 0.05 * z[0]),
        "granule_d50": _f(truth["d50"] + 8.0 * z[1]),
        "fines_pct": _f(max(0.5, truth["fines"] + 0.5 * z[2])),
        "bulk_density": _f(truth["density"] + 0.006 * z[3]),
        "granule_api_rsd": _f(max(0.3, 0.8 + 3.0 * truth["hetero"] + 0.12 * z[4])),
        "drying_time": _f(dried["t_dry"]),
        "sublot_yield": _f(truth["yield"]),
    }


def run_sublot(rm: dict, p: dict, env: dict, seed: int) -> dict:
    gran = granulate(rm, p, env, seed)
    dried = dry(gran, rm, p, env, seed)
    milled = mill(gran, dried, p, rm, seed)
    truth = sublot_truth(gran, dried, milled)
    ipc = measure_ipc(truth, dried, seed)
    return {"gran": gran, "dry": dried, "mill": milled, "truth": truth, "ipc": ipc}


# --------------------------------------------------------------------------------------
# Stage 2 — the three sub-lots become one batch
# --------------------------------------------------------------------------------------
def combine_sublots(truths: Iterable[dict]) -> dict:
    t = list(truths)
    arr = lambda k: np.array([x[k] for x in t], dtype=float)  # noqa: E731
    lod, d50 = arr("lod"), arr("d50")
    between = 0.5 * (lod.std() / 0.15) + 0.5 * (d50.std() / 40.0)
    yields = arr("yield")
    granule_mass = float(np.sum(SUBLOT_MASS * yields / 100.0))
    return {
        "lod": _f(lod.mean()), "lod_sd": _f(lod.std()), "d50": _f(d50.mean()), "d50_sd": _f(d50.std()),
        "fines": _f(arr("fines").mean()), "density": _f(arr("density").mean()),
        "hetero": _f(arr("hetero").mean()), "impurity": _f(arr("impurity").mean()),
        "between": _f(between), "granule_mass_kg": _f(granule_mass), "sublot_yield": _f(yields.mean()),
    }


def blend(comb: dict, rm2: dict, p2: dict, seed: int) -> dict:
    z = stable_rng(seed, "blend").normal(size=2)
    B, R = p2["blend_time"], p2["blender_speed"]
    revs = B * R
    lam = math.sqrt(revs / 50.0) * (rm2["mgst_ssa"] / 9.0)  # lubrication extent, 1 = ideal
    rsd = 1.0 + 4.0 * comb["hetero"] + 0.8 * comb["between"] + 3.5 * math.exp(-revs / 15.0) + 0.12 * abs(z[0])
    return {"revolutions": _f(revs), "lubrication": _f(lam), "blend_rsd": _f(rsd),
            "duration": _f(B + BLEND_OVERHEAD_MIN)}


def compress(comb: dict, bl: dict, rm_batch: dict, p2: dict, env: dict, seed: int) -> dict:
    z = stable_rng(seed, "compress").normal(size=8)
    F, V = p2["compression_force"], p2["turret_speed"]
    lam, lod, dens = bl["lubrication"], comb["lod"], comb["density"]
    fines, d50 = comb["fines"], comb["d50"]
    wear = env.get("tooling_wear", 0.0)

    f_eff = F * (40.0 / V) ** 0.25 * (1.0 - 0.06 * wear)
    moist_f = 1.0 - 0.12 * (lod - 2.0) ** 2 + 0.06 * (lod - 2.0)
    h_max = (16.5 * (1.0 - 0.28 * (lam - 1.0)) * (1.0 - 1.8 * (dens - 0.50)) * moist_f
             * (1.0 + 0.004 * (fines - 10.0)) * (1.0 + 0.03 * (rm_batch["pvp_k_value"] - 29.5))
             * (1.0 - 0.0006 * (d50 - 300.0)))
    hardness = h_max * (1.0 - math.exp(-f_eff / 13.0)) * (1 + 0.02 * z[0])
    capping = _sigmoid((F - 20.0) / 1.5 + (V - 55.0) / 6.0 + (1.5 - lod) / 0.2 - 1.0)
    wt_rsd = (0.55 + 0.012 * max(0.0, V - 30.0) * (1.0 + 0.05 * max(0.0, fines - 10.0))
              + 0.25 * comb["between"] + 0.4 * capping + 0.05 * abs(z[1]))
    ejection = (330.0 * (1.0 / lam) ** 1.3 * (F / 15.0) ** 0.8 * (1.0 + 0.6 * max(0.0, lod - 2.4))
                * (1 + 0.03 * z[2]))
    tablets = comb["granule_mass_kg"] * (1 + EXTRAGRANULAR_FRACTION) * 1e6 / TABLET_MG
    t_comp = tablets / (V * STATIONS)
    yield_c = (99.5 - 20.0 * capping - 0.8 * max(0.0, wt_rsd - 1.0) - 1.5 * max(0.0, (ejection - 600.0) / 300.0)
               - 0.1 * abs(z[3]))
    yield_c = float(np.clip(yield_c, 70.0, 99.8))
    return {
        "f_eff": _f(f_eff), "hardness_true": _f(hardness), "capping": _f(capping), "tablet_weight_rsd": _f(wt_rsd),
        "ejection_force": _f(ejection), "tablets_k": _f(tablets / 1000.0), "t_comp": _f(t_comp),
        "compression_yield": _f(yield_c), "duration": _f(t_comp + PRESS_SETUP_MIN),
    }


def quality(comb: dict, bl: dict, cp: dict, rm_batch: dict, p2: dict, env: dict, seed: int) -> dict:
    """QC release testing of the finished batch (true CQA + test noise)."""
    z = stable_rng(seed, "quality").normal(size=10)
    lam, dens, d50 = bl["lubrication"], comb["density"], comb["d50"]
    hardness = cp["hardness_true"]
    V = p2["turret_speed"]

    friability = (0.10 + 1.6 * math.exp(-0.42 * (hardness - 6.0)) + 0.01 * max(0.0, comb["fines"] - 12.0)
                  + 1.5 * cp["capping"] + 0.03 * z[0])
    disintegration = (1.0 + 0.33 * hardness * (1.0 + 0.9 * max(0.0, lam - 1.0)) * (1.0 + 1.2 * (dens - 0.50))
                      * (1.0 + 0.0015 * (d50 - 300.0)) * (1.0 + 0.06 * (rm_batch["pvp_k_value"] - 29.5))) * (1 + 0.04 * z[1])
    dissolution = (101.0 - 1.1 * max(0.0, disintegration - 3.0) ** 1.15 - 0.12 * max(0.0, rm_batch["api_d50"] - 45.0)
                   - 9.0 * max(0.0, lam - 1.0) + 1.0 * z[2])
    dissolution = min(dissolution, 101.5)
    assay = (100.0 + 0.9 * (rm_batch["api_assay"] - 99.8) - 0.04 * (V - 40.0) * (comb["fines"] / 12.0)
             + 0.6 * (1.0 + 0.5 * comb["between"]) * z[3])
    s_cu = math.sqrt(bl["blend_rsd"] ** 2 + cp["tablet_weight_rsd"] ** 2) * (1 + 0.05 * z[4])
    av = 2.4 * s_cu + max(0.0, abs(assay - 100.0) - 1.5)
    water = comb["lod"] + 0.15 + 0.008 * max(0.0, env["ambient_rh"] - 55.0) + 0.05 * z[5]
    impurity = comb["impurity"] + 0.002 + 0.002 * abs(z[6])
    hardness_meas = hardness + 0.25 * z[7]
    return {
        "assay": _f(assay), "dissolution": _f(dissolution), "hardness": _f(hardness_meas),
        "friability": _f(max(0.02, friability)), "content_uniformity": _f(av), "disintegration": _f(disintegration),
        "water_content": _f(water), "impurity_4ap": _f(impurity),
    }


# --------------------------------------------------------------------------------------
# Scheduling (pipelined granulator -> dryer -> mill, then blender -> press)
# --------------------------------------------------------------------------------------
def schedule(sublot_durations: list[dict], blend_min: float, press_min: float) -> dict:
    """Return phase start/end times (minutes from dispensing start) and makespan.

    Each unit processes one sub-lot at a time, in order A, B, C. A sub-lot can enter
    the next unit when it is finished in the current one AND the unit is free.
    """
    t_gran_free = t_fbd_free = t_mill_free = DISPENSE_MIN
    rows = []
    for lot, d in zip(SUBLOT_IDS, sublot_durations):
        g0 = t_gran_free
        g1 = g0 + d["granulation"]
        d0 = max(g1, t_fbd_free)
        d1 = d0 + d["drying"]
        m0 = max(d1, t_mill_free)
        m1 = m0 + d["milling"]
        t_gran_free, t_fbd_free, t_mill_free = g1, d1, m1
        rows.append({"lot": lot, "granulation": (g0, g1), "drying": (d0, d1), "milling": (m0, m1)})
    b0 = t_mill_free
    b1 = b0 + blend_min
    c0, c1 = b1, b1 + press_min
    return {"sublots": rows, "blending": (b0, b1), "compression": (c0, c1), "makespan_min": c1}


# --------------------------------------------------------------------------------------
# Whole batch
# --------------------------------------------------------------------------------------
def run_batch(rm_lots: list[dict], rm_batch2: dict, p_lots: list[dict], p2: dict, env: dict, seed: int,
              sublot_seeds: list[int] | None = None) -> dict:
    """Simulate a complete batch.

    rm_lots   — Stage-1 raw material attributes for each sub-lot (A, B, C)
    rm_batch2 — Stage-2 raw material attributes (Mg stearate lot)
    p_lots    — *actual* Stage-1 parameters for each sub-lot
    p2        — *actual* Stage-2 parameters
    """
    sublot_seeds = sublot_seeds or [seed * 7 + i + 1 for i in range(len(rm_lots))]
    subs = [run_sublot(rm, p, env, s) for rm, p, s in zip(rm_lots, p_lots, sublot_seeds)]
    return finish_batch(subs, rm_lots, rm_batch2, p2, env, seed)


def finish_batch(subs: list[dict], rm_lots: list[dict], rm_batch2: dict, p2: dict, env: dict, seed: int) -> dict:
    """Stage 2 for three finished sub-lots: blend, compress, test, schedule and KPIs."""
    comb = combine_sublots([s["truth"] for s in subs])
    rm_batch = batch_material_view(rm_lots, rm_batch2)
    bl = blend(comb, rm_batch2, p2, seed)
    cp = compress(comb, bl, rm_batch, p2, env, seed)
    cqa = quality(comb, bl, cp, rm_batch, p2, env, seed)
    sched = schedule(
        [{"granulation": s["gran"]["duration"], "drying": s["dry"]["duration"], "milling": s["mill"]["duration"]}
         for s in subs],
        bl["duration"], cp["duration"],
    )
    batch_yield = comb["sublot_yield"] * 0.996 * cp["compression_yield"] / 100.0
    kpi = {"batch_yield": _f(batch_yield), "cycle_time": _f(sched["makespan_min"] / 60.0)}
    batch_ipc = {
        "blend_rsd": bl["blend_rsd"], "tablet_weight_rsd": cp["tablet_weight_rsd"],
        "ejection_force": cp["ejection_force"], "capping_pct": _f(100 * cp["capping"]),
        "compression_time": cp["t_comp"], "tablets_produced": cp["tablets_k"],
    }
    return {"sublots": subs, "combined": comb, "blend": bl, "compress": cp, "cqa": cqa, "kpi": kpi,
            "batch_ipc": batch_ipc, "schedule": sched}


def batch_material_view(rm_lots: list[dict], rm_batch2: dict) -> dict:
    """Mass-weighted raw-material view of the whole batch (equal sub-lot masses)."""
    keys = rm_lots[0].keys()
    out = {k: float(np.mean([r[k] for r in rm_lots])) for k in keys if isinstance(rm_lots[0][k], (int, float))}
    out.update({k: v for k, v in rm_batch2.items() if isinstance(v, (int, float))})
    return out
