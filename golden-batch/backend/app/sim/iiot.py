"""IIoT time-series generators — what the plant historian records for every phase.

Each generator returns {"t": minutes-from-phase-start, <signal>: values} as numpy
arrays. Trajectories are deterministic functions of the phase's latent state, its
as-executed parameters and a seed, so any historical batch's sensor data can be
re-created on demand instead of being stored.
"""
from __future__ import annotations

import math

import numpy as np

from ..domain.spec import PHASE_BY_KEY
from .process import BED_ENDPOINT_C, COOLDOWN_MIN, DRY_MIX_MIN, PRESS_SETUP_MIN, STATIONS, stable_rng

Traj = dict[str, np.ndarray]


def _time_axis(duration: float, dt: float) -> np.ndarray:
    n = max(2, int(math.floor(duration / dt)) + 1)
    return np.arange(n) * dt


def _smooth_noise(rng: np.random.Generator, n: int, sigma: float, corr: float = 0.85) -> np.ndarray:
    """AR(1) noise — sensors drift a little rather than being white."""
    e = rng.normal(0.0, sigma * math.sqrt(1 - corr ** 2), size=n)
    out = np.empty(n)
    acc = rng.normal(0.0, sigma)
    for i in range(n):
        acc = corr * acc + e[i]
        out[i] = acc
    return out


def granulation(gran: dict, p: dict, env: dict, seed: int) -> Traj:
    rng = stable_rng(seed, "iiot-gran")
    dt = PHASE_BY_KEY["granulation"].dt_min
    N, S, W = p["impeller_speed"], p["spray_rate"], p["wet_massing_time"]
    t_spray = gran["t_spray"]
    t = _time_axis(gran["duration"], dt)
    n = len(t)
    t1, t2, t3 = DRY_MIX_MIN, DRY_MIX_MIN + t_spray, DRY_MIX_MIN + t_spray + W
    in_spray = (t >= t1) & (t < t2)
    in_wm = (t >= t2) & (t < t3)
    in_dis = t >= t3

    speed = np.clip(np.where(in_dis, 0.3 * N, N) * np.clip(t / 0.25, 0, 1) + rng.normal(0, 0.6, n), 0, None)
    chopper = np.where(in_spray | in_wm, 1500.0, 0.0) + np.where(in_spray | in_wm, rng.normal(0, 6, n), 0)
    pulsation = 0.04 * S * np.sin(2 * np.pi * t / 0.7)
    spray = np.where(in_spray, S + pulsation + rng.normal(0, 0.025 * S, n), 0.0)
    liquid = np.clip(np.cumsum(spray) * dt, 0, gran["liquid_kg"] * 1.02)

    frac = liquid / max(gran["liquid_kg"], 1e-6)
    p_base, p_wet, growth = gran["power_base"], gran["power_wet"], gran["growth"]
    wet_rise = 1.0 / (1.0 + np.exp(-(frac - 0.55) / 0.10))
    tau = np.clip(t - t2, 0, None)
    consolidation = 1.0 + 0.12 * max(0.3, growth) * (1 - np.exp(-tau / 2.0))
    surge = 1.0 + 1.5 * max(0.0, gran["saturation"] - 0.95) * (1 - np.exp(-tau / 1.5))
    power = p_base + p_wet * wet_rise * np.where(in_wm | in_dis, consolidation * surge, 1.0)
    power = np.where(in_dis, 0.35 * power, power)
    power = power * np.clip(t / 0.25, 0.05, 1) + _smooth_noise(rng, n, 0.10 + 0.012 * p_wet, 0.6)
    power = np.clip(power, 0.0, None)
    torque = power * 1000.0 / (2 * np.pi * np.maximum(speed, 5.0) / 60.0)

    t0 = 21.5 + 0.6 * rng.normal()
    temp = t0 + 0.030 * np.cumsum(power) * dt - 0.15 * np.clip(liquid, 0, None) / 10 + _smooth_noise(rng, n, 0.08)
    return {"t": t, "impeller_speed": speed, "chopper_speed": chopper, "spray_rate": spray,
            "liquid_added": liquid, "impeller_power": power, "impeller_torque": torque, "product_temp": temp,
            "_lm": np.array([t1, t2, t3, gran["duration"]])}


