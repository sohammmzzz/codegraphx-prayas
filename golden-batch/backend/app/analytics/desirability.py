"""Derringer–Suich desirability functions and the Golden Batch Index (GBI).

Each CQA/KPI y is mapped to d(y) in [0, 1]:

  target-is-best   d = (y-L)/(T-L) for L<=y<=T,  (U-y)/(U-T) for T<=y<=U, 0 outside
  larger-is-better d = (y-L)/(T-L) for L<=y<=T,  1 above T, 0 below L
  smaller-is-better d = (U-y)/(U-T) for T<=y<=U, 1 below T, 0 above U

Overall quality desirability D_q is the weighted geometric mean of the CQA
desirabilities, so a single out-of-spec CQA drives the batch to D_q = 0 — a golden
batch must be *right first time* on every attribute.

    GBI = 100 * D_q^0.8 * D_ops^0.2      (D_ops = geometric mean of yield & cycle-time d)

`soft=True` returns a strictly positive, smoothly decaying version used by the
optimizer so that it still gets a gradient when a candidate is out of spec.
"""
from __future__ import annotations

import numpy as np

from ..domain.spec import CQAS, KPIS, QUALITY_WEIGHT, QualityAttribute

EPS = 1e-4


SOFT_FLOOR = 0.02


def desirability(q: QualityAttribute, y, soft: bool = False):
    y = np.asarray(y, dtype=float)
    d_raw = np.ones_like(y)  # unclipped linear desirability (negative outside the anchors)
    lo, hi, t = q.d_low, q.d_high, q.target
    if q.kind in ("target", "max") and lo is not None:
        d_raw = np.where(y < t, (y - lo) / (t - lo), d_raw)
    if q.kind in ("target", "min") and hi is not None:
        d_raw = np.where(y > t, (hi - y) / (hi - t), d_raw)
    if soft:
        # continuous at the spec limit (value SOFT_FLOOR), exponential tail outside it
        inside = SOFT_FLOOR + (1 - SOFT_FLOOR) * np.clip(d_raw, 0.0, 1.0)
        outside = SOFT_FLOOR * np.exp(4.0 * np.minimum(d_raw, 0.0))
        return np.clip(np.where(d_raw >= 0, inside, outside), EPS, 1.0)
    return np.clip(d_raw, 0.0, 1.0)


def in_spec(q: QualityAttribute, y) -> np.ndarray:
    y = np.asarray(y, dtype=float)
    ok = np.ones_like(y, dtype=bool)
    if q.lsl is not None:
        ok &= y >= q.lsl
    if q.usl is not None:
        ok &= y <= q.usl
    return ok


def _weighted_log_mean(ds: list[np.ndarray], weights: list[float]) -> np.ndarray:
    w = np.asarray(weights, dtype=float)
    stack = np.stack([np.log(np.clip(d, 1e-12, 1.0)) for d in ds], axis=0)
    return np.tensordot(w, stack, axes=1) / w.sum()


def score_table(values: dict[str, np.ndarray], soft: bool = False) -> dict[str, np.ndarray]:
    """Vectorised scoring.

    values: mapping of CQA/KPI key -> array of values (same length)
    returns: d_<key> for each, D_quality, D_ops, gbi, right_first_time
    """
    out: dict[str, np.ndarray] = {}
    dq, wq = [], []
    for q in CQAS:
        d = desirability(q, values[q.key], soft=soft)
        out[f"d_{q.key}"] = d
        dq.append(d)
        wq.append(q.weight)
    dk, wk = [], []
    for q in KPIS:
        if q.key in values:
            d = desirability(q, values[q.key], soft=soft)
            out[f"d_{q.key}"] = d
            dk.append(d)
            wk.append(q.weight)
    log_q = _weighted_log_mean(dq, wq)
    out["D_quality"] = np.exp(log_q)
    if dk:
        log_k = _weighted_log_mean(dk, wk)
        out["D_ops"] = np.exp(log_k)
        out["gbi"] = 100.0 * np.exp(QUALITY_WEIGHT * log_q + (1 - QUALITY_WEIGHT) * log_k)
    else:
        out["gbi"] = 100.0 * np.exp(log_q)
    rft = np.ones_like(out["D_quality"], dtype=bool)
    for q in CQAS:
        rft &= in_spec(q, values[q.key])
    out["right_first_time"] = rft
    if not soft:
        out["gbi"] = np.where(rft, out["gbi"], 0.0)
    return out


def score_one(values: dict[str, float], soft: bool = False) -> dict:
    res = score_table({k: np.atleast_1d(v) for k, v in values.items()}, soft=soft)
    return {k: (bool(v[0]) if v.dtype == bool else float(v[0])) for k, v in res.items()}


def oos_list(values: dict[str, float]) -> list[str]:
    return [q.key for q in CQAS if not bool(in_spec(q, values[q.key]))]
