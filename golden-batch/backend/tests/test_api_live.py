"""REST API, WebSocket protocol and the live engine."""
import json
import math

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services.live import LiveEngine
from tests.conftest import NOMINAL_P1, NOMINAL_P2, NOMINAL_RM


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def test_meta_and_analysis(client):
    meta = client.get("/api/meta").json()
    assert len(meta["parameters"]) == 10 and len(meta["cqas"]) == 8 and meta["sublots"] == ["A", "B", "C"]
    a = client.get("/api/analysis").json()
    assert a["golden"]["count"] > 10 and len(a["response_curves"]) == 10
    env = client.get("/api/envelopes").json()
    assert set(env) == {"granulation", "drying", "milling", "blending", "compression"}
    assert len(env["drying"]["bed_temp"]["p50"]) == 101


def test_batches_and_detail(client):
    lst = client.get("/api/batches", params={"golden": True, "limit": 5}).json()
    assert lst["total"] > 10 and all(r["golden"] for r in lst["rows"])
    bn = lst["rows"][0]["batch_no"]
    d = client.get(f"/api/batches/{bn}").json()
    assert d["batch"]["batch_no"] == bn and len(d["sublots"]) == 3 and d["lots"]
    tr = client.get(f"/api/batches/{bn}/trajectories").json()
    assert len(tr["sublots"]["A"]["drying"]["aligned"]["nir_moisture"]) == 101
    assert client.get("/api/batches/NOPE-0000").status_code == 404


def test_predict_optimize_simulate(client):
    body = {"rm": NOMINAL_RM, "mgst_ssa": 9.0, "ambient_rh": 45.0, "params": NOMINAL_P1 | NOMINAL_P2}
    p = client.post("/api/predict", json=body).json()
    assert 0 < p["gbi_soft"] <= 100 and set(p["cqa"]) >= {"assay", "dissolution"}
    o = client.post("/api/optimize", json=body).json()
    assert o["recommended"]["gbi_soft"] >= o["current"]["gbi_soft"]
    s = client.post("/api/simulate", json=body | {"seed": 7}).json()
    assert s["seed"] == 7 and 0 <= s["gbi"] <= 100
    bad = client.post("/api/predict", json={"rm": {}, "params": {}})
    assert bad.status_code == 422


def test_websocket_snapshot_and_commands(client):
    with client.websocket_connect("/ws/live") as ws:
        snap = json.loads(ws.receive_text())
        assert snap["type"] == "snapshot"
        st = snap["state"]
        assert st["batch"]["batch_no"].startswith("PCM-") and len(st["lots"]) == 3 and len(st["runs"]) == 13
        ws.send_text(json.dumps({"cmd": "speed", "value": 10}))
        seen = set()
        for _ in range(12):
            msg = json.loads(ws.receive_text())
            for m in msg.get("messages", [msg]):
                seen.add(m["type"])
            if "ack" in seen:
                break
        assert "ack" in seen
        ws.send_text(json.dumps({"cmd": "nope"}))
        for _ in range(12):
            msg = json.loads(ws.receive_text())
            if msg.get("type") == "error":
                break
        assert msg.get("type") == "error"


def _finite(o):
    if isinstance(o, dict):
        return all(_finite(v) for v in o.values())
    if isinstance(o, list):
        return all(_finite(v) for v in o)
    if isinstance(o, float):
        return math.isfinite(o)
    return True


def test_live_engine_full_batch_with_disturbance_and_autopilot(store):
    eng = LiveEngine(store, seed=5)
    eng.autopilot = True
    eng.new_batch("wet_api_lot")
    b = eng.batch
    injected = False
    for _ in range(4000):
        if b.status == "complete":
            break
        eng.advance(1.0 * eng.lapse())
        if eng.advice_dirty:
            eng.advice_dirty = False
            res = store.optimizer.optimize(eng.opt_context(), maxiter=8)
            eng.advice = res | {"batch_no": b.batch_no}
            if res["tweaks"]:
                eng.apply_tweaks(None, source="Autopilot")
        if not injected and b.run("B", "drying").status == "running":
            eng.handle({"cmd": "inject", "kind": "heater_fault"})
            injected = True
    assert b.status == "complete" and injected
    assert b.result is not None and 0 <= b.result["gbi"] <= 100
    assert b.applied_tweaks > 0 and b.autopilot_used
    assert all(b.sub[lot].get("ipc_lab") for lot in "ABC")
    assert eng.history and eng.history[0]["batch_no"] == b.batch_no
    state = eng.state()
    json.dumps(state, allow_nan=False)
    assert _finite(state)
    snap = eng.snapshot()
    json.dumps(snap, allow_nan=False)
    # latched setpoints can no longer be changed
    err = eng.handle({"cmd": "set_param", "key": "binder_liquid", "value": 24.0})
    assert err["type"] == "error"
