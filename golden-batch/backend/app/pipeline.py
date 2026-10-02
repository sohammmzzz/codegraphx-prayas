"""End-to-end build: data -> golden-batch analysis -> models -> validation -> artifacts.

    python -m app.pipeline            # full build (~5 min)
    python -m app.pipeline --fast     # smaller backtest, for CI / quick iteration

Outputs
    data/batches.csv, data/sublots.csv, data/lots.csv      the historical database
    artifacts/model.joblib                                  hierarchical model + optimizer support
    artifacts/monitors.joblib                               golden T²/SPE phase monitors
    artifacts/analysis.json                                 golden fingerprint, insights, backtest
    artifacts/envelopes.json                                golden IIoT envelopes per phase/signal
    artifacts/model_card.json                               model selection & validation report
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import time

import joblib
import numpy as np
import pandas as pd

from . import config
from .analytics import golden as gold
from .analytics.desirability import score_one
from .analytics.insights import correlations, drivers, response_curves
from .analytics.monitoring import MONITOR_INPUTS, MONITORED, PhaseMonitor, align, envelope, phase_inputs
from .analytics.optimizer import RecipeOptimizer, context_from_batch
from .analytics.training import summarize_card, train
from .domain.spec import CQA_KEYS, S1_PARAMS, S2_PARAMS
from .sim import replay
from .sim.history import generate_history


def log(msg: str) -> None:
    print(f"[{dt.datetime.now():%H:%M:%S}] {msg}", flush=True)


def _sub_rows(sublots: pd.DataFrame) -> dict[str, list[dict]]:
    return {bn: g.to_dict("records") for bn, g in sublots.groupby("batch_no")}


def _replayed(batches: pd.DataFrame, subs: dict, bn: str):
    rec = batches.loc[bn].to_dict() | {"batch_no": bn}
    return rec, replay.run(replay.batch_inputs(rec, subs[bn]), trajectories=True)["trajectories"]


def build_envelopes(batches: pd.DataFrame, sublots: pd.DataFrame, golden_ids: list[str], n_reference: int = 360,
                    seed: int = 0):
    """Golden envelopes (display) from golden batches; recipe-adaptive monitors from normal batches."""
    subs = _sub_rows(sublots)
    bidx = batches.set_index("batch_no")
    aligned = {p: [] for p in MONITORED}
    durations = {p: [] for p in MONITORED}
    for bn in golden_ids:
        _, tr = _replayed(bidx, subs, bn)
        for lot_tr in tr["sublots"]:
            for phase in ("granulation", "drying", "milling"):
                aligned[phase].append(align(lot_tr[phase], phase))
                durations[phase].append(float(lot_tr[phase]["t"][-1]))
        for phase in ("blending", "compression"):
            aligned[phase].append(align(tr[phase], phase))
            durations[phase].append(float(tr[phase]["t"][-1]))
    envelopes = {p: envelope(a) for p, a in aligned.items()}
    dur = {p: {"median": float(np.median(d)), "p05": float(np.percentile(d, 5)), "p95": float(np.percentile(d, 95))}
           for p, d in durations.items()}

    normal = batches[(batches["events"].fillna("") == "")]
    ref_ids = normal.sample(min(n_reference, len(normal)), random_state=seed)["batch_no"].tolist()
    ref_al = {p: [] for p in MONITORED}
    ref_x = {p: [] for p in MONITORED}
    for bn in ref_ids:
        rec, tr = _replayed(bidx, subs, bn)
        lots = subs[bn]
        for lot_row, lot_tr in zip(sorted(lots, key=lambda r: r["lot"]), tr["sublots"]):
            sp1 = {k: lot_row[f"sp_{k}"] for k in S1_PARAMS}
            for phase in ("granulation", "drying", "milling"):
                ref_al[phase].append(align(lot_tr[phase], phase))
                ref_x[phase].append(phase_inputs(phase, sp1=sp1, rm=lot_row, rh=rec["ambient_rh"]))
        sp2 = {k: rec[f"sp_{k}"] for k in S2_PARAMS}
        pvp = float(np.mean([r["pvp_k_value"] for r in lots]))
        for phase in ("blending", "compression"):
            ref_al[phase].append(align(tr[phase], phase))
            ref_x[phase].append(phase_inputs(phase, sp2=sp2, mgst_ssa=rec["mgst_ssa"], ipc_lots=lots, pvp_mean=pvp))
    monitors = {}
    for p in MONITORED:
        X = np.array([[x[i] for i in MONITOR_INPUTS[p]] for x in ref_x[p]], dtype=float)
        monitors[p] = PhaseMonitor(p, MONITORED[p], MONITOR_INPUTS[p]).fit(ref_al[p], X)
    return envelopes, monitors, dur


def backtest(model, batches: pd.DataFrame, sublots: pd.DataFrame, golden_recipe: dict, test_ids: list[str],
             limit: int | None = None) -> dict:
    """Closed loop on the digital twin: re-run held-out batches with (a) the advisor's
    batch-specific recipe and (b) the static golden recipe — same raw materials, same
    humidity, same equipment events and the same random 'luck' as the real batch."""
    opt = RecipeOptimizer(model, golden_recipe)
    subs = _sub_rows(sublots)
    bidx = batches.set_index("batch_no")
    ids = test_ids[:limit] if limit else test_ids
    rows = []
    sp_golden1 = {k: golden_recipe[k] for k in S1_PARAMS}
    sp_golden2 = {k: golden_recipe[k] for k in S2_PARAMS}
    for bn in ids:
        rec = bidx.loc[bn].to_dict() | {"batch_no": bn}
        inp = replay.batch_inputs(rec, subs[bn])
        res = opt.optimize(context_from_batch(inp), maxiter=30)
        r = res["recipe"]
        ai = replay.counterfactual(inp, r["lots"], r["stage2"])
        gr = replay.counterfactual(inp, sp_golden1, sp_golden2)
        s_ai = score_one(ai["cqa"] | ai["kpi"])
        s_gr = score_one(gr["cqa"] | gr["kpi"])
        rows.append({"batch_no": bn, "date": rec["date"], "actual_gbi": float(rec["gbi"]),
                     "actual_rft": bool(rec["right_first_time"]), "ai_gbi": s_ai["gbi"],
                     "ai_rft": s_ai["right_first_time"], "golden_gbi": s_gr["gbi"],
                     "golden_rft": s_gr["right_first_time"], "predicted_gain": res["gain"],
                     "n_tweaks": len(res["tweaks"])})
    df = pd.DataFrame(rows)
    golden_thr = float(batches.loc[batches["golden"], "gbi"].min())

    def agg(prefix):
        return {"mean_gbi": float(df[f"{prefix}_gbi"].mean()), "median_gbi": float(df[f"{prefix}_gbi"].median()),
                "rft_rate": float(df[f"{prefix}_rft"].mean()),
                "golden_rate": float((df[f"{prefix}_gbi"] >= golden_thr).mean())}

    return {
        "n": int(len(df)), "golden_threshold": golden_thr,
        "as_run": agg("actual"), "advisor": agg("ai"), "static_golden": agg("golden"),
        "improved_rate": float((df["ai_gbi"] > df["actual_gbi"]).mean()),
        "advisor_beats_static": float((df["ai_gbi"] > df["golden_gbi"]).mean()),
        "rows": df.round(3).to_dict("records"),
    }


def summary(batches: pd.DataFrame, sublots: pd.DataFrame, lots: pd.DataFrame, golden: dict) -> dict:
    b = batches
    month = pd.to_datetime(b["date"]).dt.strftime("%Y-%m")
    monthly = b.groupby(month).agg(batches=("batch_no", "count"), median_gbi=("gbi", "median"),
                                   rft=("right_first_time", "mean"), golden=("golden", "sum")).reset_index()
    monthly.columns = ["month", "batches", "median_gbi", "rft_rate", "golden"]
    oos = b["oos"].fillna("").str.split(",").explode()
    oos = oos[oos != ""].value_counts().to_dict()
    by_mbr = b.groupby("mbr_version").agg(batches=("batch_no", "count"), median_gbi=("gbi", "median"),
                                          rft_rate=("right_first_time", "mean")).reset_index().to_dict("records")
    by_campaign = b.groupby("campaign").agg(batches=("batch_no", "count"), median_gbi=("gbi", "median"),
                                            rft_rate=("right_first_time", "mean")).reset_index().to_dict("records")
    supplier = sublots.groupby("batch_no")["api_supplier"].agg(lambda s: "/".join(sorted(set(s))))
    sup = b.set_index("batch_no").join(supplier.rename("suppliers"))
    by_supplier = sup.groupby("suppliers").agg(batches=("gbi", "count"), median_gbi=("gbi", "median"),
                                               golden_rate=("golden", "mean")).reset_index().to_dict("records")
    released = b[b["right_first_time"]]
    return {
        "period": [b["date"].min(), b["date"].max()], "n_batches": int(len(b)), "n_sublots": int(len(sublots)),
        "n_lots": int(len(lots)), "lots_by_material": lots["material"].value_counts().to_dict(),
        "rft_rate": float(b["right_first_time"].mean()), "n_rejected": int((~b["right_first_time"]).sum()),
        "golden_count": golden["count"], "golden_threshold": golden["threshold"], "reference": golden["reference"],
        "median_gbi_all": float(b["gbi"].median()), "median_gbi_released": float(released["gbi"].median()),
        "median_gbi_golden": float(b.loc[b["golden"], "gbi"].median()),
        "oos_by_cqa": {k: int(v) for k, v in oos.items()}, "monthly": monthly.round(4).to_dict("records"),
        "by_mbr": by_mbr, "by_campaign": by_campaign, "by_supplier": by_supplier,
        "events": int((b["events"].fillna("") != "").sum()),
    }


def _json_default(o):
    if isinstance(o, (np.floating,)):
        return float(o)
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (np.bool_,)):
        return bool(o)
    if isinstance(o, np.ndarray):
        return o.tolist()
    raise TypeError(type(o))


def _dump(obj, path) -> None:
    path.write_text(json.dumps(obj, default=_json_default, separators=(",", ":")))


def build(fast: bool = False) -> None:
    t0 = time.time()
    config.DATA_DIR.mkdir(parents=True, exist_ok=True)
    config.ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)

    log("Generating 2 years of batch history with the digital twin ...")
    h = generate_history(config.MASTER_SEED, config.HISTORY_START, config.HISTORY_END)
    batches, sublots, lots = gold.score_batches(h["batches"]), h["sublots"], h["lots"]
    batches["right_first_time"] = batches["right_first_time"].astype(bool)
    log(f"  {len(batches)} batches, {len(sublots)} sub-lots, {len(lots)} raw-material lots")

    log("Golden batch identification ...")
    golden = gold.select_golden(batches, config.GOLDEN_QUANTILE)
    batches["golden"] = batches["batch_no"].isin(golden["ids"])
    recipe = gold.golden_recipe(batches, sublots, golden["ids"])
    golden["recipe"] = recipe
    fp = gold.fingerprint(batches, sublots, golden["ids"])
    cqa_stats = gold.cqa_statistics(batches, golden["ids"])
    log(f"  golden set: {golden['count']} batches (GBI >= {golden['threshold']:.1f}), "
        f"reference {golden['reference']['batch_no']}")

    log("Golden IIoT envelopes and recipe-adaptive T²/SPE monitors ...")
    envelopes, monitors, durations = build_envelopes(batches, sublots, golden["ids"])
    for p, m in monitors.items():
        log(f"  {p:12s} expected-trajectory R² " + ", ".join(f"{k} {v:.2f}" for k, v in m.r2.items()))

    log("Training hierarchical quality model (model selection per target) ...")
    model, card, holdout_model = train(batches, sublots)
    log("\n" + summarize_card(card))

    log("Explainability: drivers, response curves, correlations ...")
    drv = drivers(model, batches, sublots)
    curves = response_curves(model, batches, sublots, recipe)
    corr = correlations(batches, sublots)

    log("Closed-loop backtest on the held-out period ...")
    test_ids = batches.sort_values("start")["batch_no"].iloc[-card["split"]["test_batches"]:].tolist()
    bt = backtest(holdout_model, batches, sublots, recipe, test_ids, limit=25 if fast else None)
    log(f"  as-run mean GBI {bt['as_run']['mean_gbi']:.1f} | static golden recipe {bt['static_golden']['mean_gbi']:.1f}"
        f" | advisor {bt['advisor']['mean_gbi']:.1f} | improved {bt['improved_rate']:.0%}")

    log("Writing data and artifacts ...")
    batches.to_csv(config.DATA_DIR / "batches.csv", index=False)
    sublots.to_csv(config.DATA_DIR / "sublots.csv", index=False)
    lots.to_csv(config.DATA_DIR / "lots.csv", index=False)
    joblib.dump(model, config.ARTIFACT_DIR / "model.joblib", compress=3)
    joblib.dump(monitors, config.ARTIFACT_DIR / "monitors.joblib", compress=3)
    analysis = {
        "generated_at": dt.datetime.now().isoformat(timespec="seconds"),
        "summary": summary(batches, sublots, lots, golden),
        "golden": golden, "fingerprint": fp, "cqa_stats": cqa_stats, "phase_durations": durations,
        "monitors": {p: m.summary() for p, m in monitors.items()},
        "drivers": drv, "response_curves": curves, "correlations": corr, "backtest": bt,
        "cqa_keys": list(CQA_KEYS),
    }
    _dump(analysis, config.ARTIFACT_DIR / "analysis.json")
    _dump(envelopes, config.ARTIFACT_DIR / "envelopes.json")
    _dump(card, config.ARTIFACT_DIR / "model_card.json")
    log(f"Done in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--fast", action="store_true", help="shorter backtest")
    build(fast=ap.parse_args().fast)
