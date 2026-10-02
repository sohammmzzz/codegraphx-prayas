"""Explainability and validation artefacts for the analysis dashboard.

* Drivers           — permutation sensitivity of the predicted GBI (and each CQA) to every
                      raw-material attribute, the humidity and every CPP.
* Response curves   — partial dependence of predicted GBI / CQAs on each tunable parameter
                      (averaged over recent batches), with the golden window overlaid.
* Correlations      — Spearman rank correlation of batch-level inputs vs outputs.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from ..domain.spec import (CQA_KEYS, MATERIAL_BY_KEY, PARAM_BY_KEY, PARAMETERS, S1_MATERIALS, S1_PARAMS, S2_PARAMS,
                           SUBLOT_IPC_KEYS)
from .models import HierarchicalModel, outcome
from .training import batch_context_arrays


def _predict(model: HierarchicalModel, ctx: dict) -> dict:
    pred = model.predict_rows(ctx["rm_lots"], ctx["rm2"], ctx["env"], ctx["p_lots"], ctx["p2"], n=ctx["n"])
    return pred | {"oc": outcome(pred["mu"], pred["sigma"])}


def _tile(ctx: dict, reps: int) -> dict:
    t = lambda d: {k: np.tile(np.asarray(v), reps) for k, v in d.items()}  # noqa: E731
    return {"rm_lots": [t(x) for x in ctx["rm_lots"]], "rm2": t(ctx["rm2"]), "env": t(ctx["env"]),
            "p_lots": [t(x) for x in ctx["p_lots"]], "p2": t(ctx["p2"]), "n": ctx["n"] * reps}


def drivers(model: HierarchicalModel, batches: pd.DataFrame, sublots: pd.DataFrame, n: int = 250,
            seed: int = 0) -> list[dict]:
    rng = np.random.default_rng(seed)
    b = batches.sample(min(n, len(batches)), random_state=seed)
    ctx = batch_context_arrays(b, sublots)
    base = _predict(model, ctx)
    sd_cqa = {k: float(batches[k].std()) for k in CQA_KEYS}
    out = []
    variables = ([("material", k) for k in S1_MATERIALS] + [("material", "mgst_ssa"), ("environment", "ambient_rh")]
                 + [("parameter", p.key) for p in PARAMETERS])
    for group, key in variables:
        perm = rng.permutation(ctx["n"])
        c = {"rm_lots": [dict(x) for x in ctx["rm_lots"]], "rm2": dict(ctx["rm2"]), "env": dict(ctx["env"]),
             "p_lots": [dict(x) for x in ctx["p_lots"]], "p2": dict(ctx["p2"]), "n": ctx["n"]}
        if key in S1_MATERIALS:
            for lot in c["rm_lots"]:
                lot[key] = lot[key][perm]
        elif key in S1_PARAMS:
            for lot in c["p_lots"]:
                lot[key] = lot[key][perm]
        elif key in S2_PARAMS:
            c["p2"][key] = c["p2"][key][perm]
        elif key == "mgst_ssa":
            c["rm2"][key] = c["rm2"][key][perm]
        else:
            c["env"][key] = c["env"][key][perm]
        alt = _predict(model, c)
        per_cqa = {k: float(np.mean(np.abs(alt["mu"][k] - base["mu"][k])) / sd_cqa[k]) for k in CQA_KEYS}
        meta = PARAM_BY_KEY.get(key) or MATERIAL_BY_KEY.get(key)
        label = meta.label if meta else "Process air humidity"
        out.append({"key": key, "label": label, "group": group,
                    "stage": getattr(meta, "stage", "S1"),
                    "importance": float(np.mean(np.abs(alt["oc"]["gbi_soft"] - base["oc"]["gbi_soft"]))),
                    "per_cqa": per_cqa})
    out.sort(key=lambda r: -r["importance"])
    return out


def response_curves(model: HierarchicalModel, batches: pd.DataFrame, sublots: pd.DataFrame, golden_recipe: dict,
                    n_ctx: int = 60, grid: int = 21) -> list[dict]:
    """Partial dependence around the *golden recipe*, averaged over recent raw-material contexts."""
    b = batches.sort_values("start").tail(n_ctx)
    ctx = batch_context_arrays(b, sublots)
    for lot in ctx["p_lots"]:
        for k in S1_PARAMS:
            lot[k] = np.full(ctx["n"], golden_recipe[k])
    for k in S2_PARAMS:
        ctx["p2"][k] = np.full(ctx["n"], golden_recipe[k])
    out = []
    for p in PARAMETERS:
        xs = np.linspace(p.min, p.max, grid)
        big = _tile(ctx, grid)
        vals = np.repeat(xs, ctx["n"])
        if p.key in S1_PARAMS:
            for lot in big["p_lots"]:
                lot[p.key] = vals
        else:
            big["p2"][p.key] = vals
        res = _predict(model, big)
        shape = (grid, ctx["n"])
        curve = {"key": p.key, "label": p.label, "unit": p.unit, "stage": p.stage, "x": xs.round(4).tolist(),
                 "gbi": res["oc"]["gbi_soft"].reshape(shape).mean(1).round(3).tolist(),
                 "p_in_spec": res["oc"]["p_in_spec"].reshape(shape).mean(1).round(4).tolist(),
                 "cqa": {k: res["mu"][k].reshape(shape).mean(1).round(4).tolist() for k in CQA_KEYS},
                 "golden_value": golden_recipe[p.key], "nominal": p.nominal}
        out.append(curve)
    return out


def correlations(batches: pd.DataFrame, sublots: pd.DataFrame) -> dict:
    g = sublots.groupby("batch_no")
    df = batches.set_index("batch_no")
    rows = {}
    for k in S1_MATERIALS:
        rows[k] = g[k].mean()
    rows["mgst_ssa"] = df["mgst_ssa"]
    rows["ambient_rh"] = df["ambient_rh"]
    for k in S1_PARAMS:
        rows[k] = g[k].mean()
    for k in S2_PARAMS:
        rows[k] = df[k]
    for k in SUBLOT_IPC_KEYS:
        rows[k] = g[k].mean()
    X = pd.DataFrame(rows)
    Y = df[[*CQA_KEYS, "batch_yield", "cycle_time", "gbi"]]
    joined = X.join(Y)
    corr = joined.corr(method="spearman").loc[X.columns, Y.columns]
    return {"rows": list(X.columns), "cols": list(Y.columns), "values": corr.round(3).values.tolist()}
