"""Quality models: candidate zoo, cross-validated selection, and the two-stage
hierarchical predictor with uncertainty and an applicability domain.

For every target, the candidate model families are compared by 5-fold cross-validated
RMSE on the training period and the winner is kept:

  * PLS regression      — the classic chemometrics baseline for batch data
  * Poly-2 ridge        — smooth quadratic response surface with interactions (RSM-like)
  * Gradient boosting   — non-linear, captures thresholds such as capping
  * Gaussian process    — ARD-RBF kernel, smooth and data-efficient (only for n <= 900
                          samples, i.e. the batch-level Stage-2 model)

Uncertainty is the out-of-fold residual SD of the chosen model (homoscedastic Gaussian
approximation). For a pre-batch prediction (sub-lots not made yet) the residual SD of the
*chained* Stage-1 -> Stage-2 prediction, measured on the held-out period, is used instead.
"""
from __future__ import annotations

import math
import warnings
from dataclasses import dataclass, field

import numpy as np
import pandas as pd
from scipy.linalg import cho_solve, cholesky
from scipy.stats import norm
from sklearn.cross_decomposition import PLSRegression
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.exceptions import ConvergenceWarning
from sklearn.gaussian_process import GaussianProcessRegressor
from sklearn.gaussian_process.kernels import RBF, ConstantKernel, WhiteKernel
from sklearn.linear_model import RidgeCV
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.model_selection import KFold, cross_val_predict
from sklearn.neighbors import NearestNeighbors
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import PolynomialFeatures, StandardScaler

from ..domain.spec import CQA_BY_KEY, CQAS, SUBLOT_IDS
from .desirability import score_table
from .features import AGG_SD, S1_TARGETS, S2_TARGETS, VM_TARGETS, s1_matrix, s2_matrix

LOWER_BOUNDS = {"friability": 0.02, "content_uniformity": 0.5, "disintegration": 0.5, "impurity_4ap": 0.005,
                "water_content": 0.2, "fines_pct": 0.5, "granule_api_rsd": 0.3, "drying_time": 5.0}
UPPER_BOUNDS = {"dissolution": 101.5, "batch_yield": 99.8, "sublot_yield": 99.5}


class PLSR(PLSRegression):
    """PLS with 1-D predictions for single-target use."""

    def predict(self, X, copy=True):
        return np.ravel(super().predict(X, copy=copy))


class GP(GaussianProcessRegressor):
    """ARD Gaussian process (quiet about length scales that run to the 'irrelevant' bound).

    Pickles without its n x n Cholesky factor, which is rebuilt on load (keeps artifacts small)."""

    def fit(self, X, y):
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", ConvergenceWarning)
            return super().fit(X, y)

    def __getstate__(self):
        state = super().__getstate__()
        state.pop("L_", None)
        state.pop("alpha_", None)
        return state

    def __setstate__(self, state):
        super().__setstate__(state)
        if hasattr(self, "X_train_") and not hasattr(self, "L_"):
            K = self.kernel_(self.X_train_)
            K[np.diag_indices_from(K)] += self.alpha
            self.L_ = cholesky(K, lower=True, check_finite=False)
            self.alpha_ = cho_solve((self.L_, True), self.y_train_, check_finite=False)


def candidates(n_features: int, n_samples: int = 10**6) -> dict:
    c = {
        "PLS": lambda: make_pipeline(StandardScaler(), PLSR(n_components=min(6, n_features), scale=False)),
        "Poly-2 Ridge": lambda: make_pipeline(StandardScaler(), PolynomialFeatures(2, include_bias=False),
                                              StandardScaler(), RidgeCV(alphas=np.logspace(-2, 4, 13))),
        "Gradient Boosting": lambda: HistGradientBoostingRegressor(
            max_iter=500, learning_rate=0.05, max_leaf_nodes=15, min_samples_leaf=12, l2_regularization=1.0,
            random_state=0),
    }
    if n_samples <= 900:
        kernel = (ConstantKernel(1.0) * RBF(np.full(n_features, 3.0), (1e-1, 1e3))
                  + WhiteKernel(0.1, (1e-4, 1.0)))
        c["Gaussian Process"] = lambda: make_pipeline(StandardScaler(), GP(kernel, normalize_y=True))
    return c