def drying(dried: dict, fines: float, p: dict, env: dict, seed: int) -> Traj:
    rng = stable_rng(seed, "iiot-dry")
    dt = PHASE_BY_KEY["drying"].dt_min
    Ti, Q, rh = p["inlet_air_temp"], p["airflow"], env["ambient_rh"]
    t_dry, m0, lod = dried["t_dry"], dried["m0"], dried["lod"]
    t = _time_axis(t_dry + COOLDOWN_MIN, dt)
    n = len(t)
    t_c = 0.5 * t_dry
    cool = t > t_dry

    heat = 1 - np.exp(-t / 1.5)
    inlet = 25.0 + (Ti - 25.0) * heat
    inlet = np.where(cool, 30.0 + (Ti - 30.0) * np.exp(-(t - t_dry) / 0.8), inlet) + _smooth_noise(rng, n, 0.25)
    air = Q * np.clip(t / 0.5, 0.2, 1) + _smooth_noise(rng, n, 0.007 * Q)

    m_c = lod + 0.4 * (m0 - lod)
    k = math.log(40.0) / max(t_dry - t_c, 1.0)
    const = m0 - (m0 - m_c) * np.clip(t / t_c, 0, 1) ** 1.1
    falling = lod + (m_c - lod) * np.exp(-k * np.clip(t - t_c, 0, None))
    moist = np.where(t <= t_c, const, falling)
    nir = moist + rng.normal(0, 1, n) * (0.06 + 0.008 * moist)

    wb = dried["wet_bulb"]
    approach = 22.0 + (wb - 22.0) * (1 - np.exp(-t / 2.5))
    progress = np.clip((m_c - moist) / max(m_c - lod, 1e-6), 0, 1)
    bed = np.where(t <= t_c, approach, wb + (BED_ENDPOINT_C - wb) * progress ** 1.3)
    bed = np.where(cool, 30.0 + (bed - 30.0) * np.exp(-(t - t_dry) / 1.2), bed) + _smooth_noise(rng, n, 0.12)
    exhaust = bed + 1.5 + 0.04 * (Ti - 60.0) + _smooth_noise(rng, n, 0.1)

    rate = -np.gradient(moist, dt)
    rate = np.clip(rate / max(rate.max(), 1e-6), 0, 1)
    peak = 62.0 + 0.3 * (rh - 45.0) - 0.01 * (Q - 1000.0)
    floor = 0.25 * rh
    ex_rh = floor + (peak - floor) * rate * heat + _smooth_noise(rng, n, 0.6)
    dp = 8.0 + 0.01 * (Q - 600.0) + 0.25 * fines * np.clip(t / t_dry, 0, 1) + _smooth_noise(rng, n, 0.15)
    return {"t": t, "inlet_air_temp": inlet, "airflow": air, "bed_temp": bed, "exhaust_temp": exhaust,
            "exhaust_rh": np.clip(ex_rh, 0, 100), "nir_moisture": np.clip(nir, 0, None), "filter_dp": dp,
            "_lm": np.array([t_c, t_dry, t_dry + COOLDOWN_MIN])}


def milling(milled: dict, seed: int) -> Traj:
    rng = stable_rng(seed, "iiot-mill")
    dt = PHASE_BY_KEY["milling"].dt_min
    t = _time_axis(milled["duration"], dt)
    n = len(t)
    d = milled["duration"]
    ramp = np.clip(t / 0.5, 0, 1) * np.clip((d - t) / 0.5, 0, 1)
    speed = 1200.0 * ramp + rng.normal(0, 4, n) * ramp
    feed = np.clip(t / 1.0, 0, 1) * np.clip((d - 0.5 - t) / 1.5, 0, 1)
    load = 8.0 * ramp + (milled["mill_load"] - 8.0) * feed + _smooth_noise(rng, n, 1.2) * feed
    return {"t": t, "mill_speed": speed, "mill_load": np.clip(load, 0, 100), "_lm": np.array([d])}


def blending(bl: dict, p2: dict, seed: int) -> Traj:
    rng = stable_rng(seed, "iiot-blend")
    dt = PHASE_BY_KEY["blending"].dt_min
    B, R = p2["blend_time"], p2["blender_speed"]
    t = _time_axis(bl["duration"], dt)
    n = len(t)
    loading, discharge = t < 1.0, t > 1.0 + B
    speed = np.where(loading, 0.0, np.where(discharge, 2.0, R)) + np.where(loading, 0, rng.normal(0, 0.08, n))
    revs = np.cumsum(np.where(loading | discharge, 0.0, speed)) * dt
    rsd = bl["blend_rsd"] + (11.0 - bl["blend_rsd"]) * np.exp(-revs / 12.0) + _smooth_noise(rng, n, 0.12, 0.5)
    rsd = np.where(loading, np.nan, rsd)
    return {"t": t, "blender_speed": np.clip(speed, 0, None), "revolutions": revs, "nir_blend_rsd": rsd,
            "_lm": np.array([1.0, 1.0 + B, bl["duration"]])}


