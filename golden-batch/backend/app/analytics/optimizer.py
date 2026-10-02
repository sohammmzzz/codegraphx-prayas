"""Prescriptive recipe optimisation — "what should we tweak to make this a golden batch?"

Given what is already fixed for the batch in hand — raw-material lots, process-air
humidity, sub-lots already granulated (with their measured or IIoT-estimated IPC),
phases already running — find the setpoints of the *remaining* phases that maximise

    score = ln(GBI_soft / 100)                          predicted golden-batch index
          + 0.6 ln P(all CQAs in spec)                  robustness to model error
          - w_move * sum((delta / span)^2)              prefer small, practical tweaks
          - 3 * max(0, support - 1)^2                   stay inside proven experience

using differential evolution over the surrogate model (vectorised over the population).
Stage-1 setpoints are shared by all pending sub-lots (one recipe per batch, as in the
master batch record); Stage-2 setpoints are decided once for the combined batch.
This is model-predictive *feed-forward* control: as soon as sub-lot A is made, its IPC
replaces the prediction and the recipe for B, C and Stage 2 is re-optimised.
"""
from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from scipy.optimize import differential_evolution

from ..domain.spec import CQA_BY_KEY, CQAS, PARAM_BY_KEY, S1_PARAMS, S2_PARAMS, SUBLOT_IDS
from .models import HierarchicalModel, outcome, row_dict

# setpoints are latched per phase (ISA-88): a sub-lot's dryer settings can still be changed
# while it is being granulated, the press settings while the batch is being blended
GRAN_KEYS = ("binder_liquid", "spray_rate", "impeller_speed", "wet_massing_time")
DRY_KEYS = ("inlet_air_temp", "airflow")
BLEND_KEYS = ("blend_time", "blender_speed")
PRESS_KEYS = ("compression_force", "turret_speed")
LOT_FREE = {"pending": set(GRAN_KEYS) | set(DRY_KEYS), "drying_pending": set(DRY_KEYS)}
S2_FREE = {"pending": set(BLEND_KEYS) | set(PRESS_KEYS), "press_pending": set(PRESS_KEYS)}


@dataclass
class OptContext:
    rm_lots: list[dict]
    rm2: dict
    env: dict
    p_lots: list[dict]  # current setpoints of each sub-lot
    p2: dict  # current Stage-2 setpoints
    # per sub-lot: pending | drying_pending (granulation latched) | locked (running) | done (IPC known)
    lot_status: list[str] = field(default_factory=lambda: ["pending"] * 3)
    lot_ipc: list[dict | None] = field(default_factory=lambda: [None] * 3)
    lot_inlet: list[float | None] = field(default_factory=lambda: [None] * 3)
    s2_status: str = "pending"  # pending | press_pending (blend latched) | locked | done

    def lot_free(self, i: int) -> set:
        return LOT_FREE.get(self.lot_status[i], set())

    def s2_free(self) -> set:
        return S2_FREE.get(self.s2_status, set())


def _step(key: str, v: float) -> float:
    p = PARAM_BY_KEY[key]
    v = float(np.clip(v, p.min, p.max))
    return round(round(v / p.step) * p.step, p.decimals)


