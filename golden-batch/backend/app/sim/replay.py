"""Deterministic replay of recorded batches (and counterfactual "what-if" re-runs).

Because every random draw in the simulator is keyed by (seed, step), replaying a
historical batch with its recorded raw materials, as-executed parameters and seeds
reproduces it exactly — including its IIoT trajectories, which therefore never need
to be stored. Replaying with *different* setpoints but the same seeds and the same
execution deviations (nozzle blockages, heater faults ...) gives a fair counterfactual.
"""
from __future__ import annotations

from typing import Any

from ..domain.spec import S1_MATERIALS, S1_PARAMS, S2_PARAMS, SUBLOT_IDS
from . import iiot
from .process import finish_batch, run_sublot


def batch_inputs(batch: dict, subs: list[dict]) -> dict[str, Any]:
    subs = sorted(subs, key=lambda r: r["lot"])
    return {
        "batch_no": batch["batch_no"],
        "rm_lots": [{k: float(r[k]) for k in S1_MATERIALS} for r in subs],
        "rm2": {"mgst_ssa": float(batch["mgst_ssa"])},
        "env": {"ambient_rh": float(batch["ambient_rh"]), "tooling_wear": float(batch.get("true_tooling_wear", 0.0))},
        "p_lots": [{k: float(r[k]) for k in S1_PARAMS} for r in subs],
        "sp_lots": [{k: float(r[f"sp_{k}"]) for k in S1_PARAMS} for r in subs],
        "p2": {k: float(batch[k]) for k in S2_PARAMS},
        "sp2": {k: float(batch[f"sp_{k}"]) for k in S2_PARAMS},
        "seed": int(batch["seed"]),
        "sublot_seeds": [int(s) for s in str(batch["sublot_seeds"]).split(",")],
    }


def deviations(inp: dict) -> tuple[list[dict], dict]:
    """As-executed minus setpoint, per sub-lot and for Stage 2 (execution noise + equipment events)."""
    d1 = [{k: a[k] - s[k] for k in S1_PARAMS} for a, s in zip(inp["p_lots"], inp["sp_lots"])]
    d2 = {k: inp["p2"][k] - inp["sp2"][k] for k in S2_PARAMS}
    return d1, d2


def run(inp: dict, p_lots: list[dict] | None = None, p2: dict | None = None, trajectories: bool = False) -> dict:
    p_lots = p_lots or inp["p_lots"]
    p2 = p2 or inp["p2"]
    subs = [run_sublot(rm, p, inp["env"], s) for rm, p, s in zip(inp["rm_lots"], p_lots, inp["sublot_seeds"])]
    result = finish_batch(subs, inp["rm_lots"], inp["rm2"], p2, inp["env"], inp["seed"])
    if trajectories:
        result["trajectories"] = iiot.batch_trajectories(result, p_lots, p2, inp["env"], inp["seed"],
                                                         inp["sublot_seeds"])
    return result


def counterfactual(inp: dict, sp1: dict | list[dict], sp2: dict) -> dict:
    """Run the batch with new *setpoints*, keeping its execution deviations and luck."""
    d1, d2 = deviations(inp)
    sp_lots = sp1 if isinstance(sp1, list) else [sp1] * len(SUBLOT_IDS)
    p_lots = [{k: sp[k] + d[k] for k in S1_PARAMS} for sp, d in zip(sp_lots, d1)]
    p2 = {k: sp2[k] + d2[k] for k in S2_PARAMS}
    return run(inp, p_lots, p2)