def compression(cp: dict, p2: dict, seed: int) -> Traj:
    rng = stable_rng(seed, "iiot-press")
    dt = PHASE_BY_KEY["compression"].dt_min
    F, V = p2["compression_force"], p2["turret_speed"]
    t = _time_axis(cp["duration"], dt)
    n = len(t)
    setup = np.clip(t / PRESS_SETUP_MIN, 0, 1)
    running = t >= PRESS_SETUP_MIN
    frac = np.clip((t - PRESS_SETUP_MIN) / max(cp["t_comp"], 1), 0, 1)
    wt_rsd = cp["tablet_weight_rsd"]

    turret = V * setup + rng.normal(0, 0.15, n)
    force = F * setup + _smooth_noise(rng, n, F * 0.006 * (1 + wt_rsd), 0.5)
    pre = 0.18 * F * setup + _smooth_noise(rng, n, 0.03, 0.5)
    weight = 650.0 + 1.2 * np.sin(2 * np.pi * t / 60.0) + rng.normal(0, 650 * wt_rsd / 100 / math.sqrt(10), n)
    weight = np.where(running, weight, np.nan)
    eject = cp["ejection_force"] * (1 + 0.08 * frac) * setup + _smooth_noise(rng, n, 0.025 * cp["ejection_force"])
    # automated hardness tester: a sample every 15 minutes, held between samples
    sample_idx = np.floor(t / 15.0).astype(int)
    draws = cp["hardness_true"] * (1 - 0.03 * np.linspace(0, 1, sample_idx.max() + 1)) \
        + rng.normal(0, 0.35, sample_idx.max() + 1)
    hard = np.where(running, draws[sample_idx], np.nan)
    vib = 1.0 + 0.035 * V * setup + 6.0 * cp["capping"] + _smooth_noise(rng, n, 0.08)
    produced = np.clip(t - PRESS_SETUP_MIN, 0, None) * V * STATIONS / 1000.0
    produced = np.minimum(produced, cp["tablets_k"])
    return {"t": t, "turret_speed": np.clip(turret, 0, None), "main_force": np.clip(force, 0, None),
            "precompression_force": np.clip(pre, 0, None), "tablet_weight": weight, "ejection_force": eject,
            "ipc_hardness": hard, "vibration": vib, "tablets_produced": produced,
            "_lm": np.array([PRESS_SETUP_MIN, cp["duration"]])}


# --------------------------------------------------------------------------------------
# Batch-level helpers
# --------------------------------------------------------------------------------------
def sublot_trajectories(sub: dict, p: dict, env: dict, seed: int) -> dict[str, Traj]:
    return {
        "granulation": granulation(sub["gran"], p, env, seed),
        "drying": drying(sub["dry"], sub["mill"]["fines"], p, env, seed),
        "milling": milling(sub["mill"], seed),
    }


def batch_trajectories(result: dict, p_lots: list[dict], p2: dict, env: dict, seed: int,
                       sublot_seeds: list[int]) -> dict:
    return {
        "sublots": [sublot_trajectories(s, p, env, ss) for s, p, ss in zip(result["sublots"], p_lots, sublot_seeds)],
        "blending": blending(result["blend"], p2, seed),
        "compression": compression(result["compress"], p2, seed),
    }


# --------------------------------------------------------------------------------------
# Feature extraction for IIoT virtual metrology
# --------------------------------------------------------------------------------------


def sublot_features(tr: dict[str, Traj]) -> dict[str, float]:
    g, d, m = tr["granulation"], tr["drying"], tr["milling"]
    spraying = g["spray_rate"] > 0.3
    dt_g = g["t"][1] - g["t"][0]
    end_mask = (g["chopper_speed"] > 500)
    end_idx = np.where(end_mask)[0]
    tail = end_idx[-int(1.0 / dt_g):] if len(end_idx) else np.arange(len(g["t"]))[-6:]
    dpow = np.gradient(g["impeller_power"], dt_g)
    t_end = d["t"][-1] - COOLDOWN_MIN
    active = d["t"] <= t_end
    plateau = (d["t"] > 3.0) & (d["t"] < 0.45 * t_end)
    final = (d["t"] > t_end - 1.5) & active
    feed = m["mill_load"] > 12
    return {
        "gran_power_end": float(np.mean(g["impeller_power"][tail])),
        "gran_power_peak_slope": float(np.percentile(dpow[spraying], 95)) if spraying.any() else 0.0,
        "gran_temp_rise": float(g["product_temp"][tail].mean() - g["product_temp"][:6].mean()),
        "gran_spray_rate_mean": float(g["spray_rate"][spraying].mean()) if spraying.any() else 0.0,
        "gran_impeller_mean": float(np.mean(g["impeller_speed"][end_mask])) if end_mask.any() else 0.0,
        "gran_liquid_total": float(g["liquid_added"][-1]),
        "dry_time": float(t_end),
        "dry_nir_final": float(np.mean(d["nir_moisture"][final])),
        "dry_bed_plateau": float(np.mean(d["bed_temp"][plateau])) if plateau.any() else float(d["bed_temp"][5]),
        "dry_exhaust_rh_peak": float(np.percentile(d["exhaust_rh"], 95)),
        "dry_inlet_mean": float(np.mean(d["inlet_air_temp"][(d["t"] > 4) & active])),
        "dry_dp_final": float(np.mean(d["filter_dp"][final])),
        "mill_load_mean": float(np.mean(m["mill_load"][feed])) if feed.any() else float(m["mill_load"].mean()),
    }


def to_json(tr: Traj, decimals: int = 3) -> dict:
    out = {}
    for k, v in tr.items():
        arr = np.asarray(v, dtype=float)
        out[k] = [None if not np.isfinite(x) else round(float(x), decimals) for x in arr]
    return out