class RecipeOptimizer:
    def __init__(self, model: HierarchicalModel, golden_recipe: dict, move_weight: float = 0.05):
        self.model = model
        self.golden = golden_recipe
        self.move_weight = move_weight

    # ---- evaluation ---------------------------------------------------------------------
    def decision_keys(self, ctx: OptContext) -> list[str]:
        free = set().union(*(ctx.lot_free(i) for i in range(len(SUBLOT_IDS)))) | ctx.s2_free()
        return [k for k in (*S1_PARAMS, *S2_PARAMS) if k in free]

    def _current_value(self, ctx: OptContext, key: str) -> float:
        if key in S2_PARAMS:
            return float(ctx.p2[key])
        for i in range(len(SUBLOT_IDS)):
            if key in ctx.lot_free(i):
                return float(ctx.p_lots[i][key])
        return float(ctx.p_lots[0][key])

    def predict(self, ctx: OptContext, X: np.ndarray | None = None, keys: list[str] | None = None) -> tuple:
        """Predict for candidate setpoint rows X (n x len(keys)); X=None -> current recipe."""
        keys = keys or []
        n = 1 if X is None else X.shape[0]
        cand = {k: X[:, j] for j, k in enumerate(keys)} if X is not None else {}
        p_lots = []
        for i in range(len(SUBLOT_IDS)):
            base, free = ctx.p_lots[i], ctx.lot_free(i)
            p_lots.append({k: cand.get(k, base[k]) if k in free else base[k] for k in S1_PARAMS})
        free2 = ctx.s2_free()
        p2 = {k: cand.get(k, ctx.p2[k]) if k in free2 else ctx.p2[k] for k in S2_PARAMS}
        known = [ipc if st == "done" else None for st, ipc in zip(ctx.lot_status, ctx.lot_ipc)]
        pred = self.model.predict_rows(ctx.rm_lots, ctx.rm2, ctx.env, p_lots, p2, known, ctx.lot_inlet, n=n)
        oc = outcome(pred["mu"], pred["sigma"])
        support = self.model.support_ratio(pred)
        return pred, oc, support

    def _score(self, oc: dict, support: np.ndarray, X: np.ndarray, x0: np.ndarray, spans: np.ndarray) -> np.ndarray:
        move = np.sum(((X - x0) / spans) ** 2, axis=1)
        return (np.log(np.clip(oc["gbi_soft"], 1e-3, None) / 100.0)
                + 0.6 * np.log(np.clip(oc["p_in_spec"], 1e-6, 1.0))
                - self.move_weight * move
                - 3.0 * np.maximum(0.0, support - 1.0) ** 2)

    # ---- optimisation -------------------------------------------------------------------
    def optimize(self, ctx: OptContext, maxiter: int = 45, popsize: int = 9, seed: int = 0) -> dict:
        keys = self.decision_keys(ctx)
        cur_pred, cur_oc, cur_sup = self.predict(ctx)
        current = row_dict(cur_pred, cur_oc) | {"support": float(cur_sup[0])}
        if not keys:
            return {"keys": [], "current": current, "recommended": current, "tweaks": [], "gain": 0.0,
                    "recipe": self._recipe(ctx, {}), "status": "locked"}

        x0 = np.array([self._current_value(ctx, k) for k in keys], dtype=float)
        lo = np.array([PARAM_BY_KEY[k].min for k in keys])
        hi = np.array([PARAM_BY_KEY[k].max for k in keys])
        spans = hi - lo

        def f(xT: np.ndarray) -> np.ndarray:
            X = np.atleast_2d(xT.T) if xT.ndim == 2 else xT[None, :]
            _, oc, sup = self.predict(ctx, X, keys)
            return -self._score(oc, sup, X, x0, spans)

        rng = np.random.default_rng(seed)
        n_pop = max(popsize * len(keys), 20)
        golden = np.array([self.golden.get(k, x0[j]) for j, k in enumerate(keys)])
        init = lo + rng.random((n_pop, len(keys))) * spans
        init[0], init[1], init[2] = x0, golden, 0.5 * (x0 + golden)
        init[3:8] = np.clip(golden + rng.normal(0, 0.06, (5, len(keys))) * spans, lo, hi)
        res = differential_evolution(f, list(zip(lo, hi)), init=init, maxiter=maxiter, tol=1e-8, seed=seed,
                                     polish=False, vectorized=True, updating="deferred", mutation=(0.5, 1.0),
                                     recombination=0.8)
        best = np.array([_step(k, v) for k, v in zip(keys, res.x)])

        # prune tweaks that are too small to matter in practice ...
        min_move = np.array([max(PARAM_BY_KEY[k].step, 0.03 * PARAM_BY_KEY[k].span) for k in keys])
        best = np.where(np.abs(best - x0) < min_move, x0, best)
        # ... then greedily drop the tweak with the smallest marginal value until every remaining
        # tweak is worth at least `min_gain` (relative GBI) — operators want few, meaningful changes
        best = self._sparsify(ctx, keys, x0, best, spans)
        rec_pred, rec_oc, rec_sup = self.predict(ctx, best[None, :], keys)
        rec_score = self._score(rec_oc, rec_sup, best[None, :], x0, spans)[0]
        cur_score = self._score(cur_oc, cur_sup, x0[None, :], x0, spans)[0]
        if rec_score <= cur_score:  # nothing better than the current recipe
            best, rec_pred, rec_oc, rec_sup = x0.copy(), cur_pred, cur_oc, cur_sup
        recommended = row_dict(rec_pred, rec_oc) | {"support": float(rec_sup[0])}
        tweaks = self._explain(ctx, keys, x0, best, rec_oc, rec_pred)
        rec_values = dict(zip(keys, best.tolist()))
        return {
            "keys": keys, "current": current, "recommended": recommended, "tweaks": tweaks,
            "gain": recommended["gbi_soft"] - current["gbi_soft"],
            "recipe": self._recipe(ctx, rec_values), "status": "ok",
        }

    def _sparsify(self, ctx, keys, x0, best, spans, min_gain: float = 0.006) -> np.ndarray:
        best = best.copy()
        while True:
            changed = [j for j in range(len(keys)) if abs(best[j] - x0[j]) > 1e-9]
            if not changed:
                return best
            variants = np.repeat(best[None, :], len(changed) + 1, axis=0)
            for r, j in enumerate(changed, start=1):
                variants[r, j] = x0[j]
            _, oc, sup = self.predict(ctx, variants, keys)
            sc = self._score(oc, sup, variants, x0, spans)
            marginal = sc[0] - sc[1:]
            r = int(np.argmin(marginal))
            if marginal[r] >= min_gain:
                return best
            best[changed[r]] = x0[changed[r]]

    def _recipe(self, ctx: OptContext, values: dict) -> dict:
        lots = []
        for i in range(len(SUBLOT_IDS)):
            free = ctx.lot_free(i)
            lots.append(dict(ctx.p_lots[i]) | {k: v for k, v in values.items() if k in free})
        free2 = ctx.s2_free()
        p2 = dict(ctx.p2) | {k: v for k, v in values.items() if k in free2}
        return {"lots": lots, "stage2": p2}

    def _explain(self, ctx, keys, x0, best, rec_oc, rec_pred) -> list[dict]:
        changed = [j for j in range(len(keys)) if abs(best[j] - x0[j]) > 1e-9]
        if not changed:
            return []
        variants = np.repeat(best[None, :], len(changed), axis=0)
        for r, j in enumerate(changed):
            variants[r, j] = x0[j]
        v_pred, v_oc, _ = self.predict(ctx, variants, keys)
        tweaks = []
        for r, j in enumerate(changed):
            k = keys[j]
            p = PARAM_BY_KEY[k]
            pending = [lot for i, lot in enumerate(SUBLOT_IDS) if k in ctx.lot_free(i)]
            effects = []
            for q in CQAS:
                before, after = float(v_pred["mu"][q.key][r]), float(rec_pred["mu"][q.key][0])
                dd = float(rec_oc["d"][q.key][0] - v_oc["d"][q.key][r])
                if abs(dd) > 0.01:
                    effects.append({"cqa": q.key, "label": q.label, "unit": q.unit, "from": before, "to": after,
                                    "delta_d": dd, "weighted": dd * q.weight})
            effects.sort(key=lambda e: -abs(e["weighted"]))
            impact = float(rec_oc["gbi_soft"][0] - v_oc["gbi_soft"][r])
            tweaks.append({
                "key": k, "label": p.label, "unit": p.unit, "stage": p.stage, "unit_op": p.unit_op,
                "scope": ("Sub-lot" + ("s " if len(pending) > 1 else " ") + ", ".join(pending)) if p.stage == "S1"
                else "Final blend & compression",
                "current": float(x0[j]), "recommended": float(best[j]), "delta": float(best[j] - x0[j]),
                "delta_pct_span": float((best[j] - x0[j]) / p.span * 100), "impact_gbi": impact,
                "effects": effects[:4], "rationale": _rationale(k, best[j] - x0[j], effects),
            })
        tweaks.sort(key=lambda t: -abs(t["impact_gbi"]))
        return tweaks


