"""Loads the historical database and trained artifacts; serves batch-level queries."""
from __future__ import annotations

import json
import logging
import math
from functools import lru_cache

import joblib
import numpy as np
import pandas as pd

from .. import config
from ..analytics.desirability import score_one
from ..analytics.monitoring import CANONICAL, GRID, MONITORED, align
from ..analytics.optimizer import RecipeOptimizer, context_from_batch
from ..domain.spec import CQA_KEYS, IIOT_FEATURES, KPIS, S1_PARAMS, S2_PARAMS, SUBLOT_IPC_KEYS, meta
from ..sim import replay

log = logging.getLogger("golden-batch")

ARTIFACTS = ("model.joblib", "monitors.joblib", "analysis.json", "envelopes.json", "model_card.json")
LIST_COLUMNS = ["batch_no", "date", "start", "campaign", "mbr_version", "status", "golden", "gbi", "D_quality",
                "right_first_time", "oos", "events", *CQA_KEYS, "batch_yield", "cycle_time", "ambient_rh",
                "mgst_ssa", "api_d50_mean"]


def _clean(v):
    if isinstance(v, (np.floating, float)):
        return None if not math.isfinite(float(v)) else float(v)
    if isinstance(v, (np.integer,)):
        return int(v)
    if isinstance(v, (np.bool_,)):
        return bool(v)
    return v


def records(df: pd.DataFrame) -> list[dict]:
    return [{k: _clean(v) for k, v in r.items()} for r in df.to_dict("records")]


