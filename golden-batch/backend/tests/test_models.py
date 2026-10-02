"""Trained model artefacts, the optimiser and the closed loop on the digital twin."""
import json

import numpy as np
import pandas as pd

from app import config
from app.analytics.desirability import score_one
from app.analytics.optimizer import GRAN_KEYS, OptContext, RecipeOptimizer, context_from_batch
from app.sim import replay
from tests.conftest import NOMINAL_P1, NOMINAL_P2, NOMINAL_RM


def test_model_card_quality():
    card = json.loads((config.ARTIFACT_DIR / "model_card.json").read_text())
    assert card["gbi"]["spearman"] > 0.8
    for k in ("dissolution", "hardness", "disintegration", "water_content", "impurity_4ap"):
        assert card["chain"][k]["r2"] > 0.6, k
    assert card["stage1"]["granule_lod"]["test"]["r2"] > 0.7
    assert card["vm"]["granule_lod"]["test"]["r2"] >= card["stage1"]["granule_lod"]["test"]["r2"] - 0.05


def test_backtest_shows_advisor_value():
    a = json.loads((config.ARTIFACT_DIR / "analysis.json").read_text())
    bt = a["backtest"]
    assert bt["n"] >= 25
    assert bt["advisor"]["mean_gbi"] > bt["as_run"]["mean_gbi"] + 5
    assert bt["advisor"]["mean_gbi"] > bt["static_golden"]["mean_gbi"]
    assert bt["advisor"]["rft_rate"] >= bt["as_run"]["rft_rate"]


def test_prediction_ranges(store):
    ctx = OptContext(rm_lots=[NOMINAL_RM] * 3, rm2={"mgst_ssa": 9.0}, env={"ambient_rh": 45.0},
                     p_lots=[dict(NOMINAL_P1) for _ in range(3)], p2=dict(NOMINAL_P2))
    pred, oc, sup = store.optimizer.predict(ctx)
    mu = {k: float(v[0]) for k, v in pred["mu"].items()}
    assert 98 < mu["assay"] < 102 and 85 < mu["dissolution"] < 101.5 and 7 < mu["hardness"] < 14
    assert 0 < oc["gbi_soft"][0] <= 100 and 0 <= oc["p_in_spec"][0] <= 1
    assert sup[0] < 1.5  # the MBR recipe is well inside the historical experience


def test_optimizer_improves_true_outcome(store):
    b = pd.read_csv(config.DATA_DIR / "batches.csv")
    s = pd.read_csv(config.DATA_DIR / "sublots.csv")
    gains = []
    for bn in b.sort_values("start")["batch_no"].iloc[-3:]:
        row = b[b.batch_no == bn].iloc[0].to_dict()
        inp = replay.batch_inputs(row, s[s.batch_no == bn].to_dict("records"))
        res = store.optimizer.optimize(context_from_batch(inp), maxiter=20)
        assert res["recommended"]["gbi_soft"] >= res["current"]["gbi_soft"]
        assert 0 < len(res["tweaks"]) <= 10
        cf = replay.counterfactual(inp, res["recipe"]["lots"], res["recipe"]["stage2"])
        gains.append(score_one(cf["cqa"] | cf["kpi"])["gbi"] - row["gbi"])
    assert np.mean(gains) > 3


def test_optimizer_respects_latched_phases(store):
    opt = RecipeOptimizer(store.model, store.golden_recipe)
    ctx = OptContext(rm_lots=[NOMINAL_RM] * 3, rm2={"mgst_ssa": 9.0}, env={"ambient_rh": 45.0},
                     p_lots=[dict(NOMINAL_P1) for _ in range(3)], p2=dict(NOMINAL_P2),
                     lot_status=["done", "locked", "drying_pending"],
                     lot_ipc=[{"granule_lod": 1.9, "granule_d50": 330.0, "fines_pct": 9.5, "bulk_density": 0.5,
                               "granule_api_rsd": 1.2, "drying_time": 38.0, "sublot_yield": 97.0}, None, None],
                     lot_inlet=[66.0, None, None], s2_status="press_pending")
    keys = opt.decision_keys(ctx)
    assert not set(GRAN_KEYS) & set(keys)  # every sub-lot's granulation is latched
    assert set(keys) == {"inlet_air_temp", "airflow", "compression_force", "turret_speed"}
    res = opt.optimize(ctx, maxiter=10)
    lots = res["recipe"]["lots"]
    assert lots[0] == ctx.p_lots[0] and lots[1] == ctx.p_lots[1]  # done / running lots untouched
    assert res["recipe"]["stage2"]["blend_time"] == NOMINAL_P2["blend_time"]  # blend latched
