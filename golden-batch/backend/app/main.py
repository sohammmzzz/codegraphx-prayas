"""Golden Batch API — FastAPI application.

    uvicorn app.main:app --reload --port 8000
"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from . import config
from .api.routes import router, ws_router
from .services.live import LiveEngine
from .services.store import Store

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.store = Store()
    app.state.engine = LiveEngine(app.state.store)
    app.state.engine.start(use_process=config.ADVISOR_PROCESS)
    yield
    await app.state.engine.stop()


app = FastAPI(title="Golden Batch API", version="1.0.0", lifespan=lifespan,
              description="Golden batch analysis, ML quality prediction, recipe optimisation and a live "
                          "digital-twin simulation for Paracetamol 500 mg tablets.")
app.add_middleware(CORSMiddleware, allow_origins=config.CORS_ORIGINS, allow_origin_regex=config.CORS_REGEX,
                   allow_methods=["*"], allow_headers=["*"])
app.add_middleware(GZipMiddleware, minimum_size=2000)
app.include_router(router)
app.include_router(ws_router)


@app.get("/")
def root():
    return {"name": "Golden Batch API", "docs": "/docs", "live": "/ws/live"}
