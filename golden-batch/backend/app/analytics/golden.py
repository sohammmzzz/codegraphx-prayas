"""Golden batch identification and the three-facet golden fingerprint.

1. Score every batch with the Golden Batch Index (desirability of all CQAs + yield + cycle time).
2. Golden set = right-first-time batches with no recorded deviation whose GBI is in the
   top decile. The single best of them is the *reference* golden batch.
3. Fingerprint — what golden batches have in common, on three facets:
      raw materials   (CMA windows, per sub-lot)
      process         (CPP windows + IPC windows + IIoT golden envelopes)
      quality         (CQA targets actually achieved)
   For every variable: golden 5/25/50/75/95th percentiles vs the whole history,
   a Kolmogorov–Smirnov separation statistic and a robust effect size.
4. Golden recipe = median golden setpoints (the static, one-size-fits-all answer — the
   optimizer later adapts it to each batch's raw materials).
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy import stats

from ..domain.spec import BATCH_IPC, CQAS, ENVIRONMENT, KPIS, MATERIAL_ATTRIBUTES, PARAMETERS, S1_PARAMS, SUBLOT_IPC
from .desirability import score_table

PCTS = [5, 25, 50, 75, 95]


def score_batches(batches: pd.DataFrame) -> pd.DataFrame:
    b = batches.copy()
    keys = [q.key for q in CQAS] + [q.key for q in KPIS]
    sc = score_table({k: b[k].to_numpy(float) for k in keys})
    for k, v in sc.items():
        b[k] = v
    return b


def select_golden(batches: pd.DataFrame, quantile: float) -> dict:
    events = batches["events"].fillna("").astype(str)
    eligible = batches[batches["right_first_time"].astype(bool) & (events == "")]
    thr = float(eligible["gbi"].quantile(quantile))
    golden = eligible[eligible["gbi"] >= thr].sort_values("gbi", ascending=False)
    ref = golden.iloc[0]
    return {"threshold": thr, "quantile": quantile, "count": int(len(golden)),
            "ids": golden["batch_no"].tolist(),
            "reference": {"batch_no": ref["batch_no"], "gbi": float(ref["gbi"]), "date": ref["date"]}}


def _q(x: np.ndarray) -> dict:
    x = x[np.isfinite(x)]
    if len(x) == 0:
        return {f"p{p:02d}": None for p in PCTS}
    return {f"p{p:02d}": float(v) for p, v in zip(PCTS, np.percentile(x, PCTS))}


def _window(key, label, unit, golden: np.ndarray, rest: np.ndarray, allv: np.ndarray, **extra) -> dict:
    iqr = np.subtract(*np.percentile(allv, [75, 25])) or (np.std(allv) or 1.0)
    ks = stats.ks_2samp(golden, rest).statistic if len(golden) > 1 and len(rest) > 1 else 0.0
    return {"key": key, "label": label, "unit": unit, "golden": _q(golden), "all": _q(allv),
            "min": float(np.min(allv)), "max": float(np.max(allv)), "ks": float(ks),
            "effect": float((np.median(golden) - np.median(rest)) / iqr), **extra}


def fingerprint(batches: pd.DataFrame, sublots: pd.DataFrame, golden_ids: list[str]) -> dict:
    gset = set(golden_ids)
    b_g = batches["batch_no"].isin(gset).to_numpy()
    s_g = sublots["batch_no"].isin(gset).to_numpy()

    def win_b(key, label, unit, **extra):
        v = batches[key].to_numpy(float)
        return _window(key, label, unit, v[b_g], v[~b_g], v, **extra)

    def win_s(key, label, unit, **extra):
        v = sublots[key].to_numpy(float)
        return _window(key, label, unit, v[s_g], v[~s_g], v, **extra)

    materials = []
    for m in MATERIAL_ATTRIBUTES:
        extra = {"material": m.material, "spec": [m.spec_min, m.spec_max], "level": "sub-lot" if m.stage == "S1"
                 else "batch"}
        materials.append(win_s(m.key, m.label, m.unit, **extra) if m.stage == "S1"
                         else win_b(m.key, m.label, m.unit, **extra))
    environment = [win_b(e.key, e.label, e.unit) for e in ENVIRONMENT]
    parameters = []
    for p in PARAMETERS:
        extra = {"stage": p.stage, "nominal": p.nominal, "range": [p.min, p.max], "unit_op": p.unit_op}
        parameters.append(win_s(p.key, p.label, p.unit, **extra) if p.stage == "S1"
                          else win_b(p.key, p.label, p.unit, **extra))
    ipc = [win_s(q.key, q.label, q.unit, spec=[q.lsl, q.usl], target=q.target) for q in SUBLOT_IPC]
    batch_ipc = [win_b(s.key, s.label, s.unit) for s in BATCH_IPC]
    quality = [win_b(q.key, q.label, q.unit, spec=[q.lsl, q.usl], target=q.target, kind=q.kind) for q in CQAS]
    kpis = [win_b(q.key, q.label, q.unit, target=q.target) for q in KPIS]
    kpis.append(win_b("gbi", "Golden Batch Index", ""))
    return {"materials": materials, "environment": environment, "parameters": parameters, "ipc": ipc,
            "batch_ipc": batch_ipc, "quality": quality, "kpis": kpis}


def golden_recipe(batches: pd.DataFrame, sublots: pd.DataFrame, golden_ids: list[str]) -> dict:
    gs = sublots[sublots["batch_no"].isin(golden_ids)]
    gb = batches[batches["batch_no"].isin(golden_ids)]
    recipe = {}
    for p in PARAMETERS:
        src = gs if p.key in S1_PARAMS else gb
        v = float(np.median(src[f"sp_{p.key}"]))
        recipe[p.key] = round(round(v / p.step) * p.step, p.decimals)
    return recipe


def capability(values: np.ndarray, lsl, usl) -> float | None:
    mu, sd = float(np.mean(values)), float(np.std(values, ddof=1))
    if sd <= 0:
        return None
    c = []
    if usl is not None:
        c.append((usl - mu) / (3 * sd))
    if lsl is not None:
        c.append((mu - lsl) / (3 * sd))
    return float(min(c)) if c else None


def cqa_statistics(batches: pd.DataFrame, golden_ids: list[str], bins: int = 28) -> list[dict]:
    g = batches["batch_no"].isin(golden_ids).to_numpy()
    rej = ~batches["right_first_time"].astype(bool).to_numpy()
    out = []
    for q in CQAS:
        v = batches[q.key].to_numpy(float)
        lo = min(np.percentile(v, 0.5), q.lsl if q.lsl is not None else np.inf)
        hi = max(np.percentile(v, 99.5), q.usl if q.usl is not None else -np.inf)
        pad = 0.04 * (hi - lo)
        edges = np.linspace(lo - pad, hi + pad, bins + 1)
        vc = np.clip(v, edges[0], edges[-1])
        out.append({
            "key": q.key, "label": q.label, "unit": q.unit, "lsl": q.lsl, "usl": q.usl, "target": q.target,
            "kind": q.kind, "mean": float(v.mean()), "sd": float(v.std(ddof=1)),
            "golden_mean": float(v[g].mean()), "golden_sd": float(v[g].std(ddof=1)),
            "cpk": capability(v, q.lsl, q.usl), "golden_cpk": capability(v[g], q.lsl, q.usl),
            "oos": int(np.sum(batches["oos"].fillna("").str.split(",").apply(lambda x: q.key in x))),
            "hist": {"edges": edges.round(5).tolist(),
                     "all": np.histogram(vc, edges)[0].tolist(),
                     "golden": np.histogram(vc[g], edges)[0].tolist(),
                     "rejected": np.histogram(vc[rej], edges)[0].tolist()},
        })
    return out
