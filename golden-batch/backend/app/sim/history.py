"""Two years of manufacturing history for the golden-batch analysis.

What the generator reproduces (because real plant data looks like this):

* Master batch record (MBR) evolution — v1.0 until Nov-2025, then v1.1 (cooler dryer,
  shorter lubrication) after an impurity/dissolution CAPA.
* A design-of-experiments campaign (Mar–Apr 2025) that deliberately spreads the
  setpoints — invaluable for the ML model, exactly like a process-characterisation study.
* Routine production with operator fine-tuning, occasional deliberate adjustments and
  rule-of-thumb compensations (wet MCC -> less binder, humid day -> hotter dryer).
* Operator feedback between sub-lots (lot A wet -> raise inlet temperature for B, C).
* Raw-material lot genealogy: lots are consumed sequentially, so the three sub-lots of
  one batch can be made from different API / MCC lots.
* Equipment events: nozzle blockage, heater degradation, fan degradation; punch wear.
* Seasonal humidity (monsoon) affecting drying and moisture-sensitive attributes.
"""
from __future__ import annotations

import datetime as dt

import numpy as np
import pandas as pd

from ..analytics.desirability import oos_list
from ..domain.spec import PARAM_BY_KEY, PARAMETERS, S1_MATERIALS, S1_PARAMS, S2_PARAMS, SUBLOT_IDS
from . import iiot
from .process import finish_batch, run_sublot
from .rawmaterials import LotFactory, LotInventory, ambient_rh

MBR_V10 = {p.key: p.nominal for p in PARAMETERS} | {"inlet_air_temp": 70.0, "blend_time": 8.0}
MBR_V11 = {p.key: p.nominal for p in PARAMETERS}
MBR_V11_START = dt.date(2025, 12, 1)
DOE_WINDOW = (dt.date(2025, 3, 3), dt.date(2025, 4, 26))
SHUTDOWNS = [((12, 23), (12, 31)), ((1, 1), (1, 1)), ((5, 1), (5, 7))]

EXEC_NOISE = {  # as-executed vs setpoint: (multiplicative sd, additive sd)
    "binder_liquid": (0.003, 0.0), "spray_rate": (0.015, 0.0), "impeller_speed": (0.0, 0.6),
    "wet_massing_time": (0.0, 0.05), "inlet_air_temp": (0.0, 0.4), "airflow": (0.01, 0.0),
    "blend_time": (0.0, 0.03), "blender_speed": (0.0, 0.05), "compression_force": (0.008, 0.0),
    "turret_speed": (0.0, 0.2),
}


def production_days(start: dt.date, end: dt.date) -> list[dt.date]:
    days, d = [], start
    while d <= end:
        shut = any((m0, d0) <= (d.month, d.day) <= (m1, d1) for (m0, d0), (m1, d1) in SHUTDOWNS)
        if d.weekday() < 6 and not shut:
            days.append(d)
        d += dt.timedelta(days=1)
    return days


def clip_param(key: str, v: float) -> float:
    p = PARAM_BY_KEY[key]
    v = float(np.clip(v, p.min, p.max))
    return round(round(v / p.step) * p.step, p.decimals)


def mbr_for(day: dt.date) -> tuple[str, dict]:
    return ("v1.1", MBR_V11) if day >= MBR_V11_START else ("v1.0", MBR_V10)


def latin_hypercube(n: int, k: int, rng: np.random.Generator) -> np.ndarray:
    """n x k samples in [-1, 1] with one sample per stratum per dimension."""
    u = (np.arange(n)[:, None] + rng.random((n, k))) / n
    for j in range(k):
        u[:, j] = rng.permutation(u[:, j])
    return 2 * u - 1


def execute(sp: dict, rng: np.random.Generator) -> dict:
    out = {}
    for k, v in sp.items():
        mul, add = EXEC_NOISE[k]
        out[k] = float(v * (1 + rng.normal(0, mul)) + rng.normal(0, add)) if (mul or add) else float(v)
    return out


