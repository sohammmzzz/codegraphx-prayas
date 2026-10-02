"""Trajectory alignment, golden envelopes and multivariate (T² / SPE) phase monitoring.

Alignment — batches never take exactly the same time (spray time depends on binder
amount and rate, drying time on humidity ...). Each phase trajectory is mapped onto a
common *maturity* axis 0..1 using piecewise-linear landmark registration: known
sub-phase boundaries (end of dry-mix, end of spray, end of wet massing, drying
critical point, endpoint ...) are pinned to fixed canonical fractions. This is the
indicator-variable / multi-stage alignment commonly used for batch data, and avoids
the smearing that plain duration-normalisation produces.

Envelope — for every signal and maturity point: median, 5/25/75/95th percentiles,
mean and standard deviation over the golden set.

Monitoring — a *recipe-adaptive* golden profile. A fixed envelope learned from past
golden batches would flag every intentional recipe improvement as a deviation, so the
expected trajectory is instead predicted from the phase's setpoints and raw materials
(multi-output ridge regression trained on normal, deviation-free batches). Residuals
from that expectation are auto-scaled per maturity point, an observation-level PCA is
fitted on them (variable-wise unfolding), and new observations are scored with
Hotelling's T² (inside the model plane) and SPE / Q (distance to it), each with 99%
control limits (F-distribution and Box's chi-square approximation). Equipment faults
and disturbances show up as residuals; deliberate setpoint changes do not.
"""
from __future__ import annotations

import warnings
from dataclasses import dataclass, field

import numpy as np
from scipy import stats
from sklearn.linear_model import RidgeCV
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

GRID = np.linspace(0.0, 1.0, 101)

CANONICAL = {
    "granulation": [0.10, 0.70, 0.95, 1.0],
    "drying": [0.50, 0.92, 1.0],
    "milling": [1.0],
    "blending": [0.15, 0.85, 1.0],
    "compression": [0.03, 1.0],
}

# inputs of the expected-trajectory model of each phase (setpoints, materials, upstream IPC)
_S1_SP = ["sp_binder_liquid", "sp_spray_rate", "sp_impeller_speed", "sp_wet_massing_time", "sp_inlet_air_temp",
          "sp_airflow"]
_S1_RM = ["api_d50", "api_moisture", "api_bulk_density", "mcc_moisture", "pvp_k_value"]
MONITOR_INPUTS = {
    "granulation": _S1_SP[:4] + _S1_RM,
    "drying": _S1_SP + _S1_RM + ["ambient_rh"],
    "milling": _S1_SP + _S1_RM,
    "blending": ["sp_blend_time", "sp_blender_speed", "mgst_ssa", "granule_api_rsd_mean", "granule_lod_sd",
                 "granule_d50_sd"],
    "compression": ["sp_compression_force", "sp_turret_speed", "sp_blend_time", "sp_blender_speed", "mgst_ssa",
                    "granule_lod_mean", "fines_pct_mean", "granule_d50_mean", "bulk_density_mean",
                    "pvp_k_value_mean"],
}

def phase_inputs(phase: str, sp1: dict | None = None, rm: dict | None = None, rh: float | None = None,
                 sp2: dict | None = None, mgst_ssa: float | None = None, ipc_lots: list[dict] | None = None,
                 pvp_mean: float | None = None) -> dict[str, float]:
    """Assemble the expected-trajectory inputs of a phase (same code for history and live)."""
    if phase in ("granulation", "drying", "milling"):
        x = {f"sp_{k}": float(v) for k, v in sp1.items()}
        x |= {k: float(rm[k]) for k in _S1_RM}
        x["ambient_rh"] = float(rh)
        return x
    x = {f"sp_{k}": float(v) for k, v in sp2.items()}
    x["mgst_ssa"] = float(mgst_ssa)
    arr = lambda k: np.array([lot[k] for lot in ipc_lots], dtype=float)  # noqa: E731
    x |= {"granule_api_rsd_mean": arr("granule_api_rsd").mean(), "granule_lod_sd": arr("granule_lod").std(),
          "granule_d50_sd": arr("granule_d50").std(), "granule_lod_mean": arr("granule_lod").mean(),
          "fines_pct_mean": arr("fines_pct").mean(), "granule_d50_mean": arr("granule_d50").mean(),
          "bulk_density_mean": arr("bulk_density").mean(), "pvp_k_value_mean": float(pvp_mean)}
    return {k: float(v) for k, v in x.items()}


