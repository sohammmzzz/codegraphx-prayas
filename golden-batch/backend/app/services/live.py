"""Live control-room simulation.

A single production line runs batch after batch in (accelerated) real time:

  dispensing -> [granulation A -> drying A -> milling A]
                [granulation B -> drying B -> milling B]   pipelined: units work in parallel
                [granulation C -> drying C -> milling C]
             -> final blending -> compression -> QC release

* Setpoints are latched when each phase starts (ISA-88). Until then the operator — or the
  golden-batch advisor in autopilot — can tweak them.
* Equipment / weather / raw-material disturbances can be injected at any time; a running
  phase is re-planned from the current moment with a smooth splice of its IIoT trajectory.
* Every IIoT sample is checked against the golden envelope and scored with the golden
  T²/SPE phase model; persistent deviations raise alarms with contribution analysis.
* When a sub-lot finishes, the IIoT soft sensor estimates its IPC immediately; lab results
  follow later. The advisor re-optimises the remaining recipe each time knowledge changes.
"""
from __future__ import annotations

import asyncio
import copy
import datetime as dt
import functools
import json
import logging
import math
import multiprocessing
import os
import time
from collections import deque
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, field

import numpy as np

from ..analytics.desirability import score_one
from ..analytics.features import VM_FEATURES, s1_matrix
from ..analytics.models import row_dict
from ..analytics.monitoring import MONITORED, maturity, phase_inputs
from ..analytics.optimizer import BLEND_KEYS, DRY_KEYS, GRAN_KEYS, PRESS_KEYS, OptContext
from ..domain.spec import (CQA_BY_KEY, CQA_KEYS, PARAM_BY_KEY, PARAMETERS, PHASE_BY_KEY, S1_MATERIALS, S1_PARAMS,
                           S2_PARAMS, SUBLOT_IDS, SUBLOT_IPC)
from ..sim import iiot, process
from ..sim.history import execute
from ..sim.rawmaterials import LotFactory, LotInventory, ambient_rh
from .. import config
from . import worker
from .store import Store

log = logging.getLogger("golden-batch.live")

TICK_S = 0.25
BASE_RATE = 1.0  # simulated minutes per wall-clock second at speed 1x
LAPSE = 4.0  # extra time-lapse while only the press / QC lab is busy
QC_MIN = 60.0
LAB_DELAY_MIN = 20.0
HOLD_WALL_S = 7.0
CUMULATIVE = {"liquid_added", "revolutions", "tablets_produced", "weighed_kg"}
SPEEDS = (0.5, 1, 2, 3, 5, 10, 20)

PHASE_KEYS = {"granulation": GRAN_KEYS, "drying": DRY_KEYS, "milling": (), "blending": BLEND_KEYS,
              "compression": PRESS_KEYS, "dispensing": (), "qc": ()}
UNIT_OF = {"dispensing": "RM", "granulation": "GRAN", "drying": "FBD", "milling": "MILL", "blending": "BLEND",
           "compression": "PRESS", "qc": "QC"}

DISTURBANCES = {
    "nozzle_clog": {"label": "Spray nozzle partial blockage", "unit": "GRAN", "level": "warning"},
    "heater_fault": {"label": "Dryer heater degradation", "unit": "FBD", "level": "warning"},
    "fan_degradation": {"label": "Dryer fan degradation", "unit": "FBD", "level": "warning"},
    "punch_wear": {"label": "Punch tooling wear", "unit": "PRESS", "level": "warning"},
    "humid_weather": {"label": "Humid weather front", "unit": None, "level": "warning"},
    "wet_api_lot": {"label": "Wet API lot received", "unit": "RM", "level": "warning"},
    "coarse_api_lot": {"label": "Coarse API lot received", "unit": "RM", "level": "warning"},
    "wet_mcc_lot": {"label": "Wet MCC lot received", "unit": "RM", "level": "warning"},
    "high_ssa_mgst": {"label": "High-surface-area Mg stearate lot", "unit": "RM", "level": "warning"},
}
SCENARIOS = {"normal": "Routine", "wet_api_lot": "Wet API lot", "coarse_api_lot": "Coarse API lot",
             "wet_mcc_lot": "Wet MCC lot", "humid_weather": "Humid monsoon day",
             "high_ssa_mgst": "High-SSA Mg stearate"}


def _r(x, nd=3):
    if x is None:
        return None
    x = float(x)
    return None if not math.isfinite(x) else round(x, nd)


def _jsonable(o):
    if isinstance(o, dict):
        return {k: _jsonable(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_jsonable(v) for v in o]
    if isinstance(o, (np.floating, float)):
        return _r(o, 5)
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (np.bool_,)):
        return bool(o)
    if isinstance(o, np.ndarray):
        return [_jsonable(v) for v in o.tolist()]
    return o


class ClientConn:
    """One WebSocket client with its own bounded send queue — a slow browser never stalls the plant."""

    def __init__(self, ws, maxsize: int = 12):
        self.ws = ws
        self.queue: asyncio.Queue[str] = asyncio.Queue(maxsize=maxsize)
        self.resync = False
        self.task: asyncio.Task | None = None


@dataclass
class Run:
    id: str
    phase: str
    lot: str | None
    status: str = "pending"  # pending | running | done
    start: float | None = None
    end: float | None = None
    sp: dict = field(default_factory=dict)
    actual: dict = field(default_factory=dict)
    eff: dict = field(default_factory=dict)
    traj: dict | None = None
    revealed: int = 0
    disturbances: list = field(default_factory=list)
    mon: dict = field(default_factory=lambda: {"t2": [], "spe": [], "m": []})
    out_count: dict = field(default_factory=dict)
    alarmed: set = field(default_factory=set)
    spe_streak: int = 0
    sent: int = 0  # samples already broadcast
    expected: np.ndarray | None = None  # recipe-adaptive expected trajectory (grid x monitored signals)

    @property
    def unit(self) -> str:
        return UNIT_OF[self.phase]

    def meta(self) -> dict:
        return {"id": self.id, "phase": self.phase, "unit": self.unit, "lot": self.lot, "status": self.status,
                "start": _r(self.start), "end": _r(self.end), "sp": self.sp, "actual": self.eff or self.actual,
                "landmarks": [_r(x) for x in self.traj["_lm"]] if self.traj and "_lm" in self.traj else None,
                "disturbances": self.disturbances,
                "expected": {s: [_r(v, 3) for v in self.expected[:, j]] for j, s in enumerate(MONITORED[self.phase])}
                if self.expected is not None else None}