def generate_history(seed: int, start: str, end: str) -> dict[str, pd.DataFrame]:
    rng = np.random.default_rng(seed)
    factory = LotFactory(np.random.default_rng(seed + 1))
    inv = LotInventory(factory)
    days = production_days(dt.date.fromisoformat(start), dt.date.fromisoformat(end))
    doe_days = [d for d in days if DOE_WINDOW[0] <= d <= DOE_WINDOW[1]]
    doe = latin_hypercube(len(doe_days), len(PARAMETERS), rng)
    doe_i = 0

    batch_rows, sub_rows, lots = [], [], {}
    month_seq: dict[str, int] = {}
    wear_count, refurb_at = 0, int(rng.integers(80, 100))

    for day in days:
        ym = day.strftime("%y%m")
        month_seq[ym] = month_seq.get(ym, 0) + 1
        batch_no = f"PCM-{ym}-{month_seq[ym]:03d}"
        mbr_ver, mbr = mbr_for(day)
        rh = ambient_rh(day, rng)
        wear_count += 1
        if wear_count > refurb_at:
            wear_count, refurb_at = 0, int(rng.integers(80, 100))
        env = {"ambient_rh": rh, "tooling_wear": wear_count / 90.0}

        # ---- raw materials (genealogy) ----
        rm_lots, lot_ids = [], []
        for _ in SUBLOT_IDS:
            api, mcc, pvp = inv.take("api", day), inv.take("mcc", day), inv.take("pvp", day)
            for lot, kind in ((api, "API"), (mcc, "MCC"), (pvp, "PVP")):
                lots.setdefault(lot["lot_id"], {"material": kind, "first_used": day.isoformat(), **lot})
            rm_lots.append({k: v for src in (api, mcc, pvp) for k, v in src.items() if k in S1_MATERIALS})
            lot_ids.append({"api_lot": api["lot_id"], "api_supplier": api["supplier"], "mcc_lot": mcc["lot_id"],
                            "pvp_lot": pvp["lot_id"]})
        mgst = inv.take("mgst", day)
        lots.setdefault(mgst["lot_id"], {"material": "MGS", "first_used": day.isoformat(), **mgst})
        rm2 = {"mgst_ssa": mgst["mgst_ssa"]}

        # ---- batch recipe (setpoints) ----
        if doe_days and DOE_WINDOW[0] <= day <= DOE_WINDOW[1]:
            campaign = "DoE 2025-Q1"
            sp = {p.key: clip_param(p.key, MBR_V10[p.key] + doe[doe_i, j] * 0.25 * p.span)
                  for j, p in enumerate(PARAMETERS)}
            doe_i += 1
        else:
            campaign = "Routine"
            sp = {p.key: mbr[p.key] + rng.normal(0, 0.035 * p.span) for p in PARAMETERS}
            if rng.random() < 0.22:
                for key in rng.choice([p.key for p in PARAMETERS], size=int(rng.integers(1, 3)), replace=False):
                    p = PARAM_BY_KEY[key]
                    sp[key] += rng.choice([-1, 1]) * rng.uniform(0.08, 0.25) * p.span
            mcc_mean = float(np.mean([r["mcc_moisture"] for r in rm_lots]))
            if rng.random() < 0.4:
                sp["binder_liquid"] -= 0.6 * (mcc_mean - 4.5)
            if rng.random() < 0.5:
                sp["inlet_air_temp"] += 0.15 * (rh - 45.0)
            sp = {k: clip_param(k, v) for k, v in sp.items()}

        batch_seed = int(rng.integers(1, 2**31 - 1))
        sub_seeds = [int(rng.integers(1, 2**31 - 1)) for _ in SUBLOT_IDS]
        sp1 = {k: sp[k] for k in S1_PARAMS}
        subs, p_actual, sub_events = [], [], []
        for i, lot in enumerate(SUBLOT_IDS):
            act = execute(sp1, rng)
            ev = []
            if rng.random() < 0.03:
                f = rng.uniform(0.65, 0.8)
                act["spray_rate"] *= f
                ev.append(f"Spray nozzle partial blockage: spray rate -{(1 - f) * 100:.0f}%")
            if rng.random() < 0.025:
                drop = rng.uniform(5, 9)
                act["inlet_air_temp"] -= drop
                ev.append(f"Dryer heater degradation: inlet air -{drop:.1f} °C")
            if rng.random() < 0.015:
                f = rng.uniform(0.8, 0.88)
                act["airflow"] *= f
                ev.append(f"Dryer fan degradation: airflow -{(1 - f) * 100:.0f}%")
            res = run_sublot(rm_lots[i], act, env, sub_seeds[i])
            subs.append(res)
            p_actual.append(act)
            sub_events.append(ev)
            sub_rows.append(_sublot_row(batch_no, lot, day, sub_seeds[i], lot_ids[i], rm_lots[i], env, sp1, act,
                                        res, ev))
            # operator feedback for the remaining sub-lots
            if campaign == "Routine" and i < 2:
                if res["ipc"]["granule_lod"] > 2.35 and rng.random() < 0.6:
                    sp1 = sp1 | {"inlet_air_temp": clip_param("inlet_air_temp", sp1["inlet_air_temp"] + 4)}
                if res["ipc"]["fines_pct"] > 16 and rng.random() < 0.5:
                    sp1 = sp1 | {"binder_liquid": clip_param("binder_liquid", sp1["binder_liquid"] + 1.0)}

        sp2 = {k: sp[k] for k in S2_PARAMS}
        act2 = execute(sp2, rng)
        result = finish_batch(subs, rm_lots, rm2, act2, env, batch_seed)
        start_ts = dt.datetime.combine(day, dt.time(6, 0)) + dt.timedelta(minutes=float(rng.uniform(0, 60)))
        batch_rows.append(_batch_row(batch_no, day, start_ts, campaign, mbr_ver, batch_seed, sub_seeds, mgst, rm_lots,
                                     env, sp2, act2, result, sub_events))

    lots_df = pd.DataFrame(list(lots.values()))
    return {"batches": pd.DataFrame(batch_rows), "sublots": pd.DataFrame(sub_rows), "lots": lots_df}