class Store:
    def __init__(self):
        self.ensure_built()
        d, a = config.DATA_DIR, config.ARTIFACT_DIR
        self.batches = pd.read_csv(d / "batches.csv")
        self.sublots = pd.read_csv(d / "sublots.csv")
        self.lots = pd.read_csv(d / "lots.csv")
        for df in (self.batches, self.sublots):
            df["events"] = df["events"].fillna("")
        self.batches["oos"] = self.batches["oos"].fillna("")
        self.batches["golden"] = self.batches["golden"].astype(bool)
        self.batches["right_first_time"] = self.batches["right_first_time"].astype(bool)
        self.analysis = json.loads((a / "analysis.json").read_text())
        self.envelopes = json.loads((a / "envelopes.json").read_text())
        self.model_card = json.loads((a / "model_card.json").read_text())
        try:
            self.model = joblib.load(a / "model.joblib")
            self.monitors = joblib.load(a / "monitors.joblib")
        except Exception as exc:  # pickles from a different numpy/scikit-learn version
            log.warning("Could not load model artifacts (%r) — rebuilding them with the installed libraries", exc)
            from ..pipeline import build
            build(fast=True)
            self.analysis = json.loads((a / "analysis.json").read_text())
            self.envelopes = json.loads((a / "envelopes.json").read_text())
            self.model_card = json.loads((a / "model_card.json").read_text())
            self.model = joblib.load(a / "model.joblib")
            self.monitors = joblib.load(a / "monitors.joblib")
        self.golden = self.analysis["golden"]
        self.golden_recipe = self.golden["recipe"]
        self.optimizer = RecipeOptimizer(self.model, self.golden_recipe)
        self._bidx = self.batches.set_index("batch_no", drop=False)
        self._subs = {bn: g.sort_values("lot") for bn, g in self.sublots.groupby("batch_no")}
        log.info("Loaded %d batches, %d sub-lots; golden set %d", len(self.batches), len(self.sublots),
                 self.golden["count"])

    @staticmethod
    def ensure_built() -> None:
        missing = [f for f in ARTIFACTS if not (config.ARTIFACT_DIR / f).exists()]
        missing += [f for f in ("batches.csv", "sublots.csv", "lots.csv") if not (config.DATA_DIR / f).exists()]
        if missing:
            log.warning("Artifacts missing (%s) — running the build pipeline once (takes a few minutes)", missing)
            from ..pipeline import build
            build(fast=True)

    # ---- metadata --------------------------------------------------------------------------
    def meta(self) -> dict:
        return meta() | {
            "golden": {k: self.golden[k] for k in ("threshold", "count", "reference", "recipe", "quantile")},
            "monitoring": {"signals": MONITORED, "canonical": CANONICAL, "grid": len(GRID)},
            "phase_durations": self.analysis["phase_durations"],
        }

    # ---- batches ---------------------------------------------------------------------------
    def batch_list(self, status: str | None = None, golden: bool | None = None, q: str | None = None,
                   sort: str = "date", order: str = "desc", limit: int = 1000, offset: int = 0) -> dict:
        df = self.batches
        if status:
            df = df[df["status"].str.lower() == status.lower()]
        if golden is not None:
            df = df[df["golden"] == golden]
        if q:
            df = df[df["batch_no"].str.contains(q, case=False)]
        if sort in df.columns:
            df = df.sort_values(sort, ascending=(order == "asc"))
        total = len(df)
        page = df.iloc[offset: offset + limit]
        return {"total": total, "rows": records(page[[c for c in LIST_COLUMNS if c in page.columns]])}

    def has(self, batch_no: str) -> bool:
        return batch_no in self._bidx.index

    def _inputs(self, batch_no: str) -> dict:
        row = self._bidx.loc[batch_no].to_dict()
        return replay.batch_inputs(row, self._subs[batch_no].to_dict("records"))

    def batch_detail(self, batch_no: str) -> dict:
        row = self._bidx.loc[batch_no].to_dict()
        subs = self._subs[batch_no]
        lot_ids = set(subs[["api_lot", "mcc_lot", "pvp_lot"]].values.ravel()) | {row["mgst_lot"]}
        lots = self.lots[self.lots["lot_id"].isin(lot_ids)]
        d = {k.removeprefix("d_"): row[k] for k in row if k.startswith("d_")}
        sub_cols = ["sublot_id", "lot", "seed", "api_lot", "api_supplier", "mcc_lot", "pvp_lot",
                    *[c for c in subs.columns if c.startswith("sp_")], *S1_PARAMS, *SUBLOT_IPC_KEYS,
                    "api_d50", "api_moisture", "api_assay", "api_bulk_density", "mcc_moisture", "pvp_k_value",
                    "events", *IIOT_FEATURES]
        rank = int((self.batches["gbi"] > row["gbi"]).sum()) + 1
        return {
            "batch": {k: _clean(v) for k, v in row.items()},
            "sublots": records(subs[[c for c in sub_cols if c in subs.columns]]),
            "lots": records(lots),
            "desirability": {k: _clean(v) for k, v in d.items()},
            "rank": rank, "of": int(len(self.batches)),
            "golden_threshold": self.golden["threshold"],
        }

    @lru_cache(maxsize=64)
    def batch_trajectories(self, batch_no: str) -> dict:
        inp = self._inputs(batch_no)
        tr = replay.run(inp, trajectories=True)["trajectories"]

        def pack(traj, phase):
            al = align(traj, phase)
            return {"duration": float(traj["t"][-1]),
                    "landmarks": [float(x) for x in traj["_lm"]],
                    "aligned": {k: [None if not np.isfinite(x) else round(float(x), 4) for x in v]
                                for k, v in al.items()}}

        out = {"grid": GRID.round(3).tolist(), "sublots": {}, "batch": {}}
        for lot, lot_tr in zip(("A", "B", "C"), tr["sublots"]):
            out["sublots"][lot] = {ph: pack(lot_tr[ph], ph) for ph in ("granulation", "drying", "milling")}
        out["batch"] = {ph: pack(tr[ph], ph) for ph in ("blending", "compression")}
        return out

    @lru_cache(maxsize=64)
    def batch_advice(self, batch_no: str) -> dict:
        """What the golden-batch advisor would have recommended before this batch started,
        and what the digital twin says would have happened (same materials, events and luck)."""
        inp = self._inputs(batch_no)
        res = self.optimizer.optimize(context_from_batch(inp))
        cf = replay.counterfactual(inp, res["recipe"]["lots"], res["recipe"]["stage2"])
        sim = score_one(cf["cqa"] | cf["kpi"])
        row = self._bidx.loc[batch_no]
        return res | {"simulated": {
            "actual": {"gbi": float(row["gbi"]), "rft": bool(row["right_first_time"]),
                       "cqa": {k: float(row[k]) for k in CQA_KEYS}, "kpi": {q.key: float(row[q.key]) for q in KPIS}},
            "advisor": {"gbi": sim["gbi"], "rft": sim["right_first_time"], "cqa": cf["cqa"], "kpi": cf["kpi"]},
        }}

    # ---- what-if ---------------------------------------------------------------------------
    @staticmethod
    def whatif_context(body: dict):
        from ..analytics.optimizer import OptContext
        rm = body["rm"]
        rm_lots = body.get("rm_lots") or [rm, rm, rm]
        params = body["params"]
        return OptContext(
            rm_lots=[{k: float(v) for k, v in r.items()} for r in rm_lots],
            rm2={"mgst_ssa": float(body["mgst_ssa"])}, env={"ambient_rh": float(body["ambient_rh"])},
            p_lots=[{k: float(params[k]) for k in S1_PARAMS} for _ in range(3)],
            p2={k: float(params[k]) for k in S2_PARAMS})