class LiveBatch:
    def __init__(self, batch_no: str, started_at: dt.datetime, seed: int, sub_seeds: list[int], rm_lots: list[dict],
                 lot_ids: list[dict], mgst: dict, env: dict, recipe_lots: list[dict], recipe2: dict, scenario: str):
        self.batch_no, self.started_at, self.seed, self.sub_seeds = batch_no, started_at, seed, sub_seeds
        self.rm_lots, self.lot_ids, self.mgst, self.env = rm_lots, lot_ids, mgst, env
        self.recipe_lots, self.recipe2, self.scenario = recipe_lots, recipe2, scenario
        self.t = 0.0
        self.status = "running"
        self.runs: dict[str, Run] = {}
        self.order: list[str] = []
        for ph in ("dispensing",):
            self._add(Run("RM:dispensing", ph, None))
        for lot in SUBLOT_IDS:
            for ph in ("granulation", "drying", "milling"):
                self._add(Run(f"{lot}:{ph}", ph, lot))
        for ph in ("blending", "compression", "qc"):
            self._add(Run(f"S2:{ph}", ph, None))
        self.sub: dict[str, dict] = {lot: {} for lot in SUBLOT_IDS}
        self.stage2: dict = {}
        self.result: dict | None = None
        self.qc_revealed: list[str] = []
        self.armed: dict[str, list[str]] = {}
        self.applied_tweaks = 0
        self.autopilot_used = False
        self.disturbance_log: list[str] = []

    def _add(self, run: Run):
        self.runs[run.id] = run
        self.order.append(run.id)

    def run(self, lot: str | None, phase: str) -> Run:
        return self.runs[f"{lot or ('RM' if phase == 'dispensing' else 'S2')}:{phase}"]

    @property
    def clock(self) -> dt.datetime:
        return self.started_at + dt.timedelta(minutes=self.t)

    def rm_view(self) -> dict:
        return process.batch_material_view(self.rm_lots, {"mgst_ssa": self.mgst["mgst_ssa"]})


