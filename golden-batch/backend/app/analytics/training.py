"""Train, validate and package the hierarchical quality model.

Validation is *chronological*: the last 20% of batches (by start date) are held out,
which is how the model would actually be used — trained on the past, applied to the
future (including recipe changes and raw-material drift it has not seen).
"""
from __future__ import annotations

import numpy as np
import pandas as pd
from scipy.stats import spearmanr
from sklearn.metrics import mean_absolute_error, r2_score, roc_auc_score

from ..domain.spec import CQA_KEYS, S1_MATERIALS, S1_PARAMS, S2_PARAMS
from .features import (S1_FEATURES, S1_TARGETS, S2_FEATURES, S2_TARGETS, VM_FEATURES, VM_TARGETS, s1_frame,
                       s2_frame)
from .models import HierarchicalModel, Support, _metrics, outcome, refit, select_and_fit


def batch_context_arrays(batches: pd.DataFrame, sublots: pd.DataFrame, use_setpoints: bool = False) -> dict:
    """Vectorised inputs (one row per batch) for HierarchicalModel.predict_rows."""
    b = batches.reset_index(drop=True)
    by = sublots.set_index(["batch_no", "lot"])
    rm_lots, p_lots = [], []
    for lot in ("A", "B", "C"):
        rows = by.loc[[(bn, lot) for bn in b["batch_no"]]]
        rm_lots.append({k: rows[k].to_numpy(float) for k in S1_MATERIALS})
        p_lots.append({k: rows[f"sp_{k}" if use_setpoints else k].to_numpy(float) for k in S1_PARAMS})
    return {
        "rm_lots": rm_lots,
        "rm2": {"mgst_ssa": b["mgst_ssa"].to_numpy(float)},
        "env": {"ambient_rh": b["ambient_rh"].to_numpy(float)},
        "p_lots": p_lots,
        "p2": {k: b[f"sp_{k}" if use_setpoints else k].to_numpy(float) for k in S2_PARAMS},
        "n": len(b),
    }


def _stage_card(res: dict) -> dict:
    return {t: {"algorithm": r["algorithm"], "cv_rmse": r["cv_rmse"], "test": r["test"],
                "baseline_rmse": r["baseline_rmse"], "sigma": r["sigma"]} for t, r in res.items()}