def _metrics(y, p) -> dict:
    return {"r2": float(r2_score(y, p)), "rmse": float(math.sqrt(mean_squared_error(y, p))),
            "mae": float(mean_absolute_error(y, p))}


def select_and_fit(X_tr: np.ndarray, Y_tr: pd.DataFrame, X_te: np.ndarray, Y_te: pd.DataFrame,
                   targets: list[str], seed: int = 0) -> dict:
    """Per target: CV-compare the candidates on the training period, keep the best,
    evaluate it on the held-out (later) period."""
    cands = candidates(X_tr.shape[1], len(X_tr))
    kf = KFold(5, shuffle=True, random_state=seed)
    out = {}
    for t in targets:
        y = Y_tr[t].to_numpy(float)
        cv, oof = {}, {}
        for name, make in cands.items():
            p = cross_val_predict(make(), X_tr, y, cv=kf)
            oof[name] = p
            cv[name] = float(math.sqrt(mean_squared_error(y, p)))
        best = min(cv, key=cv.get)
        est = cands[best]().fit(X_tr, y)
        p_te = clip_pred(t, est.predict(X_te))
        out[t] = {"algorithm": best, "cv_rmse": cv, "estimator": est, "sigma": float(np.std(y - oof[best])),
                  "test": _metrics(Y_te[t].to_numpy(float), p_te), "test_pred": p_te,
                  "baseline_rmse": float(math.sqrt(np.mean((Y_te[t].to_numpy(float) - y.mean()) ** 2)))}
    return out


def refit(algorithm: str, X: np.ndarray, y: np.ndarray):
    return candidates(X.shape[1], 0)[algorithm]().fit(X, y)


def clip_pred(target: str, p: np.ndarray) -> np.ndarray:
    lo, hi = LOWER_BOUNDS.get(target), UPPER_BOUNDS.get(target)
    if lo is not None or hi is not None:
        p = np.clip(p, lo if lo is not None else -np.inf, hi if hi is not None else np.inf)
    return p


@dataclass
class Support:
    """Applicability domain: distance to the k nearest historical observations
    (standardised), relative to the 95th percentile seen within the history itself."""

    k: int = 5
    scaler: StandardScaler = field(default=None)
    nn: NearestNeighbors = field(default=None)
    d95: float = 1.0

    def fit(self, X: np.ndarray) -> "Support":
        self.scaler = StandardScaler().fit(X)
        Z = self.scaler.transform(X)
        self.nn = NearestNeighbors(n_neighbors=self.k + 1).fit(Z)
        d, _ = self.nn.kneighbors(Z)
        self.d95 = float(np.percentile(d[:, 1:].mean(axis=1), 95))
        return self

    def ratio(self, X: np.ndarray) -> np.ndarray:
        d, _ = self.nn.kneighbors(self.scaler.transform(X), n_neighbors=self.k)
        return d.mean(axis=1) / self.d95