class LiveEngine:
    def __init__(self, store: Store, seed: int | None = None):
        self.store = store
        self.rng = np.random.default_rng(seed)
        self.factory = LotFactory(np.random.default_rng(None if seed is None else seed + 1))
        self.inventory = LotInventory(self.factory)
        self.clients: dict = {}  # websocket -> ClientConn
        self.speed = 3.0
        self.paused = False
        self.autopilot = False
        self.continuous = True
        self.batch: LiveBatch | None = None
        self.history: deque = deque(maxlen=40)
        self.events: deque = deque(maxlen=150)
        self.alarms: list[dict] = []
        self.prediction: dict | None = None
        self.advice: dict | None = None
        self.advice_version = 0
        self.advice_dirty = False
        self.opt_future: asyncio.Future | None = None
        self.optimizing = False
        self.state_dirty = True
        self.samples: dict[str, dict] = {}
        self.outbox: list[dict] = []
        self.next_batch_at: float | None = None
        self.plant_clock = dt.datetime.now().replace(second=0, microsecond=0)
        self.month_seq: dict[str, int] = {}
        self.pending_scenario: str | None = None
        self._task: asyncio.Task | None = None
        self.pool: ProcessPoolExecutor | None = None
        self.live_maxiter = 30
        self.event_seq = 0

    def _start_pool(self) -> None:
        # the spawned worker inherits these at its numpy import: keep the optimiser to two BLAS threads
        # so it never starves the simulation loop or the user's browser
        blas = ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS")
        saved = {k: os.environ.get(k) for k in blas}
        os.environ.update({k: "2" for k in blas})
        try:
            self.pool = ProcessPoolExecutor(
                max_workers=1, mp_context=multiprocessing.get_context("spawn"), initializer=worker.init,
                initargs=(str(config.ARTIFACT_DIR / "model.joblib"), self.store.golden_recipe))
            self.pool.submit(worker.ping).result(timeout=120)
            log.info("advisor worker process ready")
        except Exception as exc:  # restricted environments: fall back to a thread
            log.warning("advisor worker process unavailable (%r) — using a thread", exc)
            self.pool = None
        finally:
            for k, v in saved.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v

    # ==================================================================================
    # lifecycle
    # ==================================================================================
    def start(self, use_process: bool = True):
        if use_process and self.pool is None:
            self._start_pool()
        if self._task is None:
            self._task = asyncio.create_task(self._loop())

    async def stop(self):
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None
        if self.pool is not None:
            procs = list(getattr(self.pool, "_processes", {}).values())
            self.pool.shutdown(wait=False, cancel_futures=True)
            for p in procs:  # do not leave a busy optimiser running after shutdown
                if p.is_alive():
                    p.terminate()
            self.pool = None

    async def _loop(self):
        last = time.monotonic()
        while True:
            await asyncio.sleep(TICK_S)
            now = time.monotonic()
            wall_dt, last = min(now - last, 1.0), now
            try:
                if not self.clients:
                    continue
                self.tick(wall_dt)
                self._maybe_optimize()
                await self.flush()
            except Exception:  # keep the plant running whatever happens
                log.exception("live engine tick failed")

    def tick(self, wall_dt: float) -> None:
        if self.batch is None:
            self.new_batch(self.pending_scenario)
        b = self.batch
        if self.paused:
            return
        if b.status == "complete":
            if self.continuous and self.next_batch_at is not None and time.monotonic() >= self.next_batch_at:
                self.new_batch(self.pending_scenario)
            return
        self.advance(wall_dt * self.speed * BASE_RATE * self.lapse())

    def lapse(self) -> float:
        b = self.batch
        busy = {r.unit for r in b.runs.values() if r.status == "running"}
        return LAPSE if busy and busy <= {"PRESS", "QC"} else 1.0

    # ==================================================================================
    # batches
    # ==================================================================================
    def _next_batch_no(self) -> str:
        ym = self.plant_clock.strftime("%y%m")
        self.month_seq[ym] = self.month_seq.get(ym, 0) + 1
        return f"PCM-{ym}-L{self.month_seq[ym]:02d}"

    def new_batch(self, scenario: str | None = None) -> None:
        if scenario is None and self.continuous and self.rng.random() < 0.35:
            scenario = str(self.rng.choice([s for s in SCENARIOS if s != "normal"]))
        scenario = scenario or "normal"
        self.pending_scenario = None
        if self.batch is not None and self.batch.status != "complete":  # aborted batch: time moves on
            self.plant_clock = self.batch.clock + dt.timedelta(minutes=10)
        day = self.plant_clock.date()
        rm_lots, lot_ids = [], []
        for _ in SUBLOT_IDS:
            api, mcc, pvp = (self.inventory.take(k, day) for k in ("api", "mcc", "pvp"))
            rm_lots.append({k: v for src in (api, mcc, pvp) for k, v in src.items() if k in S1_MATERIALS})
            lot_ids.append({"api_lot": api["lot_id"], "api_supplier": api["supplier"], "mcc_lot": mcc["lot_id"],
                            "pvp_lot": pvp["lot_id"]})
        mg = self.inventory.take("mgst", day)
        mgst = {"lot_id": mg["lot_id"], "mgst_ssa": mg["mgst_ssa"]}
        env = {"ambient_rh": ambient_rh(day, self.rng), "tooling_wear": float(self.rng.uniform(0.0, 0.6))}
        nominal = {p.key: p.nominal for p in PARAMETERS}
        b = LiveBatch(self._next_batch_no(), self.plant_clock, int(self.rng.integers(1, 2**31 - 1)),
                      [int(self.rng.integers(1, 2**31 - 1)) for _ in SUBLOT_IDS], rm_lots, lot_ids, mgst, env,
                      [{k: nominal[k] for k in S1_PARAMS} for _ in SUBLOT_IDS], {k: nominal[k] for k in S2_PARAMS},
                      SCENARIOS.get(scenario, scenario))
        self.batch = b
        self.samples = {rid: {"t": [], "m": [], "v": {}, "t2": [], "spe": []} for rid in b.order}
        self.alarms = []
        self.advice = None
        self.next_batch_at = None
        self.event("info", "MES", f"Batch {b.batch_no} released to the floor — scenario: {b.scenario}")
        if scenario in ("wet_api_lot", "coarse_api_lot", "wet_mcc_lot", "high_ssa_mgst", "humid_weather"):
            self._apply_disturbance(scenario, announce=False)
        self._start_ready()
        self._refresh_prediction()
        self.request_advice()
        self.state_dirty = True

    def _finish_batch(self) -> None:
        b = self.batch
        b.status = "complete"
        res = b.result
        golden = res["gbi"] >= self.store.golden["threshold"]
        verdict = "RELEASED" if res["rft"] else "REJECTED"
        level = "success" if res["rft"] else "alarm"
        self.event(level, "QC", f"{b.batch_no} {verdict} — Golden Batch Index {res['gbi']:.1f}"
                   + (" ★ golden-class batch" if golden else ""))
        self.history.appendleft({
            "batch_no": b.batch_no, "gbi": res["gbi"], "rft": res["rft"], "golden": golden,
            "applied_tweaks": b.applied_tweaks, "autopilot": b.autopilot_used, "scenario": b.scenario,
            "disturbances": list(b.disturbance_log), "cqa": res["cqa"], "kpi": res["kpi"],
            "finished_at": b.clock.isoformat(timespec="minutes"),
        })
        self.plant_clock = b.clock + dt.timedelta(minutes=30)
        self.next_batch_at = time.monotonic() + HOLD_WALL_S
        self.state_dirty = True

    # ==================================================================================
    # time advance
    # ==================================================================================
    def advance(self, dt_min: float) -> None:
        b = self.batch
        target = b.t + dt_min
        for _ in range(200):
            events = [r.end for r in b.runs.values() if r.status == "running" and r.end <= target]
            events += [s["lab_at"] for s in b.sub.values() if "lab_at" in s and "ipc_lab" not in s
                       and s["lab_at"] <= target]
            if not events:
                break
            t_ev = min(events)
            b.t = max(b.t, t_ev)
            self._reveal()
            for r in [r for r in b.runs.values() if r.status == "running" and r.end <= b.t + 1e-9]:
                self._complete(r)
            for lot, s in b.sub.items():
                if "lab_at" in s and "ipc_lab" not in s and s["lab_at"] <= b.t + 1e-9:
                    self._lab_result(lot)
            if b.status == "complete":
                return
            self._start_ready()
        b.t = target
        self._reveal()
        self._qc_progress()

    def _prereqs_done(self, run: Run) -> float | None:
        """Time at which the run may start, or None if it cannot start yet."""
        b = self.batch

        def end(lot, ph):
            r = b.run(lot, ph)
            return r.end if r.status == "done" else None

        idx = SUBLOT_IDS.index(run.lot) if run.lot else None
        prev = SUBLOT_IDS[idx - 1] if idx else None
        if run.phase == "dispensing":
            return 0.0
        if run.phase == "granulation":
            deps = [end(None, "dispensing")] + ([end(prev, "granulation")] if prev else [])
        elif run.phase == "drying":
            deps = [end(run.lot, "granulation")] + ([end(prev, "drying")] if prev else [])
        elif run.phase == "milling":
            deps = [end(run.lot, "drying")] + ([end(prev, "milling")] if prev else [])
        elif run.phase == "blending":
            deps = [end(lot, "milling") for lot in SUBLOT_IDS]
        elif run.phase == "compression":
            deps = [end(None, "blending")]
        else:
            deps = [end(None, "compression")]
        return None if any(d is None for d in deps) else max(deps)

    def _start_ready(self) -> None:
        b = self.batch
        started = True
        while started:
            started = False
            for rid in b.order:
                r = b.runs[rid]
                if r.status != "pending":
                    continue
                t0 = self._prereqs_done(r)
                if t0 is not None and t0 <= b.t + 1e-9:
                    self._start(r, t0)
                    started = True

    # ==================================================================================
    # phase start / generation / completion
    # ==================================================================================
    def _start(self, r: Run, t0: float) -> None:
        b = self.batch
        r.status, r.start = "running", t0
        keys = PHASE_KEYS[r.phase]
        if r.lot:
            r.sp = {k: b.recipe_lots[SUBLOT_IDS.index(r.lot)][k] for k in keys}
        else:
            r.sp = {k: b.recipe2[k] for k in keys}
        r.actual = execute(r.sp, self.rng) if r.sp else {}
        for kind in b.armed.pop(r.unit, []):
            r.actual = self._disturb_params(kind, r.actual, r)
        r.eff = dict(r.actual)
        r.traj = self._generate(r, r.actual)
        r.expected = self._expected(r)
        r.end = t0 + float(r.traj["t"][-1]) if r.traj is not None else t0 + QC_MIN
        if r.phase == "qc":
            self._compute_quality()
        label = PHASE_BY_KEY[r.phase].label if r.phase in PHASE_BY_KEY else r.phase.capitalize()
        who = f"sub-lot {r.lot}" if r.lot else b.batch_no
        self.event("info", r.unit, f"{label} started for {who}"
                   + (f" — setpoints latched: {self._fmt_params(r.sp)}" if r.sp else ""))
        self._refresh_prediction()
        if r.sp:
            self.request_advice()
        self.state_dirty = True

    def _expected(self, r: Run) -> np.ndarray | None:
        """Expected trajectory for the phase given its *setpoints* (disturbances then show as residuals)."""
        mon = self.store.monitors.get(r.phase)
        if mon is None:
            return None
        b = self.batch
        if r.lot:
            i = SUBLOT_IDS.index(r.lot)
            x = phase_inputs(r.phase, sp1=b.recipe_lots[i], rm=b.rm_lots[i], rh=b.env["ambient_rh"])
        else:
            ipc = [b.sub[lot].get("ipc_lab") or b.sub[lot].get("ipc_vm") for lot in SUBLOT_IDS]
            x = phase_inputs(r.phase, sp2=b.recipe2, mgst_ssa=b.mgst["mgst_ssa"], ipc_lots=ipc,
                             pvp_mean=float(np.mean([rm["pvp_k_value"] for rm in b.rm_lots])))
        return mon.expected(x)

    def _p_full(self, r: Run, act: dict) -> dict:
        """Full S1/S2 parameter dict for process functions (latched/effective values of sibling phases)."""
        b = self.batch
        if r.lot:
            i = SUBLOT_IDS.index(r.lot)
            p = dict(b.recipe_lots[i])
            for ph in ("granulation", "drying"):
                rr = b.run(r.lot, ph)
                if rr.status in ("running", "done"):
                    p |= rr.eff
            return p | act
        p = dict(b.recipe2)
        for ph in ("blending", "compression"):
            rr = b.run(None, ph)
            if rr.status in ("running", "done"):
                p |= rr.eff
        return p | act

    def _generate(self, r: Run, act: dict, latent_only: bool = False):
        b = self.batch
        if r.phase == "dispensing":
            t = np.arange(0, process.DISPENSE_MIN + 1e-9, 0.5)
            return {"t": t, "weighed_kg": np.clip(t / process.DISPENSE_MIN, 0, 1) * 461.25, "_lm": np.array([t[-1]])}
        if r.phase == "qc":
            return None
        if r.lot:
            i = SUBLOT_IDS.index(r.lot)
            rm, seed, s = b.rm_lots[i], b.sub_seeds[i], b.sub[r.lot]
            p = self._p_full(r, act)
            if r.phase == "granulation":
                g = process.granulate(rm, p, b.env, seed)
                s["gran"] = g
                return iiot.granulation(g, p, b.env, seed)
            if r.phase == "drying":
                d = process.dry(s["gran"], rm, p, b.env, seed)
                m = process.mill(s["gran"], d, p, rm, seed)
                s["dry"], s["mill"] = d, m
                return iiot.drying(d, m["fines"], p, b.env, seed)
            return iiot.milling(s["mill"], seed)
        p = self._p_full(r, act)
        comb = b.stage2.get("comb")
        if r.phase == "blending":
            comb = process.combine_sublots([b.sub[lot]["truth"] for lot in SUBLOT_IDS])
            bl = process.blend(comb, {"mgst_ssa": b.mgst["mgst_ssa"]}, p, b.seed)
            b.stage2 |= {"comb": comb, "blend": bl}
            return iiot.blending(bl, p, b.seed)
        cp = process.compress(comb, b.stage2["blend"], b.rm_view(), p, b.env, b.seed)
        b.stage2["compress"] = cp
        return iiot.compression(cp, p, b.seed)

    def _complete(self, r: Run) -> None:
        b = self.batch
        self._reveal(final_for=r)
        r.status = "done"
        for a in self.alarms:  # a phase's alarms end with the phase
            if a["run"] == r.id:
                a["active"] = False
        if r.lot:
            i = SUBLOT_IDS.index(r.lot)
            s, rm, seed = b.sub[r.lot], b.rm_lots[i], b.sub_seeds[i]
            p = self._p_full(r, r.eff)
            if r.phase == "granulation":
                s["gran"] = process.granulate(rm, p, b.env, seed)
            elif r.phase == "drying":
                s["dry"] = process.dry(s["gran"], rm, p, b.env, seed)
                s["mill"] = process.mill(s["gran"], s["dry"], p, rm, seed)
            elif r.phase == "milling":
                self._sublot_done(r.lot)
        elif r.phase == "blending":
            b.stage2["blend"] = process.blend(b.stage2["comb"], {"mgst_ssa": b.mgst["mgst_ssa"]},
                                              self._p_full(r, r.eff), b.seed)
        elif r.phase == "compression":
            b.stage2["compress"] = process.compress(b.stage2["comb"], b.stage2["blend"], b.rm_view(),
                                                    self._p_full(r, r.eff), b.env, b.seed)
        elif r.phase == "qc":
            self._qc_progress(final=True)
            self._finish_batch()
            return
        label = PHASE_BY_KEY[r.phase].label if r.phase in PHASE_BY_KEY else r.phase.capitalize()
        self.event("info", r.unit, f"{label} completed for {'sub-lot ' + r.lot if r.lot else b.batch_no}")
        self._refresh_prediction()
        self.state_dirty = True

    def _sublot_done(self, lot: str) -> None:
        """Milling finished: true granule attributes, IIoT soft-sensor IPC now, lab IPC later."""
        b = self.batch
        i = SUBLOT_IDS.index(lot)
        s = b.sub[lot]
        s["truth"] = process.sublot_truth(s["gran"], s["dry"], s["mill"])
        s["ipc_lab_pending"] = process.measure_ipc(s["truth"], s["dry"], b.sub_seeds[i])
        s["lab_at"] = b.t + LAB_DELAY_MIN
        tr = {ph: b.run(lot, ph).traj for ph in ("granulation", "drying", "milling")}
        feats = iiot.sublot_features(tr)
        x = np.array([[feats.get(k, b.rm_lots[i].get(k, b.env.get(k))) for k in VM_FEATURES]], dtype=float)
        vm = {k: float(v[0]) for k, v in self.store.model.predict_vm(x).items()}
        vm["drying_time"] = feats["dry_time"]
        p = self._p_full(b.run(lot, "drying"), b.run(lot, "drying").eff)
        vm["sublot_yield"] = float(self.store.model.predict_s1(s1_matrix(b.rm_lots[i], b.env, p, 1))["sublot_yield"][0])
        s["ipc_vm"] = vm
        s["features"] = feats
        self.event("ai", "SOFT-SENSOR", f"Sub-lot {lot} IIoT soft sensor: LOD {vm['granule_lod']:.2f} %, "
                   f"D50 {vm['granule_d50']:.0f} µm, fines {vm['fines_pct']:.1f} % (lab results in "
                   f"{LAB_DELAY_MIN:.0f} min)")
        self.request_advice()

    def _lab_result(self, lot: str) -> None:
        b = self.batch
        s = b.sub[lot]
        s["ipc_lab"] = s.pop("ipc_lab_pending")
        ipc = s["ipc_lab"]
        flags = []
        for q in SUBLOT_IPC:
            v = ipc.get(q.key)
            if v is None:
                continue
            if (q.lsl is not None and v < q.lsl) or (q.usl is not None and v > q.usl):
                flags.append(q.label)
        lvl = "warning" if flags else "success"
        self.event(lvl, "QC-IPC", f"Sub-lot {lot} lab IPC: LOD {ipc['granule_lod']:.2f} %, D50 "
                   f"{ipc['granule_d50']:.0f} µm, fines {ipc['fines_pct']:.1f} %"
                   + (f" — out of limit: {', '.join(flags)}" if flags else " — within limits"))
        self._refresh_prediction()
        self.request_advice()
        self.state_dirty = True

    def _compute_quality(self) -> None:
        b = self.batch
        comb, bl, cp = b.stage2["comb"], b.stage2["blend"], b.stage2["compress"]
        p2 = self._p_full(b.run(None, "compression"), b.run(None, "compression").eff)
        cqa = process.quality(comb, bl, cp, b.rm_view(), p2, b.env, b.seed)
        batch_yield = comb["sublot_yield"] * 0.996 * cp["compression_yield"] / 100.0
        kpi = {"batch_yield": batch_yield, "cycle_time": b.run(None, "compression").end / 60.0}
        sc = score_one(cqa | kpi)
        b.result = {"cqa": cqa, "kpi": kpi, "gbi": sc["gbi"], "rft": sc["right_first_time"],
                    "d": {k: sc[f"d_{k}"] for k in CQA_KEYS}}

    def _qc_progress(self, final: bool = False) -> None:
        b = self.batch
        r = b.run(None, "qc")
        if r.status not in ("running", "done") or b.result is None:
            return
        frac = 1.0 if final else (b.t - r.start) / max(r.end - r.start, 1e-6)
        n = len(CQA_KEYS)
        due = [k for j, k in enumerate(CQA_KEYS) if frac >= (j + 1) / (n + 1)] if not final else list(CQA_KEYS)
        for k in due:
            if k not in b.qc_revealed:
                b.qc_revealed.append(k)
                q = CQA_BY_KEY[k]
                v = b.result["cqa"][k]
                ok = (q.lsl is None or v >= q.lsl) and (q.usl is None or v <= q.usl)
                self.event("success" if ok else "alarm", "QC",
                           f"{q.label}: {v:.{q.decimals}f} {q.unit} {'✓ within spec' if ok else '✗ OUT OF SPEC'}")
                self.state_dirty = True

    # ==================================================================================
    # IIoT reveal + monitoring
    # ==================================================================================
    def _reveal(self, final_for: Run | None = None) -> None:
        b = self.batch
        for r in b.runs.values():
            if r.status != "running" or r.traj is None:
                continue
            t_abs = r.start + r.traj["t"]
            limit = np.inf if r is final_for else b.t + 1e-9
            n_new = int(np.searchsorted(t_abs, limit, side="right"))
            if n_new <= r.revealed:
                continue
            buf = self.samples[r.id]
            mon = self.store.monitors.get(r.phase)
            env = self.store.envelopes.get(r.phase, {})
            for j in range(r.revealed, n_new):
                tr = float(r.traj["t"][j])
                values = {k: float(v[j]) for k, v in r.traj.items() if k not in ("t", "_lm")}
                m = float(maturity(tr, r.traj["_lm"], r.phase)) if r.phase in MONITORED else tr / r.traj["t"][-1]
                buf["t"].append(_r(tr, 3))
                buf["m"].append(_r(m, 4))
                for k, v in values.items():
                    buf["v"].setdefault(k, []).append(_r(v, 3))
                if mon is not None and r.expected is not None:
                    sc = mon.score(values, m, r.expected)
                    buf["t2"].append(_r(sc["t2"], 3))
                    buf["spe"].append(_r(sc["spe"], 3))
                    self._check_alarms(r, values, m, sc, env)
            r.revealed = n_new

    def _check_alarms(self, r: Run, values: dict, m: float, sc: dict, env: dict) -> None:
        """Univariate: |residual| > 4.5 sd from the expected (recipe-adaptive golden) trajectory for 4
        consecutive samples. Multivariate: T² or SPE beyond 1.5x their 99% limit for 4 samples."""
        j = int(round(m * 100))
        for idx, sig in enumerate(MONITORED.get(r.phase, [])):
            z = sc["z"].get(sig, 0.0)
            v = values.get(sig)
            if v is None or not math.isfinite(v):
                continue
            outside = abs(z) > 4.5
            cnt = r.out_count.get(sig, 0)
            r.out_count[sig] = cnt + 1 if outside else (cnt - 1 if cnt > 3 else 0)
            if outside and r.out_count[sig] >= 4 and sig not in r.alarmed:
                r.alarmed.add(sig)
                meta = next((s for s in PHASE_BY_KEY[r.phase].signals if s.key == sig), None)
                label, unit = (meta.label, meta.unit) if meta else (sig, "")
                exp = float(r.expected[j, idx])
                direction = "above" if v > exp else "below"
                msg = (f"{label} {abs(v - exp):.2f} {unit} {direction} expected golden trajectory "
                       f"({v:.2f} vs {exp:.2f} {unit}, {'sub-lot ' + r.lot if r.lot else 'batch'}, "
                       f"{m * 100:.0f}% of phase)")
                self._alarm(r, sig, "warning", msg)
            elif not outside and r.out_count.get(sig, 0) == 0 and sig in r.alarmed:
                r.alarmed.discard(sig)
                self._clear_alarm(r, sig)
        over = sc["spe"] > sc["spe_limit"] * 1.5 or sc["t2"] > sc["t2_limit"] * 1.5
        r.spe_streak = r.spe_streak + 1 if over else 0
        if r.spe_streak >= 4 and "_mv" not in r.alarmed:
            r.alarmed.add("_mv")
            contrib = {k: abs(sc["spe_contrib"][k]) + abs(sc["t2_contrib"][k]) for k in sc["spe_contrib"]}
            top = sorted(contrib, key=contrib.get, reverse=True)[:2]
            labels = [next((s.label for s in PHASE_BY_KEY[r.phase].signals if s.key == k), k) for k in top]
            stat = ("SPE", sc["spe"], sc["spe_limit"]) if sc["spe"] / sc["spe_limit"] >= sc["t2"] / sc["t2_limit"] \
                else ("Hotelling T²", sc["t2"], sc["t2_limit"])
            self._alarm(r, "_mv", "alarm",
                        f"Multivariate deviation from golden batch in {PHASE_BY_KEY[r.phase].label.lower()} "
                        f"({stat[0]} {stat[1]:.1f} vs 99% limit {stat[2]:.1f}) — top contributors: {', '.join(labels)}")

    def _alarm(self, r: Run, key: str, level: str, msg: str) -> None:
        self.alarms.append({"id": f"{r.id}:{key}", "run": r.id, "unit": r.unit, "level": level, "message": msg,
                            "t": _r(self.batch.t), "clock": self.batch.clock.isoformat(timespec="minutes"),
                            "active": True})
        self.event(level, r.unit, msg)
        self.state_dirty = True

    def _clear_alarm(self, r: Run, key: str) -> None:
        for a in self.alarms:
            if a["id"] == f"{r.id}:{key}" and a["active"]:
                a["active"] = False
        self.state_dirty = True

    # ==================================================================================
    # disturbances
    # ==================================================================================
    def _disturb_params(self, kind: str, act: dict, r: Run) -> dict:
        act = dict(act)
        if kind == "nozzle_clog" and "spray_rate" in act:
            act["spray_rate"] *= 0.68
        elif kind == "heater_fault" and "inlet_air_temp" in act:
            act["inlet_air_temp"] -= 8.0
        elif kind == "fan_degradation" and "airflow" in act:
            act["airflow"] *= 0.82
        r.disturbances.append(DISTURBANCES[kind]["label"])
        return act

    def _apply_disturbance(self, kind: str, announce: bool = True) -> str:
        b = self.batch
        info = DISTURBANCES[kind]
        msg = info["label"]
        if kind in ("nozzle_clog", "heater_fault", "fan_degradation", "punch_wear"):
            unit = info["unit"]
            running = next((r for r in b.runs.values() if r.status == "running" and r.unit == unit), None)
            if kind == "punch_wear":
                b.env["tooling_wear"] = b.env.get("tooling_wear", 0) + 1.2
                if running:
                    self._replan(running, running.actual)
                    msg += " — press re-planned, hardness will drop"
            elif running:
                self._replan(running, self._disturb_params(kind, running.actual, running))
                msg += f" on {unit} (running {'sub-lot ' + running.lot if running.lot else ''})"
            else:
                b.armed.setdefault(unit, []).append(kind)
                msg += f" — will affect the next {unit} phase"
        elif kind == "humid_weather":
            b.env["ambient_rh"] = min(85.0, b.env["ambient_rh"] + 18.0)
            msg += f" — process air now {b.env['ambient_rh']:.0f} %RH"
            for r in b.runs.values():
                if r.status == "running" and r.phase == "drying":
                    self._replan(r, r.actual)
        elif kind in ("wet_api_lot", "coarse_api_lot", "wet_mcc_lot"):
            pending = [i for i, lot in enumerate(SUBLOT_IDS) if b.run(lot, "granulation").status == "pending"]
            if not pending:
                return "All sub-lots already granulated — raw material change not possible"
            day = b.clock.date()
            if kind == "wet_mcc_lot":
                lot = self.factory.mcc_lot(day, kind="wet")
                for i in pending:
                    b.rm_lots[i]["mcc_moisture"] = lot["mcc_moisture"]
                    b.lot_ids[i]["mcc_lot"] = lot["lot_id"]
                msg += f" {lot['lot_id']} (LOD {lot['mcc_moisture']:.2f} %)"
            else:
                lot = self.factory.api_lot(day, kind="wet" if kind == "wet_api_lot" else "coarse")
                for i in pending:
                    for k in ("api_d50", "api_moisture", "api_assay", "api_bulk_density"):
                        b.rm_lots[i][k] = lot[k]
                    b.lot_ids[i] |= {"api_lot": lot["lot_id"], "api_supplier": lot["supplier"]}
                msg += (f" {lot['lot_id']} (water {lot['api_moisture']:.2f} %, D50 {lot['api_d50']:.0f} µm)")
            msg += f" — used for sub-lot(s) {', '.join(SUBLOT_IDS[i] for i in pending)}"
        elif kind == "high_ssa_mgst":
            if b.run(None, "blending").status != "pending":
                return "Blending already started — lubricant lot can no longer change"
            lot = self.factory.mgst_lot(b.clock.date(), kind="high_ssa")
            b.mgst = {"lot_id": lot["lot_id"], "mgst_ssa": lot["mgst_ssa"]}
            msg += f" {lot['lot_id']} (SSA {lot['mgst_ssa']:.1f} m²/g)"
        b.disturbance_log.append(info["label"])
        if announce:
            self.event(info["level"], info["unit"] or "ENV", msg)
        self._refresh_prediction()
        self.request_advice()
        self.state_dirty = True
        return msg

    def _replan(self, r: Run, new_act: dict) -> None:
        """Re-plan a running phase from now on with new as-executed conditions."""
        b = self.batch
        el = b.t - r.start
        dur = r.end - r.start
        f = float(np.clip(el / max(dur, 1e-6), 0, 1))
        r.eff = {k: f * r.eff.get(k, v) + (1 - f) * v for k, v in new_act.items()}
        r.actual = new_act
        new = self._generate(r, new_act)
        d_new = float(new["t"][-1])
        t0n = f * d_new
        old = r.traj
        keep = old["t"] <= el + 1e-9
        tail = new["t"] >= t0n
        t_tail = el + (new["t"][tail] - t0n)
        if len(t_tail) and keep.any() and t_tail[0] <= old["t"][keep][-1] + 1e-9:
            t_tail, tail_idx = t_tail[1:], np.where(tail)[0][1:]
        else:
            tail_idx = np.where(tail)[0]
        spliced = {"t": np.concatenate([old["t"][keep], t_tail])}
        for k, v in old.items():
            if k in ("t", "_lm"):
                continue
            ov = np.asarray(v, dtype=float)
            nv = np.asarray(new[k], dtype=float)
            last = ov[keep][-1] if keep.any() else np.nan
            at = np.interp(t0n, new["t"], np.nan_to_num(nv, nan=0.0))
            offset = (last - at) if np.isfinite(last) else 0.0
            decay = 1.0 if k in CUMULATIVE else np.exp(-(t_tail - el) / 2.0)
            spliced[k] = np.concatenate([ov[keep], nv[tail_idx] + offset * decay])
        lm = [lo if lo <= el else max(el, el + (ln - t0n)) for lo, ln in zip(old["_lm"], new["_lm"])]
        spliced["_lm"] = np.array(lm)
        r.traj = spliced
        r.end = r.start + float(spliced["t"][-1])

    # ==================================================================================
    # recipe, prediction, advice
    # ==================================================================================
    def _lot_status(self, lot: str) -> str:
        b = self.batch
        s = b.sub[lot]
        if "ipc_lab" in s or "ipc_vm" in s:
            return "done"
        if b.run(lot, "drying").status != "pending":
            return "locked"
        if b.run(lot, "granulation").status != "pending":
            return "drying_pending"
        return "pending"

    def _s2_status(self) -> str:
        b = self.batch
        if b.run(None, "compression").status == "done":
            return "done"
        if b.run(None, "compression").status == "running":
            return "locked"
        if b.run(None, "blending").status != "pending":
            return "press_pending"
        return "pending"

    def opt_context(self) -> OptContext:
        b = self.batch
        p_lots, ipc, inlet, status = [], [], [], []
        for i, lot in enumerate(SUBLOT_IDS):
            p = dict(b.recipe_lots[i])
            for ph in ("granulation", "drying"):
                rr = b.run(lot, ph)
                if rr.status != "pending":
                    p |= rr.eff
            p_lots.append(p)
            st = self._lot_status(lot)
            status.append(st)
            s = b.sub[lot]
            ipc.append(s.get("ipc_lab") or s.get("ipc_vm"))
            inlet.append(b.run(lot, "drying").eff.get("inlet_air_temp") if st == "done" else None)
        p2 = dict(b.recipe2)
        for ph in ("blending", "compression"):
            rr = b.run(None, ph)
            if rr.status != "pending":
                p2 |= rr.eff
        return OptContext(rm_lots=copy.deepcopy(b.rm_lots), rm2={"mgst_ssa": b.mgst["mgst_ssa"]},
                          env={"ambient_rh": b.env["ambient_rh"]}, p_lots=p_lots, p2=p2, lot_status=status,
                          lot_ipc=copy.deepcopy(ipc), lot_inlet=inlet, s2_status=self._s2_status())

    def _refresh_prediction(self) -> None:
        if self.batch is None:
            return
        pred, oc, sup = self.store.optimizer.predict(self.opt_context())
        self.prediction = row_dict(pred, oc) | {"support": float(sup[0]), "t": _r(self.batch.t)}
        self.state_dirty = True

    def request_advice(self) -> None:
        self.advice_dirty = True

    def _maybe_optimize(self) -> None:
        if not self.advice_dirty or self.optimizing or self.batch is None or self.batch.status == "complete":
            return
        self.advice_dirty = False
        self.optimizing = True
        ctx = self.opt_context()
        bn = self.batch.batch_no
        t = self.batch.t
        loop = asyncio.get_running_loop()
        if self.pool is not None:
            fut = loop.run_in_executor(self.pool, functools.partial(worker.optimize, ctx, self.live_maxiter))
        else:
            fut = loop.run_in_executor(None, functools.partial(self.store.optimizer.optimize, ctx,
                                                               maxiter=self.live_maxiter))
        fut.add_done_callback(lambda f: self._on_advice(f, bn, t))
        self.opt_future = fut

    def _on_advice(self, fut, bn: str, t: float) -> None:
        self.optimizing = False
        if fut.cancelled() or fut.exception() is not None:
            if not fut.cancelled():
                log.error("advisor failed: %r", fut.exception())
                if self.pool is not None and "BrokenProcessPool" in type(fut.exception()).__name__:
                    self.pool = None  # fall back to a thread from now on
                    self.request_advice()
            return
        if self.batch is None or self.batch.batch_no != bn:
            return
        res = fut.result()
        self.advice_version += 1
        self.advice = res | {"version": self.advice_version, "batch_no": bn, "t": _r(t),
                             "lot_status": [self._lot_status(lot) for lot in SUBLOT_IDS],
                             "s2_status": self._s2_status()}
        self.outbox.append({"type": "advice", "advice": _jsonable(self.advice)})
        if res["tweaks"]:
            self.event("ai", "ADVISOR", f"{len(res['tweaks'])} tweak(s) suggested — predicted GBI "
                       f"{res['current']['gbi_soft']:.1f} → {res['recommended']['gbi_soft']:.1f}")
        if self.autopilot and res["tweaks"]:
            self.apply_tweaks(None, source="Autopilot")

    def apply_tweaks(self, keys: list[str] | None, source: str = "Operator") -> int:
        b = self.batch
        if not self.advice or not self.advice.get("tweaks") or b is None:
            return 0
        n = 0
        applied = []
        for tw in self.advice["tweaks"]:
            if keys and tw["key"] not in keys:
                continue
            if self._set_param(tw["key"], tw["recommended"]):
                n += 1
                applied.append(f"{tw['label']} → {tw['recommended']:.{PARAM_BY_KEY[tw['key']].decimals}f} "
                               f"{tw['unit']}")
        if n:
            b.applied_tweaks += n
            if source == "Autopilot":
                b.autopilot_used = True
            self.event("ai", "ADVISOR", f"{source} applied {n} tweak(s): " + "; ".join(applied))
            self.advice["tweaks"] = [t for t in self.advice["tweaks"] if keys and t["key"] not in keys]
            self.outbox.append({"type": "advice", "advice": _jsonable(self.advice)})
            self._refresh_prediction()
            self.request_advice()
        return n

    def _set_param(self, key: str, value: float) -> bool:
        b = self.batch
        p = PARAM_BY_KEY[key]
        value = float(np.clip(value, p.min, p.max))
        changed = False
        if key in S1_PARAMS:
            ph = "granulation" if key in GRAN_KEYS else "drying"
            for i, lot in enumerate(SUBLOT_IDS):
                if b.run(lot, ph).status == "pending":
                    b.recipe_lots[i][key] = value
                    changed = True
        else:
            ph = "blending" if key in BLEND_KEYS else "compression"
            if b.run(None, ph).status == "pending":
                b.recipe2[key] = value
                changed = True
        self.state_dirty = True
        return changed

    # ==================================================================================
    # commands from clients
    # ==================================================================================
    def handle(self, msg: dict) -> dict | None:
        cmd = msg.get("cmd")
        b = self.batch
        if cmd == "pause":
            self.paused = True
        elif cmd == "resume":
            self.paused = False
        elif cmd == "speed":
            self.speed = float(min(SPEEDS, key=lambda s: abs(s - float(msg.get("value", 3)))))
        elif cmd == "autopilot":
            self.autopilot = bool(msg.get("value"))
            self.event("ai", "ADVISOR", f"Autopilot {'ENGAGED — AI tweaks are applied automatically' if self.autopilot else 'disengaged'}")
            if self.autopilot:
                if self.advice and self.advice.get("tweaks"):
                    self.apply_tweaks(None, source="Autopilot")
                else:
                    self.request_advice()
        elif cmd == "continuous":
            self.continuous = bool(msg.get("value"))
        elif cmd == "apply_tweaks":
            n = self.apply_tweaks(msg.get("keys"))
            return {"type": "ack", "cmd": cmd, "applied": n}
        elif cmd == "set_param" and b is not None:
            key = msg.get("key")
            if key not in PARAM_BY_KEY:
                return {"type": "error", "message": f"unknown parameter {key}"}
            ok = self._set_param(key, float(msg.get("value")))
            if not ok:
                return {"type": "error", "message": f"{PARAM_BY_KEY[key].label}: phase already started (latched)"}
            p = PARAM_BY_KEY[key]
            self.event("info", "OPERATOR", f"Setpoint changed: {p.label} = {float(msg['value']):.{p.decimals}f} {p.unit}")
            self._refresh_prediction()
            self.request_advice()
        elif cmd == "inject" and b is not None:
            kind = msg.get("kind")
            if kind not in DISTURBANCES:
                return {"type": "error", "message": f"unknown disturbance {kind}"}
            if b.status == "complete":
                return {"type": "error", "message": "Batch complete — start the next batch first"}
            res = self._apply_disturbance(kind)
            return {"type": "ack", "cmd": cmd, "message": res}
        elif cmd == "new_batch":
            scenario = msg.get("scenario")
            if b is not None and b.status != "complete":
                self.event("warning", "MES", f"Batch {b.batch_no} aborted by operator")
            self.new_batch(scenario if scenario in SCENARIOS else None)
            self.paused = False
        elif cmd == "recompute":
            self.request_advice()
        else:
            return {"type": "error", "message": f"unknown command {cmd}"}
        self.state_dirty = True
        return {"type": "ack", "cmd": cmd}

    # ==================================================================================
    # messages
    # ==================================================================================
    def event(self, level: str, source: str, message: str) -> None:
        b = self.batch
        self.event_seq += 1
        self.events.appendleft({"id": self.event_seq, "level": level, "source": source, "message": message,
                                "t": _r(b.t) if b else 0.0,
                                "clock": (b.clock if b else self.plant_clock).isoformat(timespec="minutes"),
                                "batch_no": b.batch_no if b else None})
        self.outbox.append({"type": "event", "event": self.events[0]})

    def units(self) -> dict:
        b = self.batch
        out = {}
        for unit in ("RM", "GRAN", "FBD", "MILL", "BLEND", "PRESS", "QC"):
            running = next((r for r in b.runs.values() if r.unit == unit and r.status == "running"), None)
            if running:
                prog = (b.t - running.start) / max(running.end - running.start, 1e-6)
                last = {}
                buf = self.samples.get(running.id)
                if buf and buf["t"]:
                    last = {k: v[-1] for k, v in buf["v"].items()}
                out[unit] = {"status": "running", "run": running.id, "lot": running.lot, "phase": running.phase,
                             "progress": _r(min(prog, 1.0), 4), "values": last,
                             "remaining": _r(running.end - b.t, 2), "alarm": bool(running.alarmed)}
            else:
                out[unit] = {"status": "idle"}
        return out

    def state(self) -> dict:
        b = self.batch
        lots = []
        for i, lot in enumerate(SUBLOT_IDS):
            s = b.sub[lot]
            lots.append({"lot": lot, "sublot_id": f"{b.batch_no}-{lot}", "rm": b.rm_lots[i], "ids": b.lot_ids[i],
                         "recipe": b.recipe_lots[i], "status": self._lot_status(lot),
                         "ipc_vm": s.get("ipc_vm"), "ipc_lab": s.get("ipc_lab"),
                         "lab_eta": _r(s["lab_at"] - b.t) if "lab_at" in s and "ipc_lab" not in s else None})
        qc = None
        if b.result is not None:
            qc = {"revealed": b.qc_revealed, "cqa": {k: b.result["cqa"][k] for k in b.qc_revealed},
                  "complete": b.status == "complete"}
            if b.status == "complete":
                qc |= {"gbi": b.result["gbi"], "rft": b.result["rft"], "kpi": b.result["kpi"],
                       "golden": b.result["gbi"] >= self.store.golden["threshold"]}
        return _jsonable({
            "type": "state",
            "batch": {"batch_no": b.batch_no, "started_at": b.started_at.isoformat(timespec="minutes"),
                      "t": b.t, "clock": b.clock.isoformat(timespec="minutes"), "status": b.status,
                      "scenario": b.scenario, "env": b.env, "mgst": b.mgst, "applied_tweaks": b.applied_tweaks,
                      "autopilot_used": b.autopilot_used, "disturbances": b.disturbance_log,
                      "s2_status": self._s2_status(), "recipe2": b.recipe2},
            "runs": [b.runs[rid].meta() for rid in b.order],
            "lots": lots, "units": self.units(), "prediction": self.prediction, "qc": qc,
            "alarms": self.alarms[-30:], "history": list(self.history),
            "settings": {"speed": self.speed, "paused": self.paused, "autopilot": self.autopilot,
                         "continuous": self.continuous, "speeds": list(SPEEDS), "optimizing": self.optimizing},
            "golden_threshold": self.store.golden["threshold"],
        })

    def snapshot(self) -> dict:
        if self.batch is None:
            self.new_batch()
        return {"type": "snapshot", "state": self.state(), "samples": self.samples,
                "advice": _jsonable(self.advice) if self.advice else None, "events": list(self.events)[:80]}

    def take_tick(self) -> dict:
        b = self.batch
        delta = {}
        for rid, r in b.runs.items():
            buf = self.samples[rid]
            sent, n = r.sent, len(buf["t"])
            if n > sent:
                delta[rid] = {"t": buf["t"][sent:], "m": buf["m"][sent:], "t2": buf["t2"][sent:],
                              "spe": buf["spe"][sent:], "v": {k: v[sent:] for k, v in buf["v"].items()}}
                r.sent = n
        return {"type": "tick", "t": _r(b.t), "clock": b.clock.isoformat(timespec="minutes"),
                "batch_no": b.batch_no, "units": _jsonable(self.units()), "samples": delta,
                "lapse": self.lapse(), "optimizing": self.optimizing}

    async def flush(self) -> None:
        """Queue pending updates for every client (never blocks on the network)."""
        if self.batch is None:
            return
        msgs = [self.take_tick()]
        if self.state_dirty:
            msgs.append(self.state())
            self.state_dirty = False
        msgs += self.outbox
        self.outbox = []
        self.broadcast(msgs)

    # ---- client connections ------------------------------------------------------------
    def add_client(self, ws) -> ClientConn:
        c = ClientConn(ws)
        self.clients[ws] = c
        c.task = asyncio.create_task(self._sender(c))
        self._enqueue(c, json.dumps(self.snapshot(), default=_jsonable, allow_nan=False))
        return c

    def remove_client(self, ws) -> None:
        c = self.clients.pop(ws, None)
        if c and c.task:
            c.task.cancel()

    def send_to(self, ws, msg: dict) -> None:
        c = self.clients.get(ws)
        if c:
            self._enqueue(c, json.dumps(msg, default=_jsonable, allow_nan=False))

    def _enqueue(self, c: ClientConn, payload: str) -> None:
        try:
            c.queue.put_nowait(payload)
        except asyncio.QueueFull:
            c.resync = True  # the sender will replace the backlog with a fresh snapshot

    async def _sender(self, c: ClientConn) -> None:
        try:
            while True:
                payload = await c.queue.get()
                if c.resync:
                    c.resync = False
                    while not c.queue.empty():
                        c.queue.get_nowait()
                    payload = json.dumps(self.snapshot(), default=_jsonable, allow_nan=False)
                await c.ws.send_text(payload)
        except asyncio.CancelledError:
            raise
        except Exception:
            self.clients.pop(c.ws, None)

    def broadcast(self, msgs: list[dict]) -> None:
        if not self.clients:
            return
        payload = json.dumps({"type": "batch", "messages": msgs}, default=_jsonable, allow_nan=False)
        for c in list(self.clients.values()):
            self._enqueue(c, payload)

    @staticmethod
    def _fmt_params(p: dict) -> str:
        return ", ".join(f"{PARAM_BY_KEY[k].label.lower()} {v:.{PARAM_BY_KEY[k].decimals}f} {PARAM_BY_KEY[k].unit}"
                         for k, v in p.items())