def _sublot_row(batch_no, lot, day, seed, ids, rm, env, sp, act, res, events) -> dict:
    feats = iiot.sublot_features(iiot.sublot_trajectories(res, act, env, seed))
    row = {"batch_no": batch_no, "sublot_id": f"{batch_no}-{lot}", "lot": lot, "date": day.isoformat(),
           "seed": seed, **ids, **rm, "ambient_rh": env["ambient_rh"]}
    row |= {f"sp_{k}": v for k, v in sp.items()}
    row |= {k: v for k, v in act.items()}
    row |= res["ipc"]
    row |= {f"true_{k}": v for k, v in res["truth"].items()}
    row |= feats
    row["events"] = "; ".join(events)
    return row


def _batch_row(batch_no, day, start_ts, campaign, mbr_ver, seed, sub_seeds, mgst, rm_lots, env, sp2, act2, result,
               sub_events) -> dict:
    cqa, kpi = result["cqa"], result["kpi"]
    end_ts = start_ts + dt.timedelta(hours=kpi["cycle_time"])
    oos = oos_list(cqa)
    events = [f"Sub-lot {lot}: {e}" for lot, evs in zip(SUBLOT_IDS, sub_events) for e in evs]
    row = {
        "batch_no": batch_no, "date": day.isoformat(), "start": start_ts.isoformat(timespec="minutes"),
        "end": end_ts.isoformat(timespec="minutes"), "campaign": campaign, "mbr_version": mbr_ver, "seed": seed,
        "sublot_seeds": ",".join(str(s) for s in sub_seeds), "mgst_lot": mgst["lot_id"], "mgst_ssa": mgst["mgst_ssa"],
        "ambient_rh": env["ambient_rh"], "true_tooling_wear": env["tooling_wear"],
    }
    for k in S1_MATERIALS:
        row[f"{k}_mean"] = float(np.mean([r[k] for r in rm_lots]))
    row |= {f"sp_{k}": v for k, v in sp2.items()}
    row |= act2
    row |= result["batch_ipc"]
    row |= {f"true_{k}": v for k, v in result["combined"].items()}
    row |= cqa
    row |= kpi
    row["oos"] = ",".join(oos)
    row["status"] = "Released" if not oos else "Rejected"
    row["events"] = "; ".join(events)
    return row
