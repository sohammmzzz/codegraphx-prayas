"""Feature definitions for the two-stage (sub-lot -> batch) quality model.

The model structure mirrors the process genealogy — three Stage-1 sub-lots are
combined into one Stage-2 batch:

  Stage-1 model  (one row per sub-lot)
      raw material CMAs of the sub-lot + process-air humidity + 6 granulation/drying CPPs
      -> sub-lot IPC (granule moisture, size, fines, density, API homogeneity, drying time, yield)

  Stage-2 model  (one row per batch)
      aggregated IPC of the 3 sub-lots (mean, and between-lot spread) + thermal history
      + batch raw-material view + Mg-stearate CMA + humidity + 4 blending/compression CPPs
      -> 8 CQAs + yield + cycle time

  Virtual metrology (one row per sub-lot)
      IIoT signal signatures -> sub-lot IPC, available the moment drying ends,
      before the lab results come back.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from ..domain.spec import CQA_KEYS, IIOT_FEATURES, S1_MATERIALS, S1_PARAMS, S2_PARAMS, SUBLOT_IPC_KEYS

S1_FEATURES: list[str] = [*S1_MATERIALS, "ambient_rh", *S1_PARAMS]
S1_TARGETS: list[str] = list(SUBLOT_IPC_KEYS)

VM_FEATURES: list[str] = [*IIOT_FEATURES, *S1_MATERIALS, "ambient_rh"]
VM_TARGETS: list[str] = ["granule_lod", "granule_d50", "fines_pct", "bulk_density", "granule_api_rsd"]

AGG_MEAN = ["granule_lod", "granule_d50", "fines_pct", "bulk_density", "granule_api_rsd", "drying_time",
            "sublot_yield"]
AGG_SD = ["granule_lod", "granule_d50"]
S2_FEATURES: list[str] = (
    [f"{k}_mean" for k in AGG_MEAN] + [f"{k}_sd" for k in AGG_SD]
    + ["inlet_air_temp_mean", "api_d50_mean", "api_assay_mean", "pvp_k_value_mean", "mgst_ssa", "ambient_rh"]
    + list(S2_PARAMS)
    # engineered, literature-backed: lubrication scales with blender revolutions and lubricant surface area
    + ["blend_revolutions", "lubricant_exposure"]
)
S2_TARGETS: list[str] = [*CQA_KEYS, "batch_yield", "cycle_time"]


def s1_frame(sublots: pd.DataFrame) -> pd.DataFrame:
    return sublots[S1_FEATURES].astype(float)


def s2_frame(batches: pd.DataFrame, sublots: pd.DataFrame) -> pd.DataFrame:
    g = sublots.groupby("batch_no")
    df = pd.DataFrame(index=batches["batch_no"].values)
    for k in AGG_MEAN:
        df[f"{k}_mean"] = g[k].mean()
    for k in AGG_SD:
        df[f"{k}_sd"] = g[k].std(ddof=0)
    df["inlet_air_temp_mean"] = g["inlet_air_temp"].mean()
    b = batches.set_index("batch_no")
    for k in ("api_d50_mean", "api_assay_mean", "pvp_k_value_mean", "mgst_ssa", "ambient_rh", *S2_PARAMS):
        df[k] = b[k]
    _engineer(df)
    return df[S2_FEATURES].astype(float)


def _engineer(cols) -> None:
    cols["blend_revolutions"] = cols["blend_time"] * cols["blender_speed"]
    cols["lubricant_exposure"] = cols["blend_revolutions"] * cols["mgst_ssa"] / 9.0


def s2_matrix(ipc_lots: list[dict[str, np.ndarray]], inlet_lots: list[np.ndarray], rm_lots: list[dict],
              rm2: dict, env: dict, p2: dict[str, np.ndarray], extra_sd: dict[str, np.ndarray] | None = None,
              n: int | None = None) -> np.ndarray:
    """Vectorised Stage-2 design matrix. Every value may be a scalar or an array of length n."""
    n = n or max(np.size(v) for d in [*ipc_lots, p2] for v in d.values())
    cols = {}
    for k in AGG_MEAN:
        cols[f"{k}_mean"] = np.mean([np.broadcast_to(lot[k], (n,)) for lot in ipc_lots], axis=0)
    for k in AGG_SD:
        stack = np.stack([np.broadcast_to(lot[k], (n,)) for lot in ipc_lots])
        var = stack.var(axis=0)
        if extra_sd and k in extra_sd:
            var = var + np.broadcast_to(extra_sd[k], (n,)) ** 2
        cols[f"{k}_sd"] = np.sqrt(var)
    cols["inlet_air_temp_mean"] = np.mean([np.broadcast_to(x, (n,)) for x in inlet_lots], axis=0)
    for k in ("api_d50", "api_assay", "pvp_k_value"):
        cols[f"{k}_mean"] = np.mean([np.broadcast_to(r[k], (n,)) for r in rm_lots], axis=0)
    cols["mgst_ssa"] = np.broadcast_to(rm2["mgst_ssa"], (n,))
    cols["ambient_rh"] = np.broadcast_to(env["ambient_rh"], (n,))
    for k in S2_PARAMS:
        cols[k] = np.broadcast_to(p2[k], (n,))
    _engineer(cols)
    return np.column_stack([np.asarray(cols[f], dtype=float) for f in S2_FEATURES])


def s1_matrix(rm: dict, env: dict, p: dict, n: int) -> np.ndarray:
    cols = [np.broadcast_to(np.asarray(rm[k], dtype=float), (n,)) for k in S1_MATERIALS]
    cols.append(np.broadcast_to(np.asarray(env["ambient_rh"], dtype=float), (n,)))
    cols += [np.broadcast_to(np.asarray(p[k], dtype=float), (n,)) for k in S1_PARAMS]
    return np.column_stack(cols)