def _rationale(key: str, delta: float, effects: list[dict]) -> str:
    verb = "Increase" if delta > 0 else "Reduce"
    p = PARAM_BY_KEY[key]
    head = f"{verb} {p.label.lower()} by {abs(delta):.{p.decimals}f} {p.unit}".strip()
    good = [e for e in effects if e["delta_d"] > 0][:2]
    bad = [e for e in effects if e["delta_d"] < 0][:1]
    parts = []
    for e in good:
        q = CQA_BY_KEY[e["cqa"]]
        parts.append(f"{q.label.lower()} {e['from']:.{q.decimals}f} → {e['to']:.{q.decimals}f}{(' ' + q.unit) if q.unit else ''}")
    text = head + (" — improves " + ", ".join(parts) if parts else "")
    if bad:
        q = CQA_BY_KEY[bad[0]["cqa"]]
        text += f" (small trade-off on {q.label.lower()})"
    return text


def context_from_batch(inp: dict, use_setpoints: bool = True) -> OptContext:
    """Pre-batch context for a recorded batch (everything still pending)."""
    lots = inp["sp_lots"] if use_setpoints else inp["p_lots"]
    p2 = inp["sp2"] if use_setpoints else inp["p2"]
    return OptContext(rm_lots=inp["rm_lots"], rm2=inp["rm2"], env={"ambient_rh": inp["env"]["ambient_rh"]},
                      p_lots=[dict(x) for x in lots], p2=dict(p2))
