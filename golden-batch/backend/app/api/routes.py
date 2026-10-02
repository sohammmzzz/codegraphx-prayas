"""REST + WebSocket API."""
from __future__ import annotations

import json

import numpy as np
from fastapi import APIRouter, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field

from ..analytics.desirability import score_one
from ..analytics.models import row_dict
from ..domain.spec import PARAM_BY_KEY, PARAM_KEYS, S1_MATERIALS, S1_PARAMS, S2_PARAMS
from ..sim import process
from ..services.live import _jsonable

router = APIRouter(prefix="/api")
ws_router = APIRouter()


def store(request: Request):
    return request.app.state.store


class WhatIf(BaseModel):
    rm: dict[str, float] = Field(..., description="Stage-1 raw-material attributes (applied to all 3 sub-lots)")
    rm_lots: list[dict[str, float]] | None = Field(None, description="optional per-sub-lot raw materials")
    mgst_ssa: float = 9.0
    ambient_rh: float = 45.0
    params: dict[str, float]
    seed: int | None = None

    def check(self):
        missing = [k for k in S1_MATERIALS if k not in self.rm]
        missing += [k for k in PARAM_KEYS if k not in self.params]
        if missing:
            raise HTTPException(422, f"missing fields: {missing}")


@router.get("/health")
def health():
    return {"status": "ok"}


@router.get("/meta")
def meta(request: Request):
    return store(request).meta()


@router.get("/analysis")
def analysis(request: Request):
    return store(request).analysis


@router.get("/model-card")
def model_card(request: Request):
    return store(request).model_card


@router.get("/envelopes")
def envelopes(request: Request):
    return store(request).envelopes


@router.get("/batches")
def batches(request: Request, status: str | None = None, golden: bool | None = None, q: str | None = None,
            sort: str = "date", order: str = "desc", limit: int = Query(1000, le=5000), offset: int = 0):
    return store(request).batch_list(status, golden, q, sort, order, limit, offset)


def _need(request: Request, batch_no: str):
    s = store(request)
    if not s.has(batch_no):
        raise HTTPException(404, f"batch {batch_no} not found")
    return s


@router.get("/batches/{batch_no}")
def batch(request: Request, batch_no: str):
    return _need(request, batch_no).batch_detail(batch_no)


@router.get("/batches/{batch_no}/trajectories")
def batch_trajectories(request: Request, batch_no: str):
    return _need(request, batch_no).batch_trajectories(batch_no)


@router.get("/batches/{batch_no}/advice")
def batch_advice(request: Request, batch_no: str):
    return _jsonable(_need(request, batch_no).batch_advice(batch_no))


@router.post("/predict")
def predict(request: Request, body: WhatIf):
    body.check()
    s = store(request)
    ctx = s.whatif_context(body.model_dump())
    pred, oc, sup = s.optimizer.predict(ctx)
    return _jsonable(row_dict(pred, oc) | {"support": float(sup[0])})


@router.post("/optimize")
def optimize(request: Request, body: WhatIf):
    body.check()
    s = store(request)
    return _jsonable(s.optimizer.optimize(s.whatif_context(body.model_dump())))


@router.post("/simulate")
def simulate(request: Request, body: WhatIf):
    """Run the digital twin (ground truth) for the given materials and recipe."""
    body.check()
    seed = body.seed if body.seed is not None else int(np.random.default_rng().integers(1, 2**31 - 1))
    rm_lots = body.rm_lots or [body.rm] * 3
    p1 = {k: body.params[k] for k in S1_PARAMS}
    p2 = {k: body.params[k] for k in S2_PARAMS}
    res = process.run_batch([dict(r) for r in rm_lots], {"mgst_ssa": body.mgst_ssa}, [p1] * 3, p2,
                            {"ambient_rh": body.ambient_rh, "tooling_wear": 0.3}, seed)
    sc = score_one(res["cqa"] | res["kpi"])
    return _jsonable({"seed": seed, "cqa": res["cqa"], "kpi": res["kpi"], "gbi": sc["gbi"],
                      "rft": sc["right_first_time"], "batch_ipc": res["batch_ipc"],
                      "sublots": [s["ipc"] for s in res["sublots"]]})


@router.get("/live/state")
def live_state(request: Request):
    return request.app.state.engine.snapshot()


@router.get("/params/{key}")
def param(key: str):
    if key not in PARAM_BY_KEY:
        raise HTTPException(404)
    return PARAM_BY_KEY[key].__dict__


@ws_router.websocket("/ws/live")
async def ws_live(ws: WebSocket):
    engine = ws.app.state.engine
    await ws.accept()
    engine.add_client(ws)  # queues the snapshot; a per-client task does the sending
    try:
        while True:
            try:
                msg = json.loads(await ws.receive_text())
            except json.JSONDecodeError:
                engine.send_to(ws, {"type": "error", "message": "invalid JSON"})
                continue
            reply = engine.handle(msg)
            if reply:
                engine.send_to(ws, reply)
            await engine.flush()
    except WebSocketDisconnect:
        pass
    finally:
        engine.remove_client(ws)
