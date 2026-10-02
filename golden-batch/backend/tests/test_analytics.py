"""Desirability / GBI, golden selection, alignment and multivariate monitoring."""
import numpy as np
import pandas as pd

from app import config
from app.analytics import golden as gold
from app.analytics.desirability import desirability, score_one
from app.analytics.monitoring import GRID, PhaseMonitor, align, maturity, time_at
from app.domain.spec import CQA_BY_KEY

GOOD = dict(assay=100.0, dissolution=98.0, hardness=11.0, friability=0.2, content_uniformity=3.0,
            disintegration=3.0, water_content=2.0, impurity_4ap=0.02, batch_yield=99.0, cycle_time=7.0)


def test_desirability_shapes():
    hard = CQA_BY_KEY["hardness"]  # target-is-best 8..11..14
    assert desirability(hard, 11.0) == 1.0
    assert desirability(hard, 8.0) == 0.0 and desirability(hard, 14.0) == 0.0
    assert abs(desirability(hard, 12.5) - 0.5) < 1e-9
    diss = CQA_BY_KEY["dissolution"]  # larger-is-better
    assert desirability(diss, 100.0) == 1.0 and desirability(diss, 79.0) == 0.0
    fri = CQA_BY_KEY["friability"]  # smaller-is-better
    assert desirability(fri, 0.1) == 1.0 and desirability(fri, 1.2) == 0.0
    # the soft version keeps a gradient outside spec
    assert 0 < desirability(fri, 1.2, soft=True) < desirability(fri, 1.05, soft=True) < 0.05


def test_gbi_perfect_and_out_of_spec():
    assert abs(score_one(GOOD)["gbi"] - 100.0) < 1e-9
    bad = score_one(GOOD | {"hardness": 7.5})
    assert bad["gbi"] == 0.0 and not bad["right_first_time"]
    soft = score_one(GOOD | {"hardness": 7.5}, soft=True)
    assert soft["gbi"] > 0


def test_golden_set_definition():
    b = pd.read_csv(config.DATA_DIR / "batches.csv")
    b["events"] = b["events"].fillna("")
    g = gold.select_golden(b, config.GOLDEN_QUANTILE)
    golden = b[b.batch_no.isin(g["ids"])]
    assert len(golden) == g["count"] > 10
    assert golden["right_first_time"].all() and (golden["events"] == "").all()
    assert golden["gbi"].min() >= g["threshold"]
    assert g["reference"]["gbi"] == golden["gbi"].max()


def test_maturity_mapping_is_invertible():
    lm = [2.0, 14.0, 18.0, 19.0]
    t = np.linspace(0, 19, 50)
    m = maturity(t, lm, "granulation")
    assert np.all(np.diff(m) >= 0) and m[0] == 0 and abs(m[-1] - 1) < 1e-9
    assert np.allclose(time_at(m, lm, "granulation"), t)


def _synthetic(n=40, seed=0, shift=0.0):
    rng = np.random.default_rng(seed)
    out, X = [], []
    for _ in range(n):
        sp = rng.normal(0, 1)
        t = np.linspace(0, 10, 60)
        traj = {"t": t, "_lm": np.array([10.0]),
                "a": np.sin(t / 3) + 0.5 * sp + rng.normal(0, 0.05, 60),
                "b": 0.2 * t + rng.normal(0, 0.05, 60) + shift}
        out.append(align(traj, "milling"))
        X.append([sp])
    return out, np.array(X)


def test_phase_monitor_flags_disturbances_not_setpoints():
    aligned, X = _synthetic()
    mon = PhaseMonitor("milling", ["a", "b"], ["sp"]).fit(aligned, X)
    assert mon.t2_limit > 0 and mon.spe_limit > 0
    exp_hi = mon.expected({"sp": 2.0})
    j = 50
    # following the expected trajectory for a *different* setpoint is normal
    normal = mon.score({"a": exp_hi[j, 0], "b": exp_hi[j, 1]}, GRID[j], exp_hi)
    assert normal["spe"] < mon.spe_limit and normal["t2"] < mon.t2_limit
    # a disturbance on one signal is not
    faulty = mon.score({"a": exp_hi[j, 0], "b": exp_hi[j, 1] + 1.0}, GRID[j], exp_hi)
    assert max(faulty["spe"] / mon.spe_limit, faulty["t2"] / mon.t2_limit) > 1.5
    top = max(faulty["spe_contrib"], key=faulty["spe_contrib"].get)
    assert top == "b" or max(faulty["t2_contrib"], key=faulty["t2_contrib"].get) == "b"