def train(batches: pd.DataFrame, sublots: pd.DataFrame, test_frac: float = 0.2, seed: int = 0):
    b = batches.sort_values("start").reset_index(drop=True)
    n_test = int(round(len(b) * test_frac))
    b_tr, b_te = b.iloc[:-n_test], b.iloc[-n_test:]
    s_tr = sublots[sublots["batch_no"].isin(b_tr["batch_no"])]
    s_te = sublots[sublots["batch_no"].isin(b_te["batch_no"])]

    r1 = select_and_fit(s1_frame(s_tr).values, s_tr[S1_TARGETS], s1_frame(s_te).values, s_te[S1_TARGETS],
                        S1_TARGETS, seed)
    rv = select_and_fit(s_tr[VM_FEATURES].to_numpy(float), s_tr[VM_TARGETS], s_te[VM_FEATURES].to_numpy(float),
                        s_te[VM_TARGETS], VM_TARGETS, seed)
    F2 = s2_frame(b, sublots)
    r2 = select_and_fit(F2.loc[b_tr["batch_no"]].values, b_tr.set_index("batch_no")[S2_TARGETS],
                        F2.loc[b_te["batch_no"]].values, b_te.set_index("batch_no")[S2_TARGETS], S2_TARGETS, seed)

    # ---- chained (pre-batch) evaluation on the held-out period ----
    m = HierarchicalModel()
    m.s1 = {t: r["estimator"] for t, r in r1.items()}
    m.s2 = {t: r["estimator"] for t, r in r2.items()}
    m.sigma["s1"] = {t: r["sigma"] for t, r in r1.items()}
    m.sigma["s2"] = {t: r["sigma"] for t, r in r2.items()}
    m.sigma["chain"] = dict(m.sigma["s2"])
    ctx = batch_context_arrays(b_te, sublots)
    pred = m.predict_rows(ctx["rm_lots"], ctx["rm2"], ctx["env"], ctx["p_lots"], ctx["p2"], n=ctx["n"])
    chain, sigma_chain = {}, {}
    for t in S2_TARGETS:
        y = b_te[t].to_numpy(float)
        chain[t] = _metrics(y, pred["mu"][t])
        sigma_chain[t] = float(np.std(y - pred["mu"][t]))
    m.sigma["chain"] = sigma_chain
    m.algorithms = {"s1": {t: r["algorithm"] for t, r in r1.items()},
                    "s2": {t: r["algorithm"] for t, r in r2.items()}}
    m.support_s1 = Support().fit(s1_frame(s_tr).values)
    m.support_s2 = Support().fit(F2.loc[b_tr["batch_no"]].values)
    oc = outcome(pred["mu"], m.sigma["chain"])
    gbi_true = b_te["gbi"].to_numpy(float)
    rft_true = b_te["right_first_time"].to_numpy(bool)
    rejected = ~rft_true
    pred_reject = oc["p_in_spec"] < 0.5
    gbi_card = {
        "r2_released": float(r2_score(gbi_true[rft_true], oc["gbi"][rft_true])) if rft_true.sum() > 2 else None,
        "spearman": float(spearmanr(gbi_true, oc["gbi_soft"]).statistic),
        "mae_released": float(mean_absolute_error(gbi_true[rft_true], oc["gbi"][rft_true])),
    }
    rft_card = {
        "n_rejected": int(rejected.sum()), "n_test": int(len(b_te)),
        "accuracy": float(np.mean(pred_reject == rejected)),
        "recall_rejected": float(np.mean(pred_reject[rejected])) if rejected.any() else None,
        "precision_rejected": float(np.mean(rejected[pred_reject])) if pred_reject.any() else None,
        "auc": float(roc_auc_score(rejected, 1 - oc["p_in_spec"])) if 0 < rejected.sum() < len(rejected) else None,
    }

    scatter = {
        "stage2": {t: {"actual": b_te[t].round(4).tolist(), "pred": np.round(r2[t]["test_pred"], 4).tolist()}
                   for t in S2_TARGETS},
        "chain": {t: {"actual": b_te[t].round(4).tolist(), "pred": np.round(pred["mu"][t], 4).tolist()}
                  for t in S2_TARGETS},
        "stage1": {t: {"actual": s_te[t].round(4).tolist()[:300], "pred": np.round(r1[t]["test_pred"], 4).tolist()[:300]}
                   for t in S1_TARGETS},
        "vm": {t: {"actual": s_te[t].round(4).tolist()[:300], "pred": np.round(rv[t]["test_pred"], 4).tolist()[:300]}
               for t in VM_TARGETS},
        "gbi": {"actual": np.round(gbi_true, 3).tolist(), "pred": np.round(oc["gbi_soft"], 3).tolist(),
                "batch_no": b_te["batch_no"].tolist()},
    }

    # ---- final model: refit chosen algorithms on all data ----
    final = HierarchicalModel()
    X1_all, X2_all = s1_frame(sublots).values, F2.loc[b["batch_no"]].values
    final.s1 = {t: refit(r1[t]["algorithm"], X1_all, sublots[t].to_numpy(float)) for t in S1_TARGETS}
    final.vm = {t: refit(rv[t]["algorithm"], sublots[VM_FEATURES].to_numpy(float), sublots[t].to_numpy(float))
                for t in VM_TARGETS}
    b_idx = b.set_index("batch_no")
    final.s2 = {t: refit(r2[t]["algorithm"], X2_all, b_idx.loc[F2.loc[b["batch_no"]].index, t].to_numpy(float))
                for t in S2_TARGETS}
    final.sigma = {"s1": m.sigma["s1"], "s2": m.sigma["s2"], "chain": sigma_chain,
                   "vm": {t: r["sigma"] for t, r in rv.items()}}
    final.algorithms = {"s1": {t: r["algorithm"] for t, r in r1.items()},
                        "s2": {t: r["algorithm"] for t, r in r2.items()},
                        "vm": {t: r["algorithm"] for t, r in rv.items()}}
    final.support_s1 = Support().fit(X1_all)
    final.support_s2 = Support().fit(X2_all)

    card = {
        "split": {"train_batches": int(len(b_tr)), "test_batches": int(len(b_te)),
                  "train_period": [b_tr["date"].iloc[0], b_tr["date"].iloc[-1]],
                  "test_period": [b_te["date"].iloc[0], b_te["date"].iloc[-1]],
                  "train_sublots": int(len(s_tr)), "test_sublots": int(len(s_te))},
        "features": {"stage1": S1_FEATURES, "stage2": S2_FEATURES, "vm": VM_FEATURES},
        "stage1": _stage_card(r1), "stage2": _stage_card(r2), "vm": _stage_card(rv),
        "chain": {t: chain[t] | {"sigma": sigma_chain[t]} for t in S2_TARGETS},
        "gbi": gbi_card, "rft": rft_card, "scatter": scatter,
        "cqa_keys": list(CQA_KEYS),
    }
    return final, card, m


def summarize_card(card: dict) -> str:
    lines = []
    for stage in ("stage1", "vm", "stage2"):
        for t, r in card[stage].items():
            lines.append(f"{stage:7s} {t:22s} {r['algorithm']:18s} R2={r['test']['r2']:.3f} "
                         f"RMSE={r['test']['rmse']:.4g} (baseline {r['baseline_rmse']:.4g})")
    for t, r in card["chain"].items():
        lines.append(f"chain   {t:22s} R2={r['r2']:.3f} RMSE={r['rmse']:.4g}")
    lines.append(f"GBI {card['gbi']}  RFT {card['rft']}")
    return "\n".join(lines)