MONITORED = {
    "granulation": ["impeller_speed", "spray_rate", "impeller_power", "product_temp"],
    "drying": ["inlet_air_temp", "airflow", "bed_temp", "exhaust_rh", "nir_moisture", "filter_dp"],
    "milling": ["mill_speed", "mill_load"],
    "blending": ["blender_speed", "nir_blend_rsd"],
    "compression": ["turret_speed", "main_force", "tablet_weight", "ejection_force", "vibration"],
}


def maturity(t: np.ndarray | float, landmarks, phase: str):
    xp = np.concatenate([[0.0], np.asarray(landmarks, dtype=float)])
    fp = np.concatenate([[0.0], np.asarray(CANONICAL[phase], dtype=float)])
    return np.interp(t, xp, fp)


def time_at(m: np.ndarray | float, landmarks, phase: str):
    xp = np.concatenate([[0.0], np.asarray(CANONICAL[phase], dtype=float)])
    fp = np.concatenate([[0.0], np.asarray(landmarks, dtype=float)])
    return np.interp(m, xp, fp)


def align(traj: dict, phase: str, grid: np.ndarray = GRID) -> dict[str, np.ndarray]:
    """Resample every signal of one phase trajectory onto the maturity grid."""
    t = np.asarray(traj["t"], dtype=float)
    tg = time_at(grid, traj["_lm"], phase)
    out = {}
    for k, v in traj.items():
        if k in ("t", "_lm"):
            continue
        v = np.asarray(v, dtype=float)
        ok = np.isfinite(v)
        if ok.sum() < 2:
            out[k] = np.full(len(grid), np.nan)
            continue
        res = np.interp(tg, t[ok], v[ok])
        res[tg < t[ok][0] - 1e-9] = np.nan
        out[k] = res
    return out


def envelope(aligned: list[dict[str, np.ndarray]]) -> dict[str, dict[str, list]]:
    keys = aligned[0].keys()
    env = {}
    for k in keys:
        m = np.vstack([a[k] for a in aligned])
        with np.errstate(all="ignore"), warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)
            q = np.nanpercentile(m, [5, 25, 50, 75, 95], axis=0)
            mean, sd = np.nanmean(m, axis=0), np.nanstd(m, axis=0)

        def r(a):
            return [None if not np.isfinite(x) else round(float(x), 4) for x in a]

        env[k] = {"p05": r(q[0]), "p25": r(q[1]), "p50": r(q[2]), "p75": r(q[3]), "p95": r(q[4]),
                  "mean": r(mean), "sd": r(sd)}
    return env