class HierarchicalModel:
    """Stage-1 (sub-lot) -> Stage-2 (batch) chained predictor."""

    def __init__(self):
        self.s1: dict = {}
        self.s2: dict = {}
        self.vm: dict = {}
        self.sigma: dict[str, dict[str, float]] = {"s1": {}, "s2": {}, "chain": {}, "vm": {}}
        self.algorithms: dict[str, dict[str, str]] = {"s1": {}, "s2": {}, "vm": {}}
        self.support_s1: Support | None = None
        self.support_s2: Support | None = None

    # ---- raw stage predictions ---------------------------------------------------------
    def predict_s1(self, X: np.ndarray) -> dict[str, np.ndarray]:
        return {t: clip_pred(t, self.s1[t].predict(X)) for t in S1_TARGETS}

    def predict_s2(self, X: np.ndarray) -> dict[str, np.ndarray]:
        return {t: clip_pred(t, self.s2[t].predict(X)) for t in S2_TARGETS}

    def predict_vm(self, X: np.ndarray) -> dict[str, np.ndarray]:
        return {t: clip_pred(t, self.vm[t].predict(X)) for t in VM_TARGETS}

    # ---- chained batch prediction ------------------------------------------------------
    def predict_rows(self, rm_lots: list[dict], rm2: dict, env: dict, p_lots: list[dict], p2: dict,
                     known_ipc: list[dict | None] | None = None, known_inlet: list[float | None] | None = None,
                     n: int | None = None) -> dict:
        """Predict CQAs for n candidate rows. Every input value may be a scalar or length-n array.

        known_ipc[i] — measured (or virtual-metrology) IPC of sub-lot i if it is already made.
        """
        n = n or max(np.size(v) for d in [*p_lots, p2, *rm_lots, env] for v in d.values())
        known_ipc = known_ipc or [None] * len(SUBLOT_IDS)
        known_inlet = known_inlet or [None] * len(SUBLOT_IDS)
        lots, inlets, X1s, unknown = [], [], [], 0
        for i in range(len(SUBLOT_IDS)):
            if known_ipc[i] is not None:
                lots.append({k: np.broadcast_to(np.asarray(v, float), (n,)) for k, v in known_ipc[i].items()})
                inlet = known_inlet[i] if known_inlet[i] is not None else p_lots[i]["inlet_air_temp"]
                inlets.append(np.broadcast_to(np.asarray(inlet, float), (n,)))
                X1s.append(None)
            else:
                X1 = s1_matrix(rm_lots[i], env, p_lots[i], n)
                lots.append(self.predict_s1(X1))
                inlets.append(np.broadcast_to(np.asarray(p_lots[i]["inlet_air_temp"], float), (n,)))
                X1s.append(X1)
                unknown += 1
        extra_sd = {k: math.sqrt((2 / 3) * unknown / 3) * self.sigma["s1"][k] for k in AGG_SD}
        X2 = s2_matrix(lots, inlets, rm_lots, rm2, env, p2, extra_sd, n)
        mu = self.predict_s2(X2)
        frac = unknown / len(SUBLOT_IDS)
        sigma = {t: math.sqrt(self.sigma["s2"][t] ** 2 + frac * max(self.sigma["chain"].get(t, 0) ** 2
                                                                    - self.sigma["s2"][t] ** 2, 0.0))
                 for t in S2_TARGETS}
        return {"mu": mu, "sigma": sigma, "lots": lots, "X1": X1s, "X2": X2, "unknown_lots": unknown}

    def support_ratio(self, pred: dict) -> np.ndarray:
        r = self.support_s2.ratio(pred["X2"])
        for X1 in pred["X1"]:
            if X1 is not None:
                r = np.maximum(r, self.support_s1.ratio(X1))
        return r


def outcome(mu: dict[str, np.ndarray], sigma: dict[str, float]) -> dict[str, np.ndarray]:
    """GBI (hard and soft), probability of every CQA being in spec, per-CQA probabilities."""
    hard = score_table(mu)
    soft = score_table(mu, soft=True)
    p_all = np.ones_like(hard["gbi"])
    per = {}
    for q in CQAS:
        s = max(sigma.get(q.key, 1e-6), 1e-6)
        hi = norm.cdf((q.usl - mu[q.key]) / s) if q.usl is not None else 1.0
        lo = norm.cdf((q.lsl - mu[q.key]) / s) if q.lsl is not None else 0.0
        per[q.key] = np.clip(hi - lo, 0.0, 1.0)
        p_all = p_all * per[q.key]
    return {"gbi": hard["gbi"], "gbi_soft": soft["gbi"], "p_in_spec": p_all, "p_cqa": per,
            "d": {q.key: hard[f"d_{q.key}"] for q in CQAS}}


def row_dict(pred: dict, oc: dict, i: int = 0) -> dict:
    """Serialise one row of a prediction for the API."""
    cqa = {}
    for t in S2_TARGETS:
        q = CQA_BY_KEY.get(t)
        s = pred["sigma"][t]
        m = float(pred["mu"][t][i])
        entry = {"value": m, "sigma": s, "lo": m - 1.96 * s, "hi": m + 1.96 * s}
        if q is not None:
            entry["p_in_spec"] = float(oc["p_cqa"][t][i])
            entry["d"] = float(oc["d"][t][i])
        cqa[t] = entry
    lots = [{k: float(np.asarray(v)[i]) for k, v in lot.items()} for lot in pred["lots"]]
    return {"cqa": cqa, "gbi": float(oc["gbi"][i]), "gbi_soft": float(oc["gbi_soft"][i]),
            "p_in_spec": float(oc["p_in_spec"][i]), "lots": lots}
