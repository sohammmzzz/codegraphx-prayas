"""Raw-material lots (supplier CoA + incoming QC attributes) and seasonal environment."""
from __future__ import annotations

import datetime as dt
import math

import numpy as np

API_SUPPLIERS = {
    # name: (share, d50 mean/sd, moisture mean/sd, assay mean/sd, bulk density mean/sd)
    "Supplier A": (0.7, (50.0, 6.0), (0.28, 0.06), (99.85, 0.20), (0.345, 0.022)),
    "Supplier B": (0.3, (64.0, 8.0), (0.34, 0.08), (99.70, 0.25), (0.315, 0.022)),
}


def monsoon_factor(day: dt.date) -> float:
    """0..1 seasonal humidity bump peaking early August (Indian monsoon)."""
    doy = day.timetuple().tm_yday
    return math.exp(-((doy - 215) / 45.0) ** 2)


def ambient_rh(day: dt.date, rng: np.random.Generator) -> float:
    doy = day.timetuple().tm_yday
    base = 42.0 + 20.0 * monsoon_factor(day) - 8.0 * math.exp(-((doy - 95) / 40.0) ** 2)
    return float(np.clip(base + rng.normal(0, 5.0), 22.0, 80.0))


class LotFactory:
    """Creates raw-material lots with realistic attribute distributions."""

    def __init__(self, rng: np.random.Generator):
        self.rng = rng
        self.counters: dict[str, int] = {}

    def _id(self, prefix: str, day: dt.date) -> str:
        key = f"{prefix}{day.year}"
        self.counters[key] = self.counters.get(key, 0) + 1
        return f"{prefix}-{day.strftime('%y')}-{self.counters[key]:04d}"

    def api_lot(self, day: dt.date, supplier: str | None = None, kind: str | None = None) -> dict:
        r = self.rng
        if supplier is None:
            supplier = "Supplier A" if r.random() < API_SUPPLIERS["Supplier A"][0] else "Supplier B"
        _, d50, moist, assay, bd = API_SUPPLIERS[supplier]
        lot = {
            "lot_id": self._id("API", day), "supplier": supplier,
            "api_d50": float(np.clip(r.normal(*d50), 25.0, 98.0)),
            "api_moisture": float(np.clip(r.normal(*moist) + 0.06 * monsoon_factor(day), 0.08, 0.78)),
            "api_assay": float(np.clip(r.normal(*assay), 99.05, 100.6)),
            "api_bulk_density": float(np.clip(r.normal(*bd), 0.22, 0.48)),
        }
        kind = kind or ("wet" if r.random() < 0.03 else "coarse" if r.random() < 0.03 else None)
        if kind == "wet":
            lot["api_moisture"] = float(r.uniform(0.55, 0.75))
        elif kind == "coarse":
            lot["api_d50"] = float(r.uniform(80.0, 95.0))
        elif kind == "fine":
            lot["api_d50"] = float(r.uniform(28.0, 36.0))
        return lot

    def mcc_lot(self, day: dt.date, kind: str | None = None) -> dict:
        r = self.rng
        m = 4.4 + 0.7 * monsoon_factor(day) + r.normal(0, 0.45)
        if kind == "wet":
            m = r.uniform(5.9, 6.6)
        return {"lot_id": self._id("MCC", day), "mcc_moisture": float(np.clip(m, 2.6, 6.8))}

    def pvp_lot(self, day: dt.date) -> dict:
        return {"lot_id": self._id("PVP", day), "pvp_k_value": float(np.clip(self.rng.normal(29.6, 0.9), 27.2, 32.2))}

    def mgst_lot(self, day: dt.date, kind: str | None = None) -> dict:
        ssa = self.rng.normal(9.0, 1.4)
        if kind == "high_ssa":
            ssa = self.rng.uniform(11.8, 13.0)
        return {"lot_id": self._id("MGS", day), "mgst_ssa": float(np.clip(ssa, 5.0, 13.2))}


class LotInventory:
    """Sequentially consumes lots — a lot is used until its quantity runs out, so
    consecutive sub-lots (even within one batch) can come from different lots."""

    CAPACITY = {"api": (4, 8), "mcc": (9, 15), "pvp": (24, 36), "mgst": (14, 24)}

    def __init__(self, factory: LotFactory):
        self.f = factory
        self.current: dict[str, dict] = {}
        self.remaining: dict[str, int] = {}

    def take(self, kind: str, day: dt.date) -> dict:
        if self.remaining.get(kind, 0) <= 0:
            lo, hi = self.CAPACITY[kind]
            self.remaining[kind] = int(self.f.rng.integers(lo, hi + 1))
            maker = {"api": self.f.api_lot, "mcc": self.f.mcc_lot, "pvp": self.f.pvp_lot, "mgst": self.f.mgst_lot}[kind]
            self.current[kind] = maker(day)
        self.remaining[kind] -= 1
        return self.current[kind]
