"""Digital twin: determinism, physical sanity and faithful replay of recorded batches."""
import numpy as np
import pandas as pd

from app import config
from app.analytics.desirability import score_one
from app.domain.spec import IIOT_FEATURES
from app.sim import iiot, process, replay
from tests.conftest import ENV, GOLDEN_P1, GOLDEN_P2, NOMINAL_P1, NOMINAL_P2, NOMINAL_RM


def run(p1=NOMINAL_P1, p2=NOMINAL_P2, rm=NOMINAL_RM, rh=None, seed=3):
    env = dict(ENV) | ({"ambient_rh": rh} if rh is not None else {})
    return process.run_batch([dict(rm)] * 3, {"mgst_ssa": 9.0}, [dict(p1)] * 3, dict(p2), env, seed)


def gbi(res):
    return score_one(res["cqa"] | res["kpi"])["gbi"]


def test_deterministic_given_seed():
    a, b = run(seed=11), run(seed=11)
    assert a["cqa"] == b["cqa"] and a["kpi"] == b["kpi"]
    assert run(seed=12)["cqa"] != a["cqa"]


def test_golden_recipe_beats_master_batch_record():
    seeds = range(5)
    nominal = np.mean([gbi(run(seed=s)) for s in seeds])
    golden = np.mean([gbi(run(GOLDEN_P1, GOLDEN_P2, seed=s)) for s in seeds])
    assert golden > nominal + 5


def test_physical_directions():
    lo = run(p2=NOMINAL_P2 | {"compression_force": 12.0})["cqa"]
    hi = run(p2=NOMINAL_P2 | {"compression_force": 20.0})["cqa"]
    assert hi["hardness"] > lo["hardness"]
    assert hi["disintegration"] > lo["disintegration"]
    assert hi["friability"] < lo["friability"]
    cool = run(p1=NOMINAL_P1 | {"inlet_air_temp": 58.0})["cqa"]
    hot = run(p1=NOMINAL_P1 | {"inlet_air_temp": 78.0})["cqa"]
    assert hot["impurity_4ap"] > cool["impurity_4ap"]
    short = run(p2=NOMINAL_P2 | {"blend_time": 4.0})["cqa"]
    long = run(p2=NOMINAL_P2 | {"blend_time": 11.0})["cqa"]
    assert long["dissolution"] < short["dissolution"]  # over-lubrication
    dry = run(rh=35.0)["cqa"]
    humid = run(rh=75.0)["cqa"]
    assert humid["water_content"] > dry["water_content"]


def test_schedule_is_pipelined():
    res = run()
    sched = res["schedule"]
    a, b = sched["sublots"][0], sched["sublots"][1]
    assert b["granulation"][0] == a["granulation"][1]  # B granulates while A dries
    assert b["drying"][0] >= a["drying"][1]
    assert sched["blending"][0] >= max(s["milling"][1] for s in sched["sublots"])
    assert abs(res["kpi"]["cycle_time"] * 60 - sched["makespan_min"]) < 1e-3  # KPIs are rounded to 1e-6 h


def test_trajectories_have_landmarks_and_reasonable_values():
    res = run()
    sub = res["sublots"][0]
    tr = iiot.sublot_trajectories(sub, NOMINAL_P1, ENV, 99)
    g = tr["granulation"]
    assert g["_lm"][-1] == sub["gran"]["duration"]
    assert np.all(np.diff(g["t"]) > 0)
    assert np.nanmin(g["impeller_speed"]) >= 0
    d = tr["drying"]
    assert d["nir_moisture"][0] > 10 > d["nir_moisture"][-1]
    feats = iiot.sublot_features(tr)
    assert set(feats) == set(IIOT_FEATURES)
    assert abs(feats["dry_nir_final"] - sub["dry"]["lod"]) < 0.5


def test_replay_reproduces_recorded_history():
    batches = pd.read_csv(config.DATA_DIR / "batches.csv")
    sublots = pd.read_csv(config.DATA_DIR / "sublots.csv")
    for bn in batches["batch_no"].iloc[[0, 250, -1]]:
        row = batches[batches.batch_no == bn].iloc[0].to_dict()
        inp = replay.batch_inputs(row, sublots[sublots.batch_no == bn].to_dict("records"))
        res = replay.run(inp)
        for k, v in res["cqa"].items():
            assert abs(v - row[k]) < 1e-6, (bn, k)