@dataclass
class PhaseMonitor:
    phase: str
    signals: list[str]
    inputs: list[str] = field(default_factory=list)
    reg: object = field(default=None)  # inputs -> expected aligned trajectory (grid*k)
    sd: np.ndarray = field(default=None)  # residual sd per (grid, k)
    loadings: np.ndarray = field(default=None)  # (k, a)
    eigvals: np.ndarray = field(default=None)  # (a,)
    t2_limit: float = 0.0
    spe_limit: float = 0.0
    n_batches: int = 0
    r2: dict = field(default_factory=dict)

    def fit(self, aligned: list[dict[str, np.ndarray]], X: np.ndarray, var_explained: float = 0.85) -> "PhaseMonitor":
        Y = np.stack([np.column_stack([a[s] for s in self.signals]) for a in aligned])  # (n, grid, k)
        n, g, k = Y.shape
        with np.errstate(all="ignore"), warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)
            col_mean = np.nanmean(Y, axis=0)
            global_sd = np.nanstd(Y.reshape(-1, k), axis=0)
        Yf = np.where(np.isfinite(Y), Y, np.nan_to_num(col_mean, nan=0.0)[None])
        self.reg = make_pipeline(StandardScaler(), RidgeCV(alphas=np.logspace(-2, 3, 11))).fit(X, Yf.reshape(n, -1))
        E = Yf - self.reg.predict(X).reshape(n, g, k)
        ss_tot = np.sum((Yf - Yf.mean(0)) ** 2, axis=(0, 1))
        self.r2 = {s: float(1 - np.sum(E[..., j] ** 2) / max(ss_tot[j], 1e-12)) for j, s in enumerate(self.signals)}
        sd = np.std(E, axis=0)
        floor = np.maximum(0.05 * global_sd, 1e-3)
        self.sd = np.maximum(sd, floor)
        Z = (E / self.sd).reshape(-1, k)
        _, sv, vt = np.linalg.svd(Z - Z.mean(0), full_matrices=False)
        ev = sv ** 2 / (len(Z) - 1)
        frac = np.cumsum(ev) / ev.sum()
        a = int(min(max(1, np.searchsorted(frac, var_explained) + 1), k - 1 if k > 1 else 1))
        self.loadings, self.eigvals, self.n_batches = vt[:a].T, ev[:a], n
        t2, spe = self._stats(Z)
        # T² limit (F distribution, n = number of reference batches); SPE limit (Box's approximation)
        self.t2_limit = float(a * (n - 1) * (n + 1) / (n * (n - a)) * stats.f.ppf(0.99, a, max(n - a, 1)))
        m_spe, v_spe = float(np.mean(spe)), float(np.var(spe))
        if v_spe > 0:
            gfac, h = v_spe / (2 * m_spe), 2 * m_spe ** 2 / v_spe
            self.spe_limit = float(gfac * stats.chi2.ppf(0.99, h))
        else:
            self.spe_limit = float(np.max(spe) * 1.5 + 1e-6)
        return self

    def expected(self, x: dict[str, float]) -> np.ndarray:
        """Expected aligned trajectory (grid, k) for one set of inputs."""
        row = np.array([[x[i] for i in self.inputs]], dtype=float)
        return self.reg.predict(row).reshape(len(GRID), len(self.signals))

    def _stats(self, Z: np.ndarray):
        T = Z @ self.loadings
        t2 = np.sum(T ** 2 / self.eigvals, axis=1)
        resid = Z - T @ self.loadings.T
        spe = np.sum(resid ** 2, axis=1)
        return t2, spe

    def score(self, values: dict[str, float], m: float, expected: np.ndarray) -> dict:
        """Score one live observation at maturity m against the expected trajectory."""
        j = int(np.clip(round(m * (len(GRID) - 1)), 0, len(GRID) - 1))
        x = np.array([values.get(s, np.nan) for s in self.signals], dtype=float)
        z = np.nan_to_num((x - expected[j]) / self.sd[j], nan=0.0)
        z = np.clip(z, -15, 15)
        T = z @ self.loadings
        t2 = float(np.sum(T ** 2 / self.eigvals))
        resid = z - T @ self.loadings.T
        spe = float(np.sum(resid ** 2))
        c_t2 = ((T / self.eigvals) @ self.loadings.T) * z  # sums to T²
        c_spe = resid ** 2  # sums to SPE
        return {"t2": t2, "spe": spe, "t2_limit": self.t2_limit, "spe_limit": self.spe_limit,
                "z": {s: float(v) for s, v in zip(self.signals, z)},
                "t2_contrib": {s: float(v) for s, v in zip(self.signals, c_t2)},
                "spe_contrib": {s: float(v) for s, v in zip(self.signals, c_spe)}}

    def summary(self) -> dict:
        return {"phase": self.phase, "signals": self.signals, "inputs": self.inputs,
                "components": int(self.loadings.shape[1]), "t2_limit": self.t2_limit, "spe_limit": self.spe_limit,
                "n_batches": self.n_batches, "expected_r2": self.r2}
